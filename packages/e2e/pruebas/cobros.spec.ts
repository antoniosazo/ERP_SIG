import { expect, test } from "@playwright/test";
import { ingresar, pantalla, verPanel } from "./ayudas";

type Marco = ReturnType<typeof pantalla>;

/** Abre el cobro, elige al cliente y marca las facturas indicadas (por su número V-00000n). */
async function nuevoCobro(page: Parameters<typeof verPanel>[0], facturas: string[]) {
  await verPanel(page, "/tesoreria/pagos-recibidos/nuevo", "cobros");
  const f = pantalla(page);
  await f.getByText("Selecciona un cliente").first().click({ timeout: 40_000 });
  await f.getByText("Cliente Prueba SA (76222222-7)").click();
  for (const n of facturas) await f.getByLabel(`Seleccionar ${n}`).check();
  return f;
}

async function medio(f: Marco, metodo: string, monto?: string) {
  await f.getByText("Selecciona", { exact: true }).first().click();
  await f.getByRole("option", { name: metodo }).click();
  if (monto) await f.locator("input[type=text]").last().fill(monto);
}

test.beforeEach(async ({ page }) => {
  await ingresar(page, "contador");
});

const filaDe = (f: Marco, factura: string) => f.locator("tr", { hasText: factura });
/** Saldo (columna «Saldo») de una factura en la lista de documentos pendientes del cobro. */
const saldoDe = (f: Marco, factura: string) => filaDe(f, factura).locator("td").nth(6);
/** Celda de la tabla del asiento (la última de la ficha del pago) para una cuenta y columna. */
const celdaAsiento = (f: Marco, cuenta: string, columna: "debe" | "haber") =>
  f.locator("table").last().locator("tr", { hasText: cuenta }).locator("td").nth(columna === "debe" ? -2 : -1);
const hoyEnChile = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago" }).format(new Date());

test.describe.configure({ mode: "serial" });

test("F1: cobro total por transferencia deja la factura en cero", async ({ page }) => {
  const f = await nuevoCobro(page, ["V-000001"]);
  await medio(f, "Transferencia");
  await f.getByRole("button", { name: "Registrar y contabilizar" }).click();
  await expect(f.getByText("Contabilizado", { exact: true })).toBeVisible({ timeout: 20_000 });
  // El asiento: debe Caja y Bancos, haber el cliente, por el total.
  await expect(celdaAsiento(f, "1.1.1 — Caja y Bancos", "debe")).toHaveText("100.000");
  await expect(celdaAsiento(f, "CL-00001", "haber")).toHaveText("100.000");
  // La factura ya no está pendiente (se espera primero a que cargue la lista).
  const g = await nuevoCobro(page, []);
  await expect(g.getByText("Factura V-000002")).toBeVisible();
  await expect(g.getByText("Factura V-000001")).toHaveCount(0);
});

test("F2: un cobro parcial deja la factura abierta por el resto", async ({ page }) => {
  const f = await nuevoCobro(page, ["V-000002"]);
  await filaDe(f, "V-000002").locator("input[type=text]").fill("40000");
  await medio(f, "Transferencia");
  await expect(f.getByText("Total medios de cobro").locator("xpath=following-sibling::*[1]")).toContainText("40.000");
  await f.getByRole("button", { name: "Registrar y contabilizar" }).click();
  await expect(f.getByText("Contabilizado", { exact: true })).toBeVisible({ timeout: 20_000 });
  const g = await nuevoCobro(page, []);
  await expect(filaDe(g, "V-000002")).toContainText("60.000");
});

test("F3 y F4: el exceso queda como anticipo y se aplica a otra factura sin asiento nuevo", async ({ page }) => {
  const f = await nuevoCobro(page, ["V-000003"]);
  await medio(f, "Transferencia", "80000");
  await f.getByRole("button", { name: "Registrar y contabilizar" }).click();
  await expect(f.getByText("Contabilizado", { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(f.getByText("Anticipo (sin documento)")).toBeVisible();
  await expect(f.getByText("Aplicar lo que quedó a cuenta (30.000)")).toBeVisible();
  // El asiento del cobro es solo por lo recibido (80.000), no por lo aplicado a facturas.
  await expect(celdaAsiento(f, "1.1.1 — Caja y Bancos", "debe")).toHaveText("80.000");
  const asientoDelCobro = (await f.getByText(/^Asiento N° \d+ · /).innerText()).split(" · ")[0];
  // F4: aplicar 30.000 de ese anticipo a la factura V-000004.
  await filaDe(f, "V-000004").locator("input").first().fill("30000");
  await expect(f.getByText("Se aplica 30.000 · quedan 0 a cuenta")).toBeVisible();
  await f.getByRole("button", { name: "Aplicar", exact: true }).click();
  await expect(f.getByText(/Aplicar lo que quedó a cuenta/)).toHaveCount(0, { timeout: 20_000 });
  // Aplicar el anticipo no genera un asiento nuevo: la ficha sigue mostrando el mismo.
  await expect(f.getByText(/^Asiento N° \d+ · /)).toHaveText(new RegExp(`^${asientoDelCobro}`));
  const g = await nuevoCobro(page, []);
  await expect(filaDe(g, "V-000004")).toContainText("40.000");
});

test("F9: anular un cobro devuelve el saldo a la factura", async ({ page }) => {
  let f = await nuevoCobro(page, ["V-000004"]);
  const saldoAntes = (await saldoDe(f, "V-000004").innerText()).trim();
  await medio(f, "Transferencia");
  await f.getByRole("button", { name: "Registrar y contabilizar" }).click();
  await expect(f.getByText("Contabilizado", { exact: true })).toBeVisible({ timeout: 20_000 });
  // Con el cobro, la factura sale de los pendientes (se espera a que cargue la lista).
  let g = await nuevoCobro(page, []);
  await expect(g.getByText("Factura V-000002")).toBeVisible();
  await expect(g.getByText("Factura V-000004")).toHaveCount(0);
  await page.goBack();
  page.once("dialog", (d) => void d.accept("Cobro mal registrado"));
  await pantalla(page).getByRole("button", { name: "Anular pago" }).click();
  await expect(pantalla(page).getByText("Anulado", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  g = await nuevoCobro(page, []);
  await expect(saldoDe(g, "V-000004")).toHaveText(saldoAntes);
  // La reversa del asiento existe en el libro diario.
  await verPanel(page, `/contabilidad/asientos?desde=${hoyEnChile()}&hasta=${hoyEnChile()}`, "cobros");
  await expect(pantalla(page).getByText(/Reversa/).first()).toBeVisible({ timeout: 40_000 });
});

test("F6, F7 y F8: cheque recibido, depósito y protesto", async ({ page }) => {
  const f = await nuevoCobro(page, ["V-000005"]);
  await medio(f, "Cheque");
  await f.getByText("N° de cheque").locator("xpath=following::input[1]").fill("555");
  await f.locator("input[type=date]").last().fill(hoyEnChile());
  await f.getByRole("button", { name: "Registrar y contabilizar" }).click();
  await expect(f.getByText("Contabilizado", { exact: true })).toBeVisible({ timeout: 20_000 });
  const numeroPago = (await f.getByRole("heading", { name: /^Pago recibido PR/ }).innerText()).replace("Pago recibido ", "").trim();
  // El cobro con cheque no toca el banco: queda en la cuenta transitoria.
  await expect(celdaAsiento(f, "1.1.9 — Cheques en cartera", "debe")).toHaveText("80.000");
  await expect(celdaAsiento(f, "CL-00001", "haber")).toHaveText("80.000");

  // F6: depositarlo lo pasa a depositado y recién ahí entra al banco.
  await verPanel(page, "/tesoreria/cheques", "cobros");
  const c = pantalla(page);
  await c.getByText("555").waitFor({ timeout: 40_000 });
  await c.locator("input[type=checkbox]").last().check();
  await c.getByRole("button", { name: /Depositar seleccionados/ }).click();
  await c.getByText("Selecciona una cuenta").click();
  await c.locator("[role=option]").first().click();
  await c.getByRole("button", { name: "Registrar depósito" }).click();
  await expect(c.getByRole("button", { name: "Registrar depósito" })).toHaveCount(0, { timeout: 20_000 });
  await verPanel(page, "/tesoreria/depositos", "cobros");
  await expect(pantalla(page).getByText("80.000").first()).toBeVisible({ timeout: 40_000 });
  await verPanel(page, "/tesoreria/cheques", "cobros");
  const d = pantalla(page);
  await d.getByText("Depositados").click();
  await expect(d.getByText("555")).toBeVisible();
  await d.getByRole("button", { name: "Protestar" }).click();
  const dialogo = d.getByRole("dialog");
  // F8: con una fecha futura el sistema lo rechaza.
  await dialogo.locator("#fechaProt").fill("2099-01-01");
  await dialogo.locator("#motivo").fill("Sin fondos");
  await dialogo.getByRole("button", { name: "Registrar protesto" }).click();
  await expect(d.getByText(/futur/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(d.getByText("Estado: protestado")).toHaveCount(0);
  // F7: con la fecha de hoy y gastos de 5.000.
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago" }).format(new Date());
  await dialogo.locator("#fechaProt").fill(hoy);
  await dialogo.locator("#gastos").fill("5000");
  await dialogo.getByText("Selecciona", { exact: true }).click();
  await d.locator("[role=option]").first().click();
  await dialogo.getByRole("button", { name: "Registrar protesto" }).click();
  await expect(dialogo).toHaveCount(0, { timeout: 20_000 });
  await verPanel(page, `/contabilidad/asientos?desde=${hoyEnChile()}&hasta=${hoyEnChile()}`, "cobros");
  await pantalla(page).getByText("Libro diario").waitFor({ timeout: 40_000 });
  // El protesto carga el banco por el cheque más los gastos (80.000 + 5.000) y el depósito fue por 80.000.
  await expect(pantalla(page).locator("tr", { hasText: "Protesto cheque N° 555" })).toContainText("85.000");
  await expect(pantalla(page).locator("tr", { hasText: "Depósito de cheques" })).toContainText("80.000");
  // La factura vuelve a quedar pendiente por el monto del cheque.
  const g = await nuevoCobro(page, []);
  await expect(filaDe(g, "V-000005")).toContainText("80.000");
  // El detalle del cobro original no muestra un anticipo falso.
  await verPanel(page, "/tesoreria/pagos-recibidos", "cobros");
  await pantalla(page).getByText(numeroPago).first().click();
  await expect(pantalla(page).getByRole("heading", { name: `Pago recibido ${numeroPago}` })).toBeVisible({ timeout: 40_000 });
  await expect(pantalla(page).getByText(/reapertura por cheque protestado/)).toBeVisible();
  await expect(pantalla(page).getByText("-80.000")).toBeVisible();
  await expect(pantalla(page).getByText("Anticipo (sin documento)")).toHaveCount(0);
});
