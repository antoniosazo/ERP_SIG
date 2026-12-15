import { createRequire } from "node:module";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { ingresar, pantalla, verPanel } from "./ayudas";

// La misma librería de Excel que usa la aplicación (viene empaquetada en packages/app).
const XLSX = createRequire(path.resolve(import.meta.dirname, "../../app/package.json"))("xlsx") as typeof import("xlsx");

// Las pruebas van en orden: primero lo que se rechaza, luego la carga buena.
test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ page }) => {
  await ingresar(page, "contador");
});

/** Archivo Excel del balance de apertura con las filas dadas: [código, deudor, acreedor]. */
function balanceXlsx(filas: [string, number, number][]) {
  const hoja = XLSX.utils.aoa_to_sheet([["Código de cuenta *", "Nombre", "Saldo deudor *", "Saldo acreedor *"], ...filas.map(([c, d, a]) => [c, "", d, a])]);
  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, hoja, "Carga");
  return Buffer.from(XLSX.write(libro, { type: "buffer", bookType: "xlsx" }) as Buffer);
}

async function abrirCarga(page: Parameters<typeof verPanel>[0]) {
  await verPanel(page, "/configuracion/carga-inicial", "carga");
  const f = pantalla(page);
  await f.getByText("Balance de apertura").first().waitFor({ timeout: 40_000 });
  // La cuenta puente: la primera que ofrece el selector.
  await f.getByRole("button", { name: "Cuenta puente de apertura" }).click();
  await f.locator("li").first().click();
  return f;
}

/** Sube el archivo en la sección del balance y lo revisa. */
async function revisar(f: Marco, archivo: Buffer) {
  await f.getByLabel("Archivo de Balance de apertura").setInputFiles({ name: "balance.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: archivo });
  const seccion = f.locator("section", { hasText: /Balance de apertura/ }).last();
  await seccion.getByRole("button", { name: "Revisar" }).click();
  return seccion;
}

type Marco = ReturnType<typeof pantalla>;

test("N6: una cuenta de orden sin su contrapartida de orden se rechaza", async ({ page }) => {
  const f = await abrirCarga(page);
  const r = await revisar(f, balanceXlsx([["6.1", 500, 0], ["1.1.1", 0, 500]]));
  await expect(r).toContainText(/cuentas de orden/i, { timeout: 30_000 });
  await expect(r.getByRole("button", { name: /^Cargar/ })).toHaveCount(0);
});

test("N1: el balance con una cuenta que no existe se rechaza por fila; el correcto se graba", async ({ page }) => {
  const f = await abrirCarga(page);
  const mala = await revisar(f, balanceXlsx([["9.9.9", 1000, 0], ["3.1", 0, 1000]]));
  await expect(mala).toContainText("No existe la cuenta 9.9.9 en el plan de cuentas", { timeout: 30_000 });
  await expect(mala).toContainText("1 con error");
  await expect(mala.getByRole("button", { name: /^Cargar/ })).toHaveCount(0);

  const buena = await revisar(f, balanceXlsx([["1.1.1", 1_000_000, 0], ["3.1", 0, 1_000_000]]));
  await expect(buena.getByRole("button", { name: /^Cargar 2 registro/ })).toBeVisible({ timeout: 30_000 });
  await buena.getByRole("button", { name: /^Cargar 2 registro/ }).click();
  await expect(f.getByText(/Carga lista: 2 registro/)).toBeVisible({ timeout: 30_000 });
});


test("N5: el asiento de apertura se anula con su misma fecha y el balance se puede cargar otra vez", async ({ page }) => {
  await verPanel(page, "/contabilidad/asientos?desde=2025-01-01&hasta=2025-12-31", "carga");
  const a = pantalla(page);
  await a.locator("tr", { hasText: /pertura/ }).locator("a").first().click({ timeout: 40_000 });
  await a.getByRole("button", { name: "Anular (revertir)" }).click();
  await a.getByLabel("Motivo").fill("Prueba de anulación");
  await a.getByRole("button", { name: "Crear reversa" }).click();
  await expect(a.getByRole("dialog")).toHaveCount(0, { timeout: 20_000 });
  await expect(a.getByRole("button", { name: "Anular (revertir)" })).toHaveCount(0);

  const f = await abrirCarga(page);
  const buena = await revisar(f, balanceXlsx([["1.1.1", 1_000_000, 0], ["3.1", 0, 1_000_000]]));
  await buena.getByRole("button", { name: /^Cargar 2 registro/ }).click({ timeout: 30_000 });
  await expect(f.getByText(/Carga lista: 2 registro/)).toBeVisible({ timeout: 30_000 });
  await expect(buena).toContainText("La cuenta puente quedó en 0");
});

// Segunda empresa: saldos de clientes e inventario, y la cuenta puente al final.
async function cargarArchivo(f: Marco, etiqueta: string, titulo: RegExp, buffer: Buffer) {
  await f.getByLabel(`Archivo de ${etiqueta}`).setInputFiles({ name: "carga.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer });
  const seccion = f.locator("section", { hasText: titulo }).last();
  await seccion.getByRole("button", { name: "Revisar" }).click();
  return seccion;
}

function xlsx(cabeceras: string[], filas: (string | number)[][]) {
  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, XLSX.utils.aoa_to_sheet([cabeceras, ...filas]), "Carga");
  return Buffer.from(XLSX.write(libro, { type: "buffer", bookType: "xlsx" }) as Buffer);
}

async function abrirSaldos(page: Parameters<typeof verPanel>[0]) {
  await verPanel(page, "/configuracion/carga-inicial", "saldos");
  const f = pantalla(page);
  await f.getByText("Facturas por cobrar").first().waitFor({ timeout: 40_000 });
  await f.getByRole("button", { name: "Cuenta puente de apertura" }).click();
  await f.locator("li").first().click();
  return f;
}

test("N2: las facturas pendientes de un cliente se cargan y quedan en su cuenta corriente", async ({ page }) => {
  const f = await abrirSaldos(page);
  const r = await cargarArchivo(f, "Facturas por cobrar", /Facturas por cobrar/, xlsx(
    ["RUT *", "Nombre", "Tipo de documento *", "Folio *", "Fecha de emisión *", "Fecha de vencimiento", "Saldo pendiente *"],
    [["76222222-7", "", "34", "5001", "01-12-2024", "", 250000]],
  ));
  await r.getByRole("button", { name: /^Cargar 1 registro/ }).click({ timeout: 30_000 });
  await expect(f.getByText(/Carga lista: 1 registro/)).toBeVisible({ timeout: 30_000 });
  // El cliente debe lo cargado.
  await verPanel(page, "/maestros/terceros", "saldos");
  const t = pantalla(page);
  await t.getByText(/^Cliente \(\d+\)$/).click({ timeout: 40_000 });
  await expect(t.locator("tr", { hasText: "Cliente Prueba SA" })).toContainText("250.000", { timeout: 20_000 });
  // Y el documento existe, con su folio y saldo.
  await verPanel(page, "/ventas/facturas", "saldos");
  const lista = pantalla(page);
  await expect(lista.locator("tr", { hasText: "5001" })).toContainText("250.000", { timeout: 40_000 });
});

test("N3: el inventario inicial se carga con su cantidad y costo", async ({ page }) => {
  const f = await abrirSaldos(page);
  // El código del producto se toma de la lista de valores existentes de la plantilla.
  const [descarga] = await Promise.all([
    page.waitForEvent("download"),
    f.locator("section", { hasText: /Inventario inicial/ }).last().getByRole("button", { name: "Descargar plantilla" }).click(),
  ]);
  const libro = XLSX.readFile((await descarga.path())!);
  const filas = XLSX.utils.sheet_to_json<string[]>(libro.Sheets["Valores existentes"]!, { header: 1 });
  const bomba = String(filas.find((fila) => fila[1] === "Bomba")![0]);
  const r = await cargarArchivo(f, "Inventario inicial", /Inventario inicial/, xlsx(
    ["Código del producto *", "Nombre", "Almacén", "Cantidad *", "Costo unitario *"],
    [[bomba, "", "", 10, 1000]],
  ));
  await r.getByRole("button", { name: /^Cargar 1 registro/ }).click({ timeout: 30_000 });
  await expect(f.getByText(/Carga lista: 1 registro/)).toBeVisible({ timeout: 30_000 });
  await verPanel(page, "/inventario/stock", "saldos");
  const st = pantalla(page);
  await st.getByText(/^Grupo \(\d+\)/).click({ timeout: 40_000 });
  const fila = st.locator("tr", { hasText: "Bomba" });
  await expect(fila.locator("td").nth(-3)).toHaveText("10", { timeout: 20_000 });
  await expect(fila.locator("td").nth(-2)).toHaveText("1.000");
  await expect(fila.locator("td").nth(-1)).toHaveText("10.000");
});

test("N4: con el balance cargado al final, la cuenta puente queda en cero", async ({ page }) => {
  const f = await abrirSaldos(page);
  const r = await cargarArchivo(f, "Balance de apertura", /Balance de apertura/, xlsx(
    ["Código de cuenta *", "Nombre", "Saldo deudor *", "Saldo acreedor *"],
    [["1.1.2", "", 250000, 0], ["1.1.5", "", 10000, 0], ["3.1", "", 0, 260000]],
  ));
  // Lo que ya entró con facturas e inventario se compara con el balance, no se suma de nuevo.
  await expect(r).toContainText("2 ya existen", { timeout: 30_000 });
  await expect(r.locator("tr", { hasText: "1.1.2 Clientes Nacionales" })).toContainText("250.000 deudor");
  await expect(r.locator("tr", { hasText: "1.1.5 Existencias" })).toContainText("10.000 deudor");
  await expect(r).toContainText("La cuenta puente quedaría en 0");
  await r.getByRole("button", { name: /^Cargar 1 registro/ }).click({ timeout: 30_000 });
  await expect(f.getByText(/Carga lista: 1 registro/)).toBeVisible({ timeout: 30_000 });
  await verPanel(page, "/configuracion/carga-inicial", "saldos");
  const c = pantalla(page);
  await expect(c.getByText("Cuadrada", { exact: true })).toBeVisible({ timeout: 40_000 });
});
