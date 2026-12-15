import { expect, test } from "@playwright/test";
import { ingresar, pantalla, verPanel } from "./ayudas";

type Marco = ReturnType<typeof pantalla>;
let folio = 100_000 + Math.floor(Math.random() * 800_000);

// Las pruebas van en orden: P2 cobra la factura de P1 y P3 crea otra con cuatro decimales.
test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ page }) => {
  await ingresar(page, "contador");
});

/** Factura de venta exenta en dólares al tipo de cambio dado. */
async function facturaUsd(page: Parameters<typeof verPanel>[0], o: { usd: string; tipoCambio: string }) {
  await verPanel(page, "/ventas/facturas", "moneda");
  const f = pantalla(page);
  await f.getByText("Nueva factura").first().click({ timeout: 40_000 });
  await f.getByText("Selecciona un cliente").first().click();
  await f.locator("input:focus").fill("Prueba");
  await page.keyboard.press("Enter");
  await f.getByText("Artículo", { exact: true }).first().click();
  await f.locator("[role=option]", { hasText: "Servicio" }).click();
  await f.getByText("Folio SII *").locator("xpath=following::input[1]").fill(String(++folio));
  await f.getByText("Selecciona una cuenta").click();
  await f.locator("input:focus").fill("4.1.2");
  await page.keyboard.press("Enter");
  const linea = f.locator("tbody tr").first();
  await linea.locator("input").first().fill("Servicio en dólares");
  await linea.locator("input[type=number]").first().fill("1");
  await linea.locator("input[type=text]").first().fill(o.usd);
  await linea.locator("button").nth(1).click();
  await f.locator("[role=option]", { hasText: "EXE" }).click();
  await f.getByText("Más opciones", { exact: false }).first().click();
  await f.getByText("Moneda", { exact: true }).locator("xpath=following::button[1]").click();
  await f.getByRole("option", { name: /USD/ }).click();
  await f.getByText("Tipo de cambio", { exact: true }).locator("xpath=following::input[1]").fill(o.tipoCambio);
  return f;
}

const celda = (f: Marco, cuenta: string, columna: "debe" | "haber") => f.locator("tr", { hasText: cuenta }).locator("td").nth(columna === "debe" ? -2 : -1);

test("P1: una factura en dólares queda en pesos al tipo de cambio", async ({ page }) => {
  const f = await facturaUsd(page, { usd: "1000", tipoCambio: "900" });
  await f.getByRole("button", { name: "Guardar y contabilizar" }).click();
  await expect(f.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  const href = await f.getByRole("link", { name: "Ver asiento contable completo" }).first().getAttribute("href");
  await page.goto(href!);
  const g = pantalla(page);
  await expect(g.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 40_000 });
  await expect(celda(g, "1.1.2", "debe")).toHaveText("900.000");
  await expect(celda(g, "4.1.2", "haber")).toHaveText("900.000");
  // Cada línea conserva su origen: 1.000 dólares a tipo de cambio 900.
  await expect(g.locator("tr", { hasText: "1.1.2" })).toContainText("USD · TC 900");
  await expect(g.locator("tr", { hasText: "1.1.2" })).toContainText("Debe 1.000");
});

test("P2: cobrar a otro tipo de cambio salda la factura y registra la diferencia de cambio", async ({ page }) => {
  await verPanel(page, "/tesoreria/pagos-recibidos/nuevo", "moneda");
  const f = pantalla(page);
  await f.getByText("Selecciona un cliente").first().click({ timeout: 40_000 });
  await f.getByText("Cliente Prueba SA (76222222-7)").click();
  await f.getByLabel("Seleccionar V-000001").check();
  await f.getByText("Selecciona", { exact: true }).first().click();
  await f.getByRole("option", { name: "Transferencia USD" }).click();
  await f.locator("#tipoCambio").fill("920");
  await expect(f.getByText(/Ganancia por diferencia de cambio: \$ 20\.000/)).toBeVisible({ timeout: 10_000 });
  await f.getByRole("button", { name: "Registrar y contabilizar" }).click();
  await expect(f.getByText("Contabilizado", { exact: true })).toBeVisible({ timeout: 20_000 });
  const asiento = (cuenta: string, columna: "debe" | "haber") => f.locator("table").last().locator("tr", { hasText: cuenta }).locator("td").nth(columna === "debe" ? -2 : -1);
  await expect(asiento("1.1.8", "debe")).toContainText("920.000");
  await expect(asiento("Cliente Prueba SA", "haber")).toContainText("900.000");
  await expect(asiento("5.2.5", "haber")).toContainText("20.000");
});

test("P3: un tipo de cambio con 4 decimales se guarda y se muestra completo", async ({ page }) => {
  const f = await facturaUsd(page, { usd: "1000", tipoCambio: "900.1234" });
  await f.getByRole("button", { name: "Guardar y contabilizar" }).click();
  await expect(f.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  await expect(f.getByText("Tipo de cambio", { exact: true }).locator("xpath=following::input[1]")).toHaveValue(/^900[.,]1234/);
  const href = await f.getByRole("link", { name: "Ver asiento contable completo" }).first().getAttribute("href");
  await page.goto(href!);
  const g = pantalla(page);
  await expect(g.locator("tr", { hasText: "1.1.2" })).toContainText(/TC 900[.,]1234/, { timeout: 40_000 });
  // 1.000 × 900,1234 = 900.123,4 → 900.123 en pesos (con 900,12 daría 900.120).
  await expect(celda(g, "1.1.2", "debe")).toHaveText("900.123");
});
