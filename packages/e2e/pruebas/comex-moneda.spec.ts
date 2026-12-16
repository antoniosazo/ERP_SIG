import { expect, test } from "@playwright/test";
import { ingresar, pantalla, verPanel } from "./ayudas";

type Marco = ReturnType<typeof pantalla>;
let folio = 700_000 + Math.floor(Math.random() * 200_000);
let folioPagado = 0;

// Proveedor extranjero (Acme Inc) en una empresa con dólares. Las pruebas van en orden: CX2 paga la factura de CX1.
test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ page }) => {
  await ingresar(page, "contador");
});

const celda = (f: Marco, cuenta: string, columna: "debe" | "haber") => f.locator("tr", { hasText: cuenta }).locator("td").nth(columna === "debe" ? -2 : -1);

/** Factura de compra exenta en dólares al tipo de cambio dado. */
async function compraUsd(page: Parameters<typeof verPanel>[0], o: { usd: string; tipoCambio: string }) {
  await verPanel(page, "/compras/facturas", "comprasusd");
  const f = pantalla(page);
  await f.getByRole("link", { name: /Nuev/ }).or(f.getByRole("button", { name: /Nuev/ })).first().click({ timeout: 40_000 });
  await f.getByText("Selecciona un proveedor").first().click();
  await f.locator("input:focus").fill("Acme");
  await page.keyboard.press("Enter");
  await f.getByText("Artículo", { exact: true }).first().click();
  await f.locator("[role=option]", { hasText: "Servicio" }).click();
  await f.getByText("Folio SII *").locator("xpath=following::input[1]").fill(String(++folio));
  await f.getByText("Selecciona una cuenta").click();
  await f.locator("input:focus").fill("5.2.2");
  await page.keyboard.press("Enter");
  const linea = f.locator("tbody tr").first();
  await linea.locator("input").first().fill("Licencia en dólares");
  await linea.locator("input[type=number]").first().fill("1");
  await linea.locator("input[type=text]").first().fill(o.usd);
  await linea.locator("button").nth(1).click();
  await f.locator("[role=option]", { hasText: "EXE" }).click();
  // «Más opciones» puede cerrarse al redibujarse el formulario: se insiste hasta que muestre la moneda.
  await expect(async () => {
    await f.getByText("Más opciones", { exact: false }).first().click();
    await expect(f.getByText(/^Tipo de cambio/)).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  const moneda = f.getByText("Moneda", { exact: true }).locator("xpath=following::button[1]");
  // El proveedor extranjero ya trae el dólar; si no, se elige.
  if (!/USD/.test(await moneda.innerText())) {
    await moneda.click();
    await f.getByRole("option", { name: /USD/ }).click();
  }
  await f.getByText(/^Tipo de cambio/).locator("xpath=following::input[1]").fill(o.tipoCambio);
  return f;
}

test("CX1: una factura de compra en dólares queda en pesos al tipo de cambio", async ({ page }) => {
  const f = await compraUsd(page, { usd: "1000", tipoCambio: "900" });
  folioPagado = folio;
  await f.getByRole("button", { name: "Guardar y contabilizar" }).click();
  await expect(f.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  const href = await f.getByRole("link", { name: "Ver asiento contable completo" }).first().getAttribute("href");
  await page.goto(href!);
  const g = pantalla(page);
  await expect(g.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 40_000 });
  await expect(celda(g, "5.2.2", "debe")).toHaveText("900.000");
  await expect(celda(g, "2.1.1", "haber")).toHaveText("900.000");
  // La línea del proveedor conserva su origen: 1.000 dólares a tipo de cambio 900.
  await expect(g.locator("tr", { hasText: "2.1.1" })).toContainText("USD · TC 900");
  await expect(g.locator("tr", { hasText: "2.1.1" })).toContainText("Haber 1.000");
});

test("CX2: pagar a otro tipo de cambio salda la factura y registra la pérdida por diferencia de cambio", async ({ page }) => {
  await verPanel(page, "/tesoreria/pagos-efectuados/nuevo", "comprasusd");
  const f = pantalla(page);
  await f.getByText("Selecciona un proveedor").first().click({ timeout: 40_000 });
  await f.getByText("Acme Inc").click();
  await f.locator("tr", { hasText: String(folioPagado) }).locator("input[type=checkbox]").check();
  await f.getByText("Selecciona", { exact: true }).first().click();
  await f.getByRole("option", { name: "Transferencia USD" }).click();
  // Se debían 900.000 en libros y hoy el dólar vale 950: pagar cuesta 950.000.
  await f.locator("#tipoCambio").fill("950");
  await expect(f.getByText(/Pérdida por diferencia de cambio: \$ 50\.000/)).toBeVisible({ timeout: 10_000 });
  await f.getByRole("button", { name: "Registrar y contabilizar" }).click();
  await expect(f.getByText("Contabilizado", { exact: true })).toBeVisible({ timeout: 30_000 });
  const asiento = (cuenta: string, columna: "debe" | "haber") => f.locator("table").last().locator("tr", { hasText: cuenta }).locator("td").nth(columna === "debe" ? -2 : -1);
  await expect(asiento("Acme Inc", "debe")).toContainText("900.000");
  await expect(asiento("1.1.8", "haber")).toContainText("950.000");
  await expect(asiento("5.2.5", "debe")).toContainText("50.000");
});

test("CX3: la factura pagada sale de lo pendiente del proveedor y otra impaga sigue apareciendo", async ({ page }) => {
  // Otra factura que queda abierta: distingue «la lista cargó sin la pagada» de «la lista está vacía».
  const g = await compraUsd(page, { usd: "500", tipoCambio: "900" });
  const folioAbierto = folio;
  await g.getByRole("button", { name: "Guardar y contabilizar" }).click();
  await expect(g.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 30_000 });

  await verPanel(page, "/tesoreria/pagos-efectuados/nuevo", "comprasusd");
  const f = pantalla(page);
  await f.getByText("Selecciona un proveedor").first().click({ timeout: 40_000 });
  await f.getByText("Acme Inc").click();
  await expect(f.locator("tr", { hasText: String(folioAbierto) })).toBeVisible({ timeout: 20_000 });
  await expect(f.locator("tr", { hasText: String(folioPagado) })).toHaveCount(0);
});
