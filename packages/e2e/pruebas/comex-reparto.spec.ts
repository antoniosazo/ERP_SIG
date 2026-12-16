import { expect, test } from "@playwright/test";
import { ingresar, pantalla, verPanel } from "./ayudas";

// Empresa propia con la carpeta IMP-2026-001: 10 Bombas a 100 y 15 Válvulas a 200 recibidas.
// Las pruebas van en orden: la DIN, un reparto por cantidad, su anulación y un reparto por valor.
test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ page }) => {
  await ingresar(page, "contador");
});

async function abrirCarpeta(page: Parameters<typeof verPanel>[0]) {
  await verPanel(page, "/compras/importaciones", "comex");
  const f = pantalla(page);
  await f.getByRole("link", { name: "IMP-2026-001" }).click({ timeout: 40_000 });
  await expect(f.getByText("Mercadería recibida").first()).toBeVisible({ timeout: 40_000 });
  return f;
}

async function costoPromedio(page: Parameters<typeof verPanel>[0], producto: string) {
  await verPanel(page, "/inventario/stock", "comex");
  const s = pantalla(page);
  await s.getByText(/^Grupo \(\d+\)/).click({ timeout: 40_000 });
  return s.locator("tr", { hasText: producto }).locator("td").nth(-2);
}

/** Abre «Repartir costos» y deja el criterio elegido. */
async function abrirReparto(f: Awaited<ReturnType<typeof abrirCarpeta>>, criterio?: string) {
  await expect(async () => {
    await f.getByRole("button", { name: "Repartir costos" }).click();
    await expect(f.getByRole("dialog")).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  const r = f.getByRole("dialog");
  if (criterio) {
    await r.getByRole("combobox", { name: "Repartir según" }).click();
    await f.getByRole("option", { name: criterio, exact: true }).click();
  }
  return r;
}

test("JR1: la DIN deja 1.400 de costos por repartir", async ({ page }) => {
  const f = await abrirCarpeta(page);
  await f.getByRole("button", { name: /Declaración|DIN/ }).first().click();
  const d = f.getByRole("dialog");
  await d.getByPlaceholder("Selecciona un proveedor").click();
  await f.locator("li", { hasText: "Agente de Aduana" }).click();
  await d.locator("#din-folio").fill("3010-1");
  await d.locator("#din-derecho").fill("600");
  await d.locator("#din-otros").fill("800");
  await d.getByRole("button", { name: "Contabilizar DIN" }).click();
  await expect(f.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  const g = await abrirCarpeta(page);
  await expect(g.getByText(/Repartido 0 · falta 1\.400/)).toBeVisible({ timeout: 30_000 });
});

test("JR2: sin costos marcados no se puede calcular", async ({ page }) => {
  const f = await abrirCarpeta(page);
  const r = await abrirReparto(f);
  await expect(r.getByRole("button", { name: "Calcular" })).toBeEnabled();
  for (const caja of await r.getByRole("checkbox").all()) await caja.uncheck();
  await expect(r.getByText("Total a repartir: 0")).toBeVisible();
  await expect(r.getByRole("button", { name: "Calcular" })).toBeDisabled();
});

test("JR3: repartir por cantidad asigna 560 a las Bombas y 840 a las Válvulas", async ({ page }) => {
  const f = await abrirCarpeta(page);
  const r = await abrirReparto(f, "Cantidad");
  await r.getByRole("button", { name: "Calcular" }).click();
  await expect(r.getByText("Total a repartir: 1.400")).toBeVisible();
  // 10 de 25 unidades y 15 de 25 unidades del costo de 1.400.
  const previa = (producto: string) => r.locator("tr", { hasText: producto });
  await expect(previa("Bomba").locator("td").nth(4)).toHaveText("560", { timeout: 20_000 });
  await expect(previa("Válvula").locator("td").nth(4)).toHaveText("840");
  await r.getByRole("button", { name: "Contabilizar reparto" }).click();
  await expect(r).toHaveCount(0, { timeout: 30_000 });
  await expect(f.getByText(/Repartido 1\.400 · falta 0/)).toBeVisible({ timeout: 30_000 });
  const g = await abrirCarpeta(page);
  await expect(g.getByText("Precios de entrega")).toBeVisible();
  await expect(g.locator("tr", { hasText: "Cantidad" }).filter({ hasText: "contabilizado" })).toBeVisible({ timeout: 20_000 });
  // Costo promedio: (1.000 + 560) / 10 = 156 y (3.000 + 840) / 15 = 256.
  await expect((await costoPromedio(page, "Bomba"))).toHaveText("156");
  await expect(await costoPromedio(page, "Válvula")).toHaveText("256");
});

test("JR4: anular el reparto devuelve el costo original y los costos quedan por repartir", async ({ page }) => {
  // Anular documentos lo puede hacer el administrador de la firma, no el contador.
  await page.context().clearCookies();
  await ingresar(page, "admin");
  const f = await abrirCarpeta(page);
  await expect(async () => {
    await f.getByRole("button", { name: "Anular", exact: true }).click();
    await expect(f.getByRole("dialog")).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await f.getByRole("dialog").getByRole("button", { name: "Anular reparto" }).click();
  await expect(f.getByText("Reparto anulado")).toBeVisible({ timeout: 30_000 });
  await expect(f.getByText(/Repartido 0 · falta 1\.400/)).toBeVisible({ timeout: 30_000 });
  const g = await abrirCarpeta(page);
  await expect(g.locator("tr", { hasText: "Cantidad" }).filter({ hasText: "anulado" })).toBeVisible({ timeout: 20_000 });
  // Las Bombas valen otra vez 100 y las Válvulas 200.
  await expect(await costoPromedio(page, "Bomba")).toHaveText("100");
  await expect(await costoPromedio(page, "Válvula")).toHaveText("200");
});

test("JR5: tras anular se puede repartir otra vez, ahora por valor", async ({ page }) => {
  const f = await abrirCarpeta(page);
  const r = await abrirReparto(f, "Valor de la mercadería");
  await r.getByRole("button", { name: "Calcular" }).click();
  await expect(r.locator("tr", { hasText: "Bomba" }).locator("td").nth(4)).toHaveText("350", { timeout: 20_000 });
  await expect(r.locator("tr", { hasText: "Válvula" }).locator("td").nth(4)).toHaveText("1.050");
  await r.getByRole("button", { name: "Contabilizar reparto" }).click();
  await expect(r).toHaveCount(0, { timeout: 30_000 });
  await expect(f.getByText(/Repartido 1\.400 · falta 0/)).toBeVisible({ timeout: 30_000 });
  // (1.000 + 350) / 10 = 135 y (3.000 + 1.050) / 15 = 270.
  await expect(await costoPromedio(page, "Bomba")).toHaveText("135");
  await expect(await costoPromedio(page, "Válvula")).toHaveText("270");
});
