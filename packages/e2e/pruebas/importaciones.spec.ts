import { expect, test } from "@playwright/test";
import { ingresar, pantalla, verPanel } from "./ayudas";

// Las pruebas van en orden: la DIN se registra, se reparten sus costos y se revisa el costo unitario.
test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ page }) => {
  await ingresar(page, "contador");
});

async function abrirCarpeta(page: Parameters<typeof verPanel>[0]) {
  await verPanel(page, "/compras/importaciones", "importaciones");
  const f = pantalla(page);
  await f.getByRole("link", { name: "IMP-2026-001" }).click({ timeout: 40_000 });
  await expect(f.getByText("Mercadería recibida").first()).toBeVisible({ timeout: 40_000 });
  return f;
}

test("J1: una DIN suma costos a la carpeta y se reparten entre los productos", async ({ page }) => {
  let f = await abrirCarpeta(page);
  await f.getByRole("button", { name: /Declaración|DIN/ }).first().click();
  const d = f.getByRole("dialog");
  await d.getByPlaceholder("Selecciona un proveedor").click();
  await f.locator("li", { hasText: "Agente de Aduana" }).click();
  await d.locator("#din-folio").fill("3010-1");
  await d.locator("#din-derecho").fill("600");
  await d.locator("#din-otros").fill("800");
  await d.getByRole("button", { name: "Contabilizar DIN" }).click();
  await expect(f.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 30_000 });

  f = await abrirCarpeta(page);
  // Los costos de la carpeta son los de la DIN: 600 de derecho más 800 de otros cargos.
  await expect(f.getByText(/falta 1\.400/)).toBeVisible({ timeout: 30_000 });
  await f.getByRole("button", { name: "Repartir costos" }).click();
  const r = f.getByRole("dialog");
  await r.getByRole("button", { name: "Calcular" }).click();
  await expect(r.getByText("Total a repartir: 1.400")).toBeVisible();
  // Según el valor de la mercadería: Bomba 1.000 de 4.000 y Válvula 3.000 de 4.000 del costo de 1.400.
  const previa = (producto: string) => r.locator("tr", { hasText: producto });
  await expect(previa("Bomba").locator("td").nth(4)).toHaveText("350", { timeout: 20_000 });
  await expect(previa("Válvula").locator("td").nth(4)).toHaveText("1.050");
  await r.getByRole("button", { name: "Contabilizar reparto" }).click();
  await expect(r).toHaveCount(0, { timeout: 30_000 });
  // El total repartido coincide con los costos: ya no falta nada.
  await expect(f.getByText(/Repartido 1\.400 · falta 0/)).toBeVisible({ timeout: 30_000 });
});

test("J2: el costo unitario final es el valor más lo asignado, dividido por la cantidad", async ({ page }) => {
  const f = await abrirCarpeta(page);
  await expect(f.getByText("Costo puesto en bodega por producto")).toBeVisible({ timeout: 40_000 });
  const fila = (producto: string) => f.locator("tr", { hasText: producto }).filter({ hasText: "EM-" });
  // Bomba: (1.000 + 350) / 10 = 135. Válvula: (3.000 + 1.050) / 15 = 270.
  const bomba = fila("Bomba").last().locator("td");
  await expect(bomba.nth(-1)).toHaveText("135");
  await expect(bomba.nth(-2)).toHaveText("350");
  const valvula = fila("Válvula").last().locator("td");
  await expect(valvula.nth(-1)).toHaveText("270");
  await expect(valvula.nth(-2)).toHaveText("1.050");
  // Y el inventario quedó con ese costo promedio.
  await verPanel(page, "/inventario/stock", "importaciones");
  const s = pantalla(page);
  await s.getByText(/^Grupo \(\d+\)/).click({ timeout: 40_000 });
  await expect(s.locator("tr", { hasText: "Bomba" }).locator("td").nth(-2)).toHaveText("135", { timeout: 20_000 });
  await expect(s.locator("tr", { hasText: "Válvula" }).locator("td").nth(-2)).toHaveText("270");
});
