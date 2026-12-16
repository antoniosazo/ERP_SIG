import { expect, test } from "@playwright/test";
import { ingresar, pantalla, verPanel } from "./ayudas";

type Marco = ReturnType<typeof pantalla>;

test.beforeEach(async ({ page }) => {
  await ingresar(page, "contador");
});

test.describe.configure({ mode: "serial" });

/**
 * Cartola de la empresa «Bancos»: tres movimientos que calzan con asientos de los libros
 * (100.000 y -30.000) y dos que no (-4.500 de comisión y +77.000 de una transferencia que el libro
 * registró el 2 de diciembre, más de cinco días antes: el sistema no lo sugiere).
 */
const CARTOLA = [
  "Fecha;Descripcion;Documento;Monto",
  "05/12/2026;Deposito cliente;1001;100000",
  "06/12/2026;Pago arriendo;1002;-30000",
  "20/12/2026;Comision bancaria;1003;-4500",
  "25/12/2026;Transferencia garantia;1004;77000",
].join("\n");
const SALDO_FINAL = "142.500";

const archivo = (contenido: string) => ({ name: "cartola.csv", mimeType: "text/csv", buffer: Buffer.from(contenido, "utf8") });

/** Abre la importación, elige cuenta y plantilla, sube el archivo y declara los saldos. */
async function previsualizar(page: Parameters<typeof verPanel>[0], opciones: { cuenta: string; contenido: string; saldoFinal: string }) {
  await verPanel(page, "/tesoreria/cartolas/importar", "bancos");
  const f = pantalla(page);
  await f.getByLabel("Cuenta bancaria").click({ timeout: 40_000 });
  await f.getByRole("option", { name: new RegExp(opciones.cuenta) }).click();
  await f.getByLabel("Plantilla de cartola").click();
  await f.getByRole("option", { name: "CSV de prueba" }).click();
  await f.locator("#archivo").setInputFiles(archivo(opciones.contenido));
  await f.getByText("Saldo final declarado").locator("xpath=following-sibling::input[1]").fill(opciones.saldoFinal);
  await f.getByRole("button", { name: "Previsualizar" }).click();
  return f;
}

/** El resumen de la previa: el valor que está bajo el rótulo. */
const dato = (f: Marco, rotulo: string) => f.getByText(rotulo, { exact: true }).locator("xpath=following-sibling::*[1]");

const conciliacion = (page: Parameters<typeof verPanel>[0]) => verPanel(page, "/tesoreria/conciliacion?hasta=2026-12-31", "bancos");
const pendientes = (f: Marco, titulo: string) => f.getByText(new RegExp(`^${titulo} \\(\\d+\\)$`));

test("G1: una cartola se importa y su saldo calculado coincide con el declarado", async ({ page }) => {
  // Con un saldo final que no es el que resulta, queda con errores y no se puede confirmar.
  let f = await previsualizar(page, { cuenta: "111111", contenido: CARTOLA, saldoFinal: "999" });
  await expect(f.getByText("Con errores")).toBeVisible({ timeout: 30_000 });
  await expect(f.getByRole("button", { name: "Confirmar importación" })).toBeDisabled();

  f = await previsualizar(page, { cuenta: "111111", contenido: CARTOLA, saldoFinal: SALDO_FINAL });
  await expect(f.getByText("Lista para confirmar")).toBeVisible({ timeout: 30_000 });
  await expect(dato(f, "Total abonos")).toHaveText("177.000");
  await expect(dato(f, "Total cargos")).toHaveText("34.500");
  await expect(dato(f, "Diferencia de cuadratura")).toHaveText("0");
  for (const d of ["Deposito cliente", "Pago arriendo", "Comision bancaria", "Transferencia garantia"]) await expect(f.getByText(d, { exact: true })).toBeVisible();
  await expect(f.getByText("Nuevo", { exact: true })).toHaveCount(4);

  await f.getByRole("button", { name: "Confirmar importación" }).click();
  // Tras importar, se abre el detalle de la cartola: 4 movimientos, todos pendientes de conciliar.
  await expect(dato(f, "Movimientos")).toHaveText("4", { timeout: 30_000 });
  await expect(dato(f, "Saldo final")).toHaveText(SALDO_FINAL);
  const mov = (texto: string) => f.locator("tr", { hasText: texto });
  await expect(mov("Comision bancaria")).toContainText("-4.500");
  await expect(mov("Transferencia garantia")).toContainText("77.000");
  await expect(f.getByText("Pendiente", { exact: true })).toHaveCount(4);
  await verPanel(page, "/tesoreria/cartolas", "bancos");
  const lista = pantalla(page).locator("tr", { hasText: "111111" });
  await expect(lista).toHaveCount(1, { timeout: 30_000 });
  await expect(lista).toContainText("2026-12-05 — 2026-12-25");
  await expect(lista.locator("td").nth(3)).toHaveText(SALDO_FINAL);
  await expect(lista.locator("td").nth(4)).toHaveText("4");
});

test("G2: reimportar la misma cartola no repite los movimientos", async ({ page }) => {
  const f = await previsualizar(page, { cuenta: "111111", contenido: CARTOLA, saldoFinal: SALDO_FINAL });
  await expect(f.getByText("Ya importado", { exact: true })).toHaveCount(4, { timeout: 30_000 });
  await expect(f.getByText("Nuevo", { exact: true })).toHaveCount(0);
  await f.getByRole("button", { name: "Confirmar importación" }).click();
  // El sistema responde (aviso) y se queda en la importación, sin abrir una cartola nueva.
  await expect(f.locator("[data-sonner-toast]").first()).toContainText("ya fueron importados", { timeout: 20_000 });
  // Aunque se confirme, no se agregan movimientos: sigue una sola cartola, con sus 4 movimientos.
  await verPanel(page, "/tesoreria/cartolas", "bancos");
  const filas = pantalla(page).locator("tr", { hasText: "111111" });
  await expect(filas.first()).toBeVisible({ timeout: 30_000 });
  await expect(filas).toHaveCount(1);
  await expect(filas.locator("td").nth(4)).toHaveText("4");
});

test("G3: las sugerencias calzan la cartola con los libros y baja lo pendiente", async ({ page }) => {
  await conciliacion(page);
  const f = pantalla(page);
  await expect(f.getByText("Sugerencias (2)")).toBeVisible({ timeout: 40_000 });
  await expect(pendientes(f, "En la cartola, sin calzar")).toContainText("(4)");
  await expect(pendientes(f, "En los libros, sin calzar")).toContainText("(3)");
  await f.getByRole("button", { name: "Conciliar sugerencias marcadas (2)" }).click();
  await expect(f.getByText("Sugerencias (2)")).toHaveCount(0, { timeout: 20_000 });
  await expect(pendientes(f, "En la cartola, sin calzar")).toContainText("(2)");
  await expect(pendientes(f, "En los libros, sin calzar")).toContainText("(1)");
  // Lo calzado queda en «Conciliados»; lo que sigue pendiente es lo que no tiene su par.
  await expect(f.getByText("Conciliados (2)")).toBeVisible();
  await expect(f.getByText("Comision bancaria").first()).toBeVisible();
  await expect(f.getByRole("checkbox", { name: /Deposito cliente/ })).toHaveCount(0);
  await expect(f.getByRole("checkbox", { name: /Pago arriendo/ })).toHaveCount(0);
  await f.getByText(/^Conciliados \(2\)$/).click();
  await expect(f.locator("div.border-t", { hasText: "Deposito cliente" })).toContainText("Libros 05-12-2026 · Depósito de cliente · 100.000");
  await expect(f.locator("div.border-t", { hasText: "Pago arriendo" })).toContainText("Libros 06-12-2026 · Pago de arriendo · -30.000");
});

test("G4: calzar a mano exige que los montos sean iguales", async ({ page }) => {
  await conciliacion(page);
  const f = pantalla(page);
  const marcar = (texto: RegExp) => f.getByRole("checkbox", { name: texto });
  const calzar = f.getByRole("button", { name: "Conciliar seleccionadas" });
  // Una comisión de -4.500 contra un depósito de 77.000 no calza: el botón queda deshabilitado.
  // Si la página aún no terminó de hidratarse, el clic no cambia el estado: se reintenta.
  await expect(async () => {
    await marcar(/Comision bancaria/).check({ timeout: 5_000 });
  }).toPass({ timeout: 40_000 });
  await marcar(/Depósito en garantía/).check();
  await expect(f.getByText(/Diferencia -?81\.500/)).toBeVisible();
  await expect(calzar).toBeDisabled();
  // Al cambiar la comisión por la transferencia de 77.000, los montos son iguales y se habilita.
  await marcar(/Comision bancaria/).uncheck();
  await marcar(/Transferencia garantia/).check();
  await expect(f.getByText(/Diferencia 0/)).toBeVisible();
  await expect(calzar).toBeEnabled();
  await calzar.click();
  await expect(pendientes(f, "En la cartola, sin calzar")).toContainText("(1)", { timeout: 20_000 });
  await expect(pendientes(f, "En los libros, sin calzar")).toContainText("(0)");
  await expect(f.getByText("Conciliados (3)")).toBeVisible();
});

test("G5: deshacer una conciliación devuelve las partidas a pendientes", async ({ page }) => {
  await conciliacion(page);
  const f = pantalla(page);
  await f.getByText(/^Conciliados \(3\)$/).click({ timeout: 40_000 });
  // Se deshace el grupo de la transferencia de garantía.
  const grupo = f.locator("div.border-t", { hasText: "Transferencia garantia" });
  await grupo.getByRole("button", { name: "Deshacer" }).click();
  await expect(pendientes(f, "En la cartola, sin calzar")).toContainText("(2)", { timeout: 20_000 });
  await expect(pendientes(f, "En los libros, sin calzar")).toContainText("(1)");
  await expect(f.getByText("Conciliados (2)")).toBeVisible();
  // Vuelven a pendientes justo la transferencia y el depósito en garantía; los otros dos calces siguen.
  await expect(f.getByRole("checkbox", { name: /Transferencia garantia/ })).toBeVisible();
  await expect(f.getByRole("checkbox", { name: /Depósito en garantía/ })).toBeVisible();
  await expect(f.locator("div.border-t", { hasText: "Deposito cliente" })).toHaveCount(1);
  await expect(f.locator("div.border-t", { hasText: "Pago arriendo" })).toHaveCount(1);
});

test("G6: desde un movimiento de la cartola se registra el pago y queda conciliado", async ({ page }) => {
  await conciliacion(page);
  let f = pantalla(page);
  const comision = f.locator("div.border-t", { hasText: "Comision bancaria" }).first();
  await comision.getByRole("link", { name: "Registrar" }).waitFor({ timeout: 40_000 });
  // El pago se registra directo contra una cuenta de gasto; el monto y la fecha vienen de la cartola.
  // Si la página aún no se hidrató, el clic en el enlace no navega: se reintenta.
  await expect(async () => {
    f = pantalla(page);
    const enlace = f.locator("div.border-t", { hasText: "Comision bancaria" }).first().getByRole("link", { name: "Registrar" });
    if (await enlace.count()) await enlace.click({ timeout: 3_000 });
    await expect(pantalla(page).getByRole("heading", { name: "Nuevo pago efectuado" })).toBeVisible({ timeout: 8_000 });
  }).toPass({ timeout: 60_000 });
  f = pantalla(page);
  await expect(f.getByText(/Movimiento de la cartola del 2026-12-20: Comision bancaria/)).toBeVisible();
  await f.getByRole("button", { name: "Cuenta de la línea 1" }).click();
  await f.locator("input:focus").fill("5.2.4");
  await f.locator("input:focus").press("Enter");
  // El método (la transferencia de esa cuenta) viene elegido desde la cartola.
  await f.getByRole("button", { name: "Registrar y contabilizar" }).click();
  // Vuelve a la conciliación (con la fecha de hoy, así que se vuelve a abrir al cierre de diciembre).
  await expect(f.getByRole("heading", { name: "Conciliación bancaria" })).toBeVisible({ timeout: 30_000 });
  await conciliacion(page);
  f = pantalla(page);
  // La comisión ya no está pendiente y quedó calzada con su asiento; solo queda la transferencia.
  await expect(pendientes(f, "En la cartola, sin calzar")).toContainText("(1)", { timeout: 30_000 });
  await expect(f.getByText("Conciliados (3)")).toBeVisible();
  await f.getByText(/^Conciliados \(3\)$/).click();
  const grupo = f.locator("div.border-t", { hasText: "Comision bancaria" });
  await expect(grupo).toContainText("Libros 20-12-2026 ·");
  await expect(grupo).toContainText("-4.500");
  // El asiento: debe el gasto elegido y haber el banco, por 4.500 y con la fecha de la cartola.
  await verPanel(page, "/contabilidad/asientos?desde=2026-12-01&hasta=2026-12-31", "bancos");
  await pantalla(page).getByText("Libro diario").waitFor({ timeout: 40_000 });
  const href = await pantalla(page).locator("tr", { hasText: "Comision bancaria" }).locator("a").first().getAttribute("href");
  await verPanel(page, href!.replace(/^\/panel\/[^/]+/, ""), "bancos");
  const asiento = pantalla(page);
  await expect(asiento.getByText("Contabilizado", { exact: true })).toBeVisible({ timeout: 40_000 });
  await expect(asiento.locator("tr", { hasText: "5.2.4" }).locator("td").nth(-2)).toHaveText("4.500");
  await expect(asiento.locator("tr", { hasText: "1.1.1" }).locator("td").nth(-1)).toHaveText("4.500");
  await expect(asiento.getByText("2026-12-20").first()).toBeVisible();
});

test("G7: una cuenta en dólares muestra los montos con dos decimales", async ({ page }) => {
  const dolares = ["Fecha;Descripcion;Documento;Monto", "10/12/2026;Pago exportacion;2001;1234.56"].join("\n");
  const f = await previsualizar(page, { cuenta: "222222", contenido: dolares, saldoFinal: "1234,56" });
  await expect(f.getByText("Lista para confirmar")).toBeVisible({ timeout: 30_000 });
  await expect(dato(f, "Total abonos")).toHaveText("1.234,56");
  await expect(dato(f, "Total cargos")).toHaveText("0,00");
  await expect(dato(f, "Diferencia de cuadratura")).toHaveText("0,00");
  await f.getByRole("button", { name: "Confirmar importación" }).click();
  await expect(f.locator("tr", { hasText: "Pago exportacion" })).toContainText("1.234,56", { timeout: 30_000 });
  await verPanel(page, "/tesoreria/cartolas", "bancos");
  const lista = pantalla(page).locator("tr", { hasText: "222222" });
  await expect(lista).toContainText("1.234,56", { timeout: 30_000 });
  // La conciliación es en la moneda funcional: la cuenta en dólares no aparece entre sus cuentas.
  await conciliacion(page);
  const c = pantalla(page);
  await c.getByLabel("Cuenta bancaria").or(c.getByRole("combobox")).first().click({ timeout: 40_000 });
  await expect(c.getByRole("option", { name: /222222/ })).toHaveCount(0);
});

test("L5: cada monto se ve con los decimales de su moneda, pesos sin decimales y dólares con dos", async ({ page }) => {
  // Depende de G1 (cartola en pesos) y G7 (cartola en dólares), que corren antes.
  await verPanel(page, "/tesoreria/cartolas", "bancos");
  const g = pantalla(page);
  const clp = g.locator("tr", { hasText: "111111" });
  const usd = g.locator("tr", { hasText: "222222" });
  await expect(usd).toContainText("1.234,56", { timeout: 40_000 });
  await expect(clp).toContainText("142.500");
  // En pesos ninguna celda lleva coma decimal; en dólares los montos son celdas con exactamente dos decimales.
  await expect(clp.getByRole("cell", { name: "142.500", exact: true })).toHaveCount(1);
  expect((await clp.getByRole("cell").allTextContents()).filter((t) => /,/.test(t.trim()) && /\d/.test(t))).toEqual([]);
  await expect(usd.getByRole("cell", { name: "1.234,56", exact: true })).toHaveCount(1);
  await expect(usd.getByRole("cell", { name: "0,00", exact: true })).toHaveCount(1);
  const montosUsd = (await usd.getByRole("cell").allTextContents()).map((t) => t.trim()).filter((t) => /^-?[\d.]+(,\d+)?$/.test(t) && t.includes(","));
  expect(montosUsd.length).toBeGreaterThan(0);
  for (const m of montosUsd) expect(m).toMatch(/,\d{2}$/);
});
