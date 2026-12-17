import { createRequire } from "node:module";
import path from "node:path";
import { calcularDigitoVerificador } from "@erp/shared";
import { expect, test, type Page } from "@playwright/test";
import { ingresar, pantalla, verPanel } from "./ayudas";

const XLSX = createRequire(path.resolve(import.meta.dirname, "../../app/package.json"))("xlsx") as typeof import("xlsx");

// Carga inicial por Excel de una empresa nueva: primero sus cuentas, socios y productos, y con ellos el inventario.
// Las pruebas van en orden: lo que se carga antes lo usa lo que viene después.
test.describe.configure({ mode: "serial" });

type Marco = ReturnType<typeof pantalla>;
const rut = (cuerpo: number) => `${cuerpo}-${calcularDigitoVerificador(String(cuerpo))}`;

test.beforeEach(async ({ page }) => {
  await ingresar(page, "contador");
});

function xlsx(cabeceras: string[], filas: (string | number)[][]) {
  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, XLSX.utils.aoa_to_sheet([cabeceras, ...filas]), "Carga");
  return Buffer.from(XLSX.write(libro, { type: "buffer", bookType: "xlsx" }) as Buffer);
}

async function abrir(page: Page, conPuente = false) {
  await verPanel(page, "/configuracion/carga-inicial", "cargam");
  const f = pantalla(page);
  await f.getByText("Plan de cuentas").first().waitFor({ timeout: 40_000 });
  if (conPuente) {
    await f.getByRole("button", { name: "Cuenta puente de apertura" }).click();
    await f.locator("li").first().click();
  }
  return f;
}

async function revisar(f: Marco, titulo: string, buffer: Buffer) {
  await f.getByLabel(`Archivo de ${titulo}`).setInputFiles({ name: "carga.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer });
  const seccion = f.locator("section", { hasText: titulo }).last();
  await seccion.getByRole("button", { name: "Revisar" }).click();
  return seccion;
}

async function cargar(f: Marco, seccion: ReturnType<Marco["locator"]>, n: number) {
  await seccion.getByRole("button", { name: new RegExp(`^Cargar ${n} registro`) }).click({ timeout: 30_000 });
  await expect(f.getByText(new RegExp(`Carga lista: ${n} registro`))).toBeVisible({ timeout: 30_000 });
}

const CUENTAS = ["Código *", "Nombre *"];
const TERCEROS = ["RUT *", "Razón social *", "Tipo *"];
const PRODUCTOS = ["Código", "Nombre *", "Grupo *", "Inventariable *"];
const INVENTARIO = ["Código del producto *", "Nombre", "Almacén", "Cantidad *", "Costo unitario *"];

test("K1: una cuenta nueva solo cuelga de una que ya existe; las demás filas se rechazan con su motivo", async ({ page }) => {
  const f = await abrir(page);
  const mala = await revisar(f, "Plan de cuentas", xlsx(CUENTAS, [["9.9.9.1", "Cuenta sin padre"]]));
  await expect(mala).toContainText("1 con error", { timeout: 30_000 });
  await expect(mala.getByRole("button", { name: /^Cargar/ })).toHaveCount(0);

  const buena = await revisar(f, "Plan de cuentas", xlsx(CUENTAS, [["1.1.1.1", "Caja chica e2e"]]));
  await cargar(f, buena, 1);
  // Aparece en el plan de cuentas.
  await verPanel(page, "/configuracion/plan-cuentas", "cargam");
  const p = pantalla(page);
  await p.getByRole("button", { name: "Expandir todo" }).click({ timeout: 40_000 });
  await expect(p.getByText("Caja chica e2e").first()).toBeVisible({ timeout: 20_000 });
});

test("K2: los socios se cargan con su tipo; un RUT mal escrito o repetido en el archivo se rechaza", async ({ page }) => {
  const f = await abrir(page);
  const cliente = rut(76771111);
  const digitoMalo = await revisar(f, "Clientes y proveedores", xlsx(TERCEROS, [[`${cliente.slice(0, -1)}0`, "Dígito malo SA", "Cliente"]]));
  await expect(digitoMalo).toContainText("1 con error", { timeout: 30_000 });
  await expect(digitoMalo.getByRole("button", { name: /^Cargar/ })).toHaveCount(0);
  const repetido = await revisar(f, "Clientes y proveedores", xlsx(TERCEROS, [[cliente, "Cliente Carga SA", "Cliente"], [cliente, "Repetido SA", "Cliente"]]));
  await expect(repetido).toContainText("1 con error", { timeout: 30_000 });
  await expect(repetido.getByRole("button", { name: /^Cargar/ })).toHaveCount(0);

  const buena = await revisar(f, "Clientes y proveedores", xlsx(TERCEROS, [[cliente, "Cliente Carga SA", "Cliente"], [rut(76772222), "Proveedor Carga SA", "Proveedor"]]));
  await cargar(f, buena, 2);
  await verPanel(page, "/maestros/terceros", "cargam");
  const t = pantalla(page);
  await t.getByText(/^Cliente \(\d+\)$/).click({ timeout: 40_000 });
  await expect(t.getByText("Cliente Carga SA").first()).toBeVisible({ timeout: 20_000 });
  await t.getByText(/^Proveedor \(\d+\)$/).click();
  await expect(t.getByText("Proveedor Carga SA").first()).toBeVisible({ timeout: 20_000 });
});

test("K3: los productos se cargan en su grupo; uno sin grupo conocido se rechaza", async ({ page }) => {
  const f = await abrir(page);
  const mala = await revisar(f, "Productos y servicios", xlsx(PRODUCTOS, [["TOR-9", "Tornillo", "Grupo que no existe", "Sí"]]));
  await expect(mala).toContainText("1 con error", { timeout: 30_000 });

  const buena = await revisar(f, "Productos y servicios", xlsx(PRODUCTOS, [["TOR-1", "Tornillo", "Grupo", "Sí"], ["ASE-1", "Asesoría", "Grupo", "No"]]));
  await cargar(f, buena, 2);
});

test("K4: el inventario inicial rechaza lo que no se puede cargar y deja la cantidad y el costo al grabar", async ({ page }) => {
  const f = await abrir(page, true);
  const tornillo = "TOR-1";

  const rechazos: [string, (string | number)[], string][] = [
    ["un producto que no existe", ["NOEXISTE", "", "", 5, 100], "No existe el producto"],
    ["un servicio que no lleva inventario", ["ASE-1", "", "", 5, 100], "no lleva inventario"],
    ["una cantidad en cero", [tornillo, "", "", 0, 100], "Cantidad: debe ser mayor que cero"],
    ["un costo en cero", [tornillo, "", "", 5, 0], "Costo unitario: debe ser mayor que cero"],
    ["un almacén que no existe", [tornillo, "", "ZZZ", 5, 100], "No existe el almacén"],
  ];
  for (const [motivo, fila, mensaje] of rechazos) {
    const r = await revisar(f, "Inventario inicial", xlsx(INVENTARIO, [fila]));
    await expect(r, motivo).toContainText(mensaje, { timeout: 30_000 });
    await expect(r.getByRole("button", { name: /^Cargar/ })).toHaveCount(0);
  }

  const buena = await revisar(f, "Inventario inicial", xlsx(INVENTARIO, [[tornillo, "", "", 8, 250], [tornillo, "", "B2", 2, 250]]));
  await cargar(f, buena, 2);
  await verPanel(page, "/inventario/stock", "cargam");
  const st = pantalla(page);
  await st.getByText(/^Grupo \(\d+\)/).click({ timeout: 40_000 });
  const fila = st.locator("tr", { hasText: "Tornillo" });
  await expect(fila.locator("td").nth(-3)).toHaveText("10", { timeout: 20_000 });
  await expect(fila.locator("td").nth(-2)).toHaveText("250");
  await expect(fila.locator("td").nth(-1)).toHaveText("2.500");
});

test("K5: ya con stock, se puede anular la entrada del inventario inicial y el stock vuelve a cero", async ({ page }) => {
  // Anular necesita al administrador.
  await page.context().clearCookies();
  await ingresar(page, "admin");
  await verPanel(page, "/inventario/entradas", "cargam");
  const f = pantalla(page);
  const fila = f.locator("tr", { hasText: "Inventario inicial" }).first();
  await expect(fila).toBeVisible({ timeout: 40_000 });
  await expect(async () => {
    await fila.getByRole("button", { name: "Anular", exact: true }).click();
    await expect(f.getByRole("dialog")).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await f.getByRole("dialog").getByLabel("Motivo").fill("Prueba de anulación");
  await f.getByRole("dialog").getByRole("button", { name: "Anular", exact: true }).click();
  await expect(fila).toContainText("anulado", { timeout: 30_000 });
  await verPanel(page, "/inventario/stock", "cargam");
  const st = pantalla(page);
  await st.getByText(/^Grupo \(\d+\)/).click({ timeout: 40_000 });
  await expect(st.locator("tr", { hasText: "Tornillo" }).locator("td").nth(-3)).toHaveText("0", { timeout: 20_000 });
});
