import { expect, test } from "@playwright/test";
import { ingresar, pantalla, verPanel } from "./ayudas";

type Marco = ReturnType<typeof pantalla>;
let folio = 100_000 + Math.floor(Math.random() * 800_000);

/** Abre «Nueva factura», elige al cliente y llena una línea de servicio. */
async function nuevaFactura(page: Parameters<typeof verPanel>[0], o: { cuenta?: string; precio: string; impuesto: "IVA-DF" | "EXE" }) {
  await verPanel(page, "/ventas/facturas", "cobros");
  const f = pantalla(page);
  await f.getByText("Nueva factura").first().click({ timeout: 40_000 });
  await f.getByText("Selecciona un cliente").first().click();
  await f.locator("input:focus").fill("Prueba");
  await page.keyboard.press("Enter");
  await f.getByText("Artículo", { exact: true }).first().click();
  await f.locator("[role=option]", { hasText: "Servicio" }).click();
  await f.getByText("Folio SII *").locator("xpath=following::input[1]").fill(String(++folio));
  await f.getByText("Selecciona una cuenta").click();
  await f.locator("input:focus").fill(o.cuenta ?? "4.1.2");
  await page.keyboard.press("Enter");
  const linea = f.locator("tbody tr").first();
  await linea.locator("input").first().fill("Servicio e2e");
  await linea.locator("input[type=number]").first().fill("1");
  await linea.locator("input[type=text]").first().fill(o.precio);
  await linea.locator("button").nth(1).click();
  await f.locator("[role=option]", { hasText: o.impuesto }).click();
  return f;
}

async function contabilizar(f: Marco) {
  await f.getByRole("button", { name: "Guardar y contabilizar" }).click();
  await expect(f.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
}

test.beforeEach(async ({ page }) => {
  await ingresar(page, "contador");
});

/** Abre el asiento contable de la factura recién contabilizada. */
async function verAsiento(page: Parameters<typeof verPanel>[0], f: Marco) {
  const href = await f.getByRole("link", { name: "Ver asiento contable completo" }).first().getAttribute("href");
  await page.goto(href!);
  const g = pantalla(page);
  await expect(g.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 40_000 });
  return g;
}

test("D1: factura exenta debe Clientes y haber Ingreso por el total", async ({ page }) => {
  const f = await nuevaFactura(page, { precio: "100000", impuesto: "EXE" });
  await expect(f.getByText("Total", { exact: true }).locator("xpath=following-sibling::*[1]")).toContainText("100.000");
  await contabilizar(f);
  const g = await verAsiento(page, f);
  const celda = (cuenta: string, columna: "debe" | "haber") => g.locator("tr", { hasText: cuenta }).locator("td").nth(columna === "debe" ? -2 : -1);
  await expect(celda("1.1.2 Clientes Nacionales", "debe")).toHaveText("100.000");
  await expect(celda("4.1.2 Servicios Prestados", "haber")).toHaveText("100.000");
});

test("D2: factura afecta a IVA suma 19% y separa el IVA débito", async ({ page }) => {
  const f = await nuevaFactura(page, { precio: "100000", impuesto: "IVA-DF" });
  await expect(f.getByText("IVA", { exact: true }).locator("xpath=following-sibling::*[1]")).toContainText("19.000");
  await expect(f.getByText("Total", { exact: true }).locator("xpath=following-sibling::*[1]")).toContainText("119.000");
  await contabilizar(f);
  const g = await verAsiento(page, f);
  const celda = (cuenta: string, columna: "debe" | "haber") => g.locator("tr", { hasText: cuenta }).locator("td").nth(columna === "debe" ? -2 : -1);
  await expect(celda("1.1.2 Clientes Nacionales", "debe")).toHaveText("119.000");
  await expect(celda("4.1.2 Servicios Prestados", "haber")).toHaveText("100.000");
  await expect(celda("2.1.2 IVA Débito Fiscal", "haber")).toHaveText("19.000");
});

test("D5: una cuenta de orden no sirve como cuenta de ingreso", async ({ page }) => {
  const f = await nuevaFactura(page, { cuenta: "6.2", precio: "1000", impuesto: "EXE" });
  await f.getByRole("button", { name: "Guardar y contabilizar" }).click();
  await expect(f.getByText(/es de orden: un documento no puede contabilizar en ella/).first()).toBeVisible({ timeout: 20_000 });
  await expect(f.getByText("Contabilizado", { exact: true })).toHaveCount(0);
});

test("D3: la nota de crédito por el total deja la factura sin saldo", async ({ page }) => {
  const f = await nuevaFactura(page, { precio: "100000", impuesto: "IVA-DF" });
  await contabilizar(f);
  const numero = (await f.getByText(/^V-\d{6} · Factura$/).innerText()).split(" ")[0]!;
  await f.getByRole("button", { name: "Emitir nota de crédito" }).click();
  await expect(f.getByRole("dialog")).toBeVisible();
  await expect(f.getByRole("dialog").locator("input").first()).toHaveValue(/119\.000/);
  await f.getByRole("dialog").getByRole("button").filter({ hasNotText: /Cancelar|Cerrar/ }).last().click();
  await expect(f.getByText(/Nota de [Cc]rédito/).first()).toBeVisible({ timeout: 30_000 });
  // La nota nace como borrador: se le pone folio y se contabiliza.
  await expect(f.getByText("Borrador", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  await f.getByText("Folio SII *").locator("xpath=following::input[1]").fill(String(++folio));
  await contabilizar(f);
  // La nota revierte la venta: debe Ingreso 100.000 e IVA débito 19.000, haber Clientes 119.000.
  const asiento = await verAsiento(page, f);
  const celdaNc = (cuenta: string, columna: "debe" | "haber") => asiento.locator("tr", { hasText: cuenta }).locator("td").nth(columna === "debe" ? -2 : -1);
  await expect(celdaNc("4.1.2 Servicios Prestados", "debe")).toHaveText("100.000");
  await expect(celdaNc("2.1.2 IVA Débito Fiscal", "debe")).toHaveText("19.000");
  await expect(celdaNc("1.1.2 Clientes Nacionales", "haber")).toHaveText("119.000");
  await verPanel(page, "/ventas/facturas", "cobros");
  const g = pantalla(page);
  await expect(g.locator("tr", { hasText: numero })).toContainText("119.000", { timeout: 40_000 });
  await expect(g.locator("tr", { hasText: numero }).locator("td").nth(7)).toHaveText(/^0/);
});

test("D4: se anula una factura sin cobros y no una que ya tiene un cobro aplicado", async ({ page }) => {
  test.setTimeout(150_000); // crea dos facturas, un cobro y una anulación: pasa el límite normal de 60 s
  await page.context().clearCookies();
  await ingresar(page, "admin");
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago" }).format(new Date());
  const anular = async (f: Marco) => {
    await f.getByRole("button", { name: "Anular", exact: true }).click();
    await f.locator("#fecha-reversa").fill(hoy);
    await f.locator("#motivo-anulacion").fill("Prueba de anulación");
    await f.getByRole("dialog").getByRole("button", { name: /Anular|Reversar|Confirmar/ }).last().click();
  };

  // Sin cobros: se anula y desaparece de lo pendiente.
  let f = await nuevaFactura(page, { precio: "1000", impuesto: "EXE" });
  await contabilizar(f);
  const numeroA = (await f.getByText(/^V-\d{6} · Factura$/).innerText()).split(" ")[0]!;
  await anular(f);
  await expect(f.getByText("Anulado", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  await verPanel(page, `/contabilidad/asientos?desde=${hoy}&hasta=${hoy}`, "cobros");
  await expect(pantalla(page).getByText(new RegExp(`Reversa: .*${numeroA.replace("V-", "")}|Reversa: Factura`)).first()).toBeVisible({ timeout: 40_000 });
  await verPanel(page, "/tesoreria/pagos-recibidos/nuevo", "cobros");
  await pantalla(page).getByText("Selecciona un cliente").first().click({ timeout: 40_000 });
  await pantalla(page).getByText("Cliente Prueba SA (76222222-7)").click();
  await expect(pantalla(page).getByText("Factura V-000002")).toBeVisible({ timeout: 20_000 });
  await expect(pantalla(page).getByText(`Factura ${numeroA}`)).toHaveCount(0);

  // Con un cobro aplicado: lo rechaza y la factura sigue contabilizada.
  f = await nuevaFactura(page, { precio: "2000", impuesto: "EXE" });
  await contabilizar(f);
  const numeroB = (await f.getByText(/^V-\d{6} · Factura$/).innerText()).split(" ")[0]!;
  await verPanel(page, "/tesoreria/pagos-recibidos/nuevo", "cobros");
  const c = pantalla(page);
  await c.getByText("Selecciona un cliente").first().click({ timeout: 40_000 });
  await c.getByText("Cliente Prueba SA (76222222-7)").click();
  await c.getByLabel(`Seleccionar ${numeroB}`).check();
  await c.getByText("Selecciona", { exact: true }).first().click();
  await c.getByRole("option", { name: "Transferencia" }).click();
  await c.getByRole("button", { name: "Registrar y contabilizar" }).click();
  await expect(c.getByText("Contabilizado", { exact: true })).toBeVisible({ timeout: 20_000 });
  await verPanel(page, "/ventas/facturas", "cobros");
  await pantalla(page).getByText(numeroB).first().click();
  const g = pantalla(page);
  await expect(g.getByRole("button", { name: "Anular", exact: true })).toBeVisible({ timeout: 40_000 });
  await anular(g);
  await expect(g.getByText("anula primero el pago", { exact: false })).toBeVisible({ timeout: 20_000 });
  await expect(g.getByText("Anulado", { exact: true })).toHaveCount(0);
});
