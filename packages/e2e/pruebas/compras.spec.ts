import { expect, test } from "@playwright/test";
import { ingresar, pantalla, verPanel } from "./ayudas";

type Marco = ReturnType<typeof pantalla>;
let folio = 100_000 + Math.floor(Math.random() * 800_000);

/** Abre la factura de compra, elige al proveedor y llena una línea de servicio (sin folio si se pide). */
async function nuevaCompra(page: Parameters<typeof verPanel>[0], o: { precio: string; impuesto: "IVA-CF" | "EXE"; sinFolio?: boolean }) {
  await verPanel(page, "/compras/facturas", "cobros");
  const f = pantalla(page);
  await f.getByRole("link", { name: /Nuev/ }).or(f.getByRole("button", { name: /Nuev/ })).first().click({ timeout: 40_000 });
  await f.getByText("Selecciona un proveedor").first().click();
  await f.locator("input:focus").fill("Prueba");
  await page.keyboard.press("Enter");
  await f.getByText("Artículo", { exact: true }).first().click();
  await f.locator("[role=option]", { hasText: "Servicio" }).click();
  if (!o.sinFolio) await f.getByText("Folio SII *").locator("xpath=following::input[1]").fill(String(++folio));
  await f.getByText("Selecciona una cuenta").click();
  await f.locator("input:focus").fill("5.2.2");
  await page.keyboard.press("Enter");
  const linea = f.locator("tbody tr").first();
  await linea.locator("input").first().fill("Arriendo e2e");
  await linea.locator("input[type=number]").first().fill("1");
  await linea.locator("input[type=text]").first().fill(o.precio);
  await linea.locator("button").nth(1).click();
  await f.locator("[role=option]", { hasText: o.impuesto }).click();
  return f;
}

test.beforeEach(async ({ page }) => {
  await ingresar(page, "contador");
});

test("E1 y E2: factura de compra con IVA y folio obligatorio", async ({ page }) => {
  // E2: sin folio no se contabiliza.
  let f = await nuevaCompra(page, { precio: "50000", impuesto: "IVA-CF", sinFolio: true });
  await f.getByRole("button", { name: "Guardar y contabilizar" }).click();
  await expect(f.getByText(/Indica el folio SII/).first()).toBeVisible({ timeout: 20_000 });
  await expect(f.getByText("Contabilizado", { exact: true })).toHaveCount(0);

  // E1: con folio, debe Gasto 50.000 e IVA crédito 9.500, haber Proveedores 59.500.
  f = await nuevaCompra(page, { precio: "50000", impuesto: "IVA-CF" });
  await f.getByRole("button", { name: "Guardar y contabilizar" }).click();
  await expect(f.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  const href = await f.getByRole("link", { name: "Ver asiento contable completo" }).first().getAttribute("href");
  await page.goto(href!);
  const g = pantalla(page);
  await expect(g.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 40_000 });
  const celda = (cuenta: string, columna: "debe" | "haber") => g.locator("tr", { hasText: cuenta }).locator("td").nth(columna === "debe" ? -2 : -1);
  await expect(celda("5.2.2 Arriendo", "debe")).toHaveText("50.000");
  await expect(celda("1.1.3 IVA Crédito Fiscal", "debe")).toHaveText("9.500");
  await expect(celda("2.1.1 Proveedores Nacionales", "haber")).toHaveText("59.500");
  await expect(celda("Total", "debe")).toHaveText("59.500");
  await expect(celda("Total", "haber")).toHaveText("59.500");
});

test("E3: la nota de crédito de compra revierte gasto, IVA y proveedor", async ({ page }) => {
  let f = await nuevaCompra(page, { precio: "50000", impuesto: "IVA-CF" });
  const folioFactura = folio;
  await f.getByRole("button", { name: "Guardar y contabilizar" }).click();
  await expect(f.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 20_000 });

  await verPanel(page, "/compras/notas-credito", "cobros");
  f = pantalla(page);
  await f.getByText("Nuevo nota de crédito").click({ timeout: 40_000 });
  await f.getByText("Selecciona un proveedor").first().click();
  await f.locator("input:focus").fill("Prueba");
  await page.keyboard.press("Enter");
  await f.getByText("Artículo", { exact: true }).first().click();
  await f.locator("[role=option]", { hasText: "Servicio" }).click();
  await f.getByText("Folio SII *").locator("xpath=following::input[1]").fill(String(++folio));
  await f.getByText("Selecciona la factura").click();
  await f.locator("input:focus").fill(String(folioFactura));
  await page.keyboard.press("Enter");
  await f.getByText("Selecciona una cuenta").click();
  await f.locator("input:focus").fill("5.2.2");
  await page.keyboard.press("Enter");
  const linea = f.locator("tbody tr").first();
  await linea.locator("input").first().fill("Corrección e2e");
  await linea.locator("input[type=number]").first().fill("1");
  await linea.locator("input[type=text]").first().fill("50000");
  await linea.locator("button").nth(1).click();
  await f.locator("[role=option]", { hasText: "IVA-CF" }).click();
  await f.getByRole("button", { name: "Guardar y contabilizar" }).click();
  await expect(f.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  const href = await f.getByRole("link", { name: "Ver asiento contable completo" }).first().getAttribute("href");
  await page.goto(href!);
  const g = pantalla(page);
  await expect(g.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 40_000 });
  const celda = (cuenta: string, columna: "debe" | "haber") => g.locator("tr", { hasText: cuenta }).locator("td").nth(columna === "debe" ? -2 : -1);
  await expect(celda("2.1.1 Proveedores Nacionales", "debe")).toHaveText("59.500");
  await expect(celda("5.2.2 Arriendo", "haber")).toHaveText("50.000");
  await expect(celda("1.1.3 IVA Crédito Fiscal", "haber")).toHaveText("9.500");
  await expect(celda("Total", "debe")).toHaveText("59.500");
  await expect(celda("Total", "haber")).toHaveText("59.500");
});

test("F5: pagar la factura por transferencia la deja en cero", async ({ page }) => {
  // Una factura que queda abierta, para distinguir «cargó la lista» de «la lista está vacía».
  const abierta = await nuevaCompra(page, { precio: "1000", impuesto: "EXE" });
  await abierta.getByRole("button", { name: "Guardar y contabilizar" }).click();
  await expect(abierta.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  const f = await nuevaCompra(page, { precio: "50000", impuesto: "IVA-CF" });
  const folioFactura = folio;
  await f.getByRole("button", { name: "Guardar y contabilizar" }).click();
  await expect(f.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 20_000 });

  await verPanel(page, "/tesoreria/pagos-efectuados/nuevo", "cobros");
  const p = pantalla(page);
  await p.getByText("Selecciona un proveedor").first().click({ timeout: 40_000 });
  await p.getByText("Proveedor Prueba SA").click();
  const fila = (g: Marco) => g.locator("tr", { hasText: String(folioFactura) });
  await fila(p).locator("input[type=checkbox]").check();
  await p.getByText("Selecciona", { exact: true }).first().click();
  await p.getByRole("option", { name: "Transferencia" }).click();
  await p.getByRole("button", { name: "Registrar y contabilizar" }).click();
  await expect(p.getByText("Contabilizado", { exact: true })).toBeVisible({ timeout: 20_000 });
  const celda = (cuenta: string, columna: "debe" | "haber") => p.locator("table").last().locator("tr", { hasText: cuenta }).locator("td").nth(columna === "debe" ? -2 : -1);
  await expect(celda("PR-00001 Proveedor Prueba SA", "debe")).toHaveText("59.500");
  await expect(celda("Total", "debe")).toHaveText("59.500");
  await expect(celda("Total", "haber")).toHaveText("59.500");
  await expect(celda("1.1.1 — Caja y Bancos", "haber")).toHaveText("59.500");

  // La factura sale de lo pendiente (se espera a que cargue la lista con otra factura abierta).
  await verPanel(page, "/tesoreria/pagos-efectuados/nuevo", "cobros");
  const q = pantalla(page);
  await q.getByText("Selecciona un proveedor").first().click({ timeout: 40_000 });
  await q.getByText("Proveedor Prueba SA").click();
  await expect(q.locator("tr", { hasText: "1.000" }).first()).toBeVisible({ timeout: 20_000 });
  await expect(fila(q)).toHaveCount(0);
});
