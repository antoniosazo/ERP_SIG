import { expect, test, type Page } from "@playwright/test";
import { ingresar, pantalla, verPanel } from "./ayudas";

type Marco = ReturnType<typeof pantalla>;
let folio = 500_000 + Math.floor(Math.random() * 100_000);

// Empresa con una compra de 10 Bombas a 1.000 ya recibida (EM) y facturada (folio 100), y dos entradas de
// inventario de Válvulas: 5 a 800 y después 5 a 1.200. Las pruebas van en orden.
test.describe.configure({ mode: "serial" });

const celda = (g: Marco, cuenta: string, columna: "debe" | "haber") => g.locator("tr", { hasText: cuenta }).locator("td").nth(columna === "debe" ? -2 : -1);

/** El contador no puede anular documentos: se entra de nuevo como administrador de la firma. */
async function comoAdmin(page: Page) {
  await page.context().clearCookies();
  await ingresar(page, "admin");
}

async function stockDe(page: Page, producto: string) {
  await verPanel(page, "/inventario/stock", "devoluciones");
  const f = pantalla(page);
  await f.getByText(/^Grupo \(\d+\)/).click({ timeout: 40_000 });
  const fila = f.locator("tr", { hasText: producto });
  return { cantidad: fila.locator("td").nth(-3), costo: fila.locator("td").nth(-2), valor: fila.locator("td").nth(-1) };
}

async function abrirDocumento(page: Page, lista: "facturas" | "entradas" | "notas-credito", numero: string) {
  await verPanel(page, `/compras/${lista}`, "devoluciones");
  const f = pantalla(page);
  // La lista agrupa por estado y el grupo «Cerrado» (la entrada ya facturada) viene plegado.
  const enlace = f.getByRole("link", { name: numero }).first();
  const cerrado = f.getByRole("button", { name: /^Cerrado/ });
  await expect(enlace.or(cerrado).first()).toBeVisible({ timeout: 40_000 });
  await expect(async () => {
    if (!(await enlace.isVisible())) await cerrado.click();
    await expect(enlace).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await enlace.click();
  await expect(f.getByRole("button", { name: "Ver factura / PDF" })).toBeVisible({ timeout: 40_000 });
  return f;
}

/** Nota de crédito por un monto contra una cuenta (rebaja de precio), sobre la factura folio 100. */
async function notaDeCredito(page: Page, monto: string) {
  await verPanel(page, "/compras/notas-credito", "devoluciones");
  const f = pantalla(page);
  await f.getByRole("link", { name: /Nuev/ }).or(f.getByRole("button", { name: /Nuev/ })).first().click({ timeout: 40_000 });
  await f.getByText("Selecciona un proveedor").first().click();
  await f.locator("input:focus").fill("Prueba");
  await page.keyboard.press("Enter");
  await f.getByText("Artículo", { exact: true }).first().click();
  await f.locator("[role=option]", { hasText: "Servicio" }).click();
  await f.getByText("Folio SII *").locator("xpath=following::input[1]").fill(String(++folio));
  await f.getByText("Selecciona la factura").click();
  await f.locator("input:focus").fill("100");
  await page.keyboard.press("Enter");
  await f.getByText("Selecciona una cuenta").click();
  await f.locator("input:focus").fill("5.2.2");
  await page.keyboard.press("Enter");
  const linea = f.locator("tbody tr").first();
  await linea.locator("input").first().fill("Rebaja de precio");
  await linea.locator("input[type=number]").first().fill("1");
  await linea.locator("input[type=text]").first().fill(monto);
  await linea.locator("button").nth(1).click();
  await f.locator("[role=option]", { hasText: "EXE" }).click();
  await f.getByRole("button", { name: "Guardar y contabilizar" }).click();
  return f;
}

/** Una celda que diga exactamente ese monto (18.000 no cuenta como 8.000). */
const monto = (fila: ReturnType<Marco["locator"]>, texto: string) => fila.locator("td").filter({ hasText: new RegExp(`^\\$?\\s?${texto.replace(".", "\\.")}$`) });

/** La fila de la factura folio 100 en lo que queda por pagar. */
async function pendienteDeLaFactura(page: Page) {
  await verPanel(page, "/tesoreria/pagos-efectuados/nuevo", "devoluciones");
  const f = pantalla(page);
  await f.getByText("Selecciona un proveedor").first().click({ timeout: 40_000 });
  await f.getByText("Proveedor Prueba SA").last().click();
  return f.locator("tr", { has: f.locator("input[type=checkbox]") }).filter({ hasText: "100" });
}

/** El saldo final del mayor de una cuenta. */
async function expectSaldo(page: Page, cuenta: string, saldo: string) {
  await verPanel(page, "/configuracion/plan-cuentas", "devoluciones");
  const p = pantalla(page);
  await p.getByRole("button", { name: "Expandir todo" }).click({ timeout: 40_000 });
  const href = await p.getByTitle(`Ver detalle de movimientos de ${cuenta}`).getAttribute("href");
  await verPanel(page, href!.replace(/^\/panel\/[^/]+/, "").replace(/\?.*$/, ""), "devoluciones");
  await expect(pantalla(page).getByText("Saldo final", { exact: true }).locator("xpath=following-sibling::*[1]")).toHaveText(saldo, { timeout: 40_000 });
}

async function anularAbierto(page: Page, f: Marco) {
  await expect(async () => {
    await f.getByRole("button", { name: "Anular", exact: true }).click();
    await expect(f.getByRole("dialog")).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await f.getByRole("dialog").getByLabel("Motivo").fill("Prueba de anulación");
  await f.getByRole("dialog").getByRole("button", { name: "Anular y reversar" }).click();
}

test.beforeEach(async ({ page }) => {
  await ingresar(page, "contador");
});

test("NC1: una nota de crédito por rebaja de precio baja la deuda con el proveedor y no mueve el stock", async ({ page }) => {
  const f = await notaDeCredito(page, "2000");
  await expect(f.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  const href = await f.getByRole("link", { name: "Ver asiento contable completo" }).first().getAttribute("href");
  await page.goto(href!);
  const g = pantalla(page);
  await expect(g.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 40_000 });
  await expect(celda(g, "2.1.1", "debe")).toHaveText("2.000");
  await expect(celda(g, "5.2.2", "haber")).toHaveText("2.000");
  await expect(celda(g, "Total", "debe")).toHaveText("2.000");

  await expect(monto(await pendienteDeLaFactura(page), "8.000")).toHaveCount(1, { timeout: 20_000 });
  const bomba = await stockDe(page, "Bomba");
  await expect(bomba.cantidad).toHaveText("10");
  await expect(bomba.valor).toHaveText("10.000");
});

test("NC2: una nota de crédito por más de lo que queda de la factura se rechaza", async ({ page }) => {
  const f = await notaDeCredito(page, "9000");
  await expect(f.getByText(/supera el saldo disponible de la factura \(\$8\.000\)/).first()).toBeVisible({ timeout: 20_000 });
  await expect(f.getByText("Contabilizado", { exact: true })).toHaveCount(0);
  await verPanel(page, "/compras/notas-credito", "devoluciones");
  await expect(pantalla(page).getByText("1 registro(s)")).toBeVisible({ timeout: 40_000 });
  await expect(monto(await pendienteDeLaFactura(page), "8.000")).toHaveCount(1, { timeout: 20_000 });
});

test("AC1: con la nota de crédito activa no se puede anular la factura, ni la entrada ya facturada", async ({ page }) => {
  await comoAdmin(page);
  let f = await abrirDocumento(page, "facturas", "FC-00001");
  await anularAbierto(page, f);
  await expect(f.getByText(/el documento posterior NCC-00001 sigue activo/).first()).toBeVisible({ timeout: 20_000 });
  f = await abrirDocumento(page, "entradas", "EM-00001");
  await anularAbierto(page, f);
  await expect(f.getByText(/el documento posterior FC-00001 sigue activo|ya facturada/).first()).toBeVisible({ timeout: 20_000 });
  const bomba = await stockDe(page, "Bomba");
  await expect(bomba.cantidad).toHaveText("10");
});

test("AC2: anulando nota de crédito, factura y entrada en ese orden, la mercadería sale del stock", async ({ page }) => {
  // Recorre muchas pantallas: con el equipo cargado no cabe en un minuto.
  test.setTimeout(150_000);
  await comoAdmin(page);
  for (const [lista, numero] of [["notas-credito", "NCC-00001"], ["facturas", "FC-00001"], ["entradas", "EM-00001"]] as const) {
    const f = await abrirDocumento(page, lista, numero);
    await anularAbierto(page, f);
    await expect(f.getByText("Anulado", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
    // Sin la nota de crédito, la factura vuelve a deber los 10.000 completos.
    if (lista === "notas-credito") {
      const fila = await pendienteDeLaFactura(page);
      // El total de la factura también dice 10.000: lo que prueba el saldo es que ya no quede ningún 8.000.
      await expect(monto(fila, "10.000").first()).toBeVisible({ timeout: 20_000 });
      await expect(monto(fila, "8.000")).toHaveCount(0);
    }
  }
  const bomba = await stockDe(page, "Bomba");
  await expect(bomba.cantidad).toHaveText("0");
  await expect(bomba.valor).toHaveText("0");

  // El mayor: existencias conserva solo las dos entradas de Válvulas (4.000 + 6.000); la cuenta puente,
  // el proveedor y la cuenta de la rebaja quedan en cero.
  for (const [cuenta, saldo] of [["1.1.5", "10.000"], ["2.1.9", "0"], ["2.1.1", "0"], ["5.2.2", "0"]] as const) await expectSaldo(page, cuenta, saldo);
});

/** La fila de una entrada de inventario, reconocida por su detalle. */
async function entradaDeInventario(page: Page, detalle: string) {
  await verPanel(page, "/inventario/entradas", "devoluciones");
  const f = pantalla(page);
  const fila = f.locator("tr", { hasText: detalle });
  await expect(fila).toBeVisible({ timeout: 40_000 });
  return { f, fila };
}

async function anularEntrada(f: Marco, fila: ReturnType<Marco["locator"]>) {
  await expect(async () => {
    await fila.getByRole("button", { name: "Anular", exact: true }).click();
    await expect(f.getByRole("dialog")).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await f.getByRole("dialog").getByLabel("Motivo").fill("Prueba de anulación");
  await f.getByRole("dialog").getByRole("button", { name: "Anular", exact: true }).click();
}

test("AE1: no se anula una entrada de inventario si el producto tiene movimientos posteriores", async ({ page }) => {
  // El contador no tiene el botón.
  const sinPermiso = await entradaDeInventario(page, "× 5 a $800");
  await expect(sinPermiso.f.getByRole("button", { name: "Anular", exact: true })).toHaveCount(0);

  await comoAdmin(page);
  const { f, fila } = await entradaDeInventario(page, "× 5 a $800");
  await anularEntrada(f, fila);
  await expect(f.getByRole("dialog").getByRole("alert")).toContainText("movimientos de stock posteriores", { timeout: 20_000 });
  const valvula = await stockDe(page, "Válvula");
  await expect(valvula.cantidad).toHaveText("10");
  await expect(valvula.valor).toHaveText("10.000");
});

test("AE2: anular la última entrada devuelve el costo promedio anterior, y después se puede anular la primera", async ({ page }) => {
  await comoAdmin(page);
  let e = await entradaDeInventario(page, "× 5 a $1.200");
  await anularEntrada(e.f, e.fila);
  await expect(e.fila).toContainText("anulado", { timeout: 30_000 });
  // Quedan las 5 a 800, no 5 al promedio de 1.000.
  let valvula = await stockDe(page, "Válvula");
  await expect(valvula.cantidad).toHaveText("5");
  await expect(valvula.costo).toHaveText("800");
  await expect(valvula.valor).toHaveText("4.000");

  e = await entradaDeInventario(page, "× 5 a $800");
  await anularEntrada(e.f, e.fila);
  await expect(e.fila).toContainText("anulado", { timeout: 30_000 });
  valvula = await stockDe(page, "Válvula");
  await expect(valvula.cantidad).toHaveText("0");
  await expect(valvula.valor).toHaveText("0");
  // Los asientos de reversa también se hicieron: Existencias queda en cero en el mayor.
  await expectSaldo(page, "1.1.5", "0");
});
