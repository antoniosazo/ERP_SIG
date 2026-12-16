import { expect, test } from "@playwright/test";
import { ingresar, pantalla, verPanel } from "./ayudas";

type Marco = ReturnType<typeof pantalla>;
let folio = 300_000 + Math.floor(Math.random() * 500_000);

// Empresa propia con 10 Bombas a 1.000 en el almacén principal. Las pruebas van en orden.
test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ page }) => {
  await ingresar(page, "contador");
});

/** Abre «Nueva factura» de venta y llena una línea con la Bomba. */
async function ventaDeBombas(page: Parameters<typeof verPanel>[0], o: { cantidad: string; precio: string }) {
  await verPanel(page, "/ventas/facturas", "ventasinv");
  const f = pantalla(page);
  await f.getByText("Nueva factura").first().click({ timeout: 40_000 });
  await f.getByText("Selecciona un cliente").first().click();
  await f.locator("input:focus").fill("Prueba");
  await page.keyboard.press("Enter");
  await f.getByText("Folio SII *").locator("xpath=following::input[1]").fill(String(++folio));
  await f.getByText("Selecciona un producto").first().click();
  await f.locator("input:focus").fill("Bomba");
  await page.keyboard.press("Enter");
  const linea = f.locator("tbody tr").first();
  await linea.locator("input[type=number]").first().fill(o.cantidad);
  await linea.locator("input[type=text]").first().fill(o.precio);
  // Impuesto: exento.
  await linea.getByRole("combobox").nth(1).click();
  await f.locator("[role=option]", { hasText: "EXE" }).click();
  return f;
}

async function stockDeBomba(page: Parameters<typeof verPanel>[0]) {
  await verPanel(page, "/inventario/stock", "ventasinv");
  const f = pantalla(page);
  await f.getByText(/^Grupo \(\d+\)/).click({ timeout: 40_000 });
  const fila = f.locator("tr", { hasText: "Bomba" });
  return { cantidad: fila.locator("td").nth(-3), costo: fila.locator("td").nth(-2), valor: fila.locator("td").nth(-1) };
}

const celda = (g: Marco, cuenta: string, columna: "debe" | "haber") => g.locator("tr", { hasText: cuenta }).locator("td").nth(columna === "debe" ? -2 : -1);

test("IV1: vender 4 Bombas descuenta el stock a costo promedio y contabiliza el costo de venta", async ({ page }) => {
  const f = await ventaDeBombas(page, { cantidad: "4", precio: "2000" });
  await f.getByRole("button", { name: "Guardar y contabilizar" }).click();
  await expect(f.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  const href = await f.getByRole("link", { name: "Ver asiento contable completo" }).first().getAttribute("href");
  await page.goto(href!);
  const g = pantalla(page);
  await expect(g.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 40_000 });
  // La venta: 4 × 2.000 = 8.000. El costo: 4 × 1.000 = 4.000, que sale de Existencias.
  await expect(celda(g, "1.1.2 Clientes Nacionales", "debe")).toHaveText("8.000");
  await expect(celda(g, "4.1.1 Ventas", "haber")).toHaveText("8.000");
  await expect(celda(g, "5.1 Costo de Ventas", "debe")).toHaveText("4.000");
  await expect(celda(g, "1.1.5 Existencias", "haber")).toHaveText("4.000");
  await expect(celda(g, "Total", "debe")).toHaveText("12.000");
  await expect(celda(g, "Total", "haber")).toHaveText("12.000");

  const s = await stockDeBomba(page);
  await expect(s.cantidad).toHaveText("6");
  await expect(s.costo).toHaveText("1.000");
  await expect(s.valor).toHaveText("6.000");
});

test("IV2: vender más de lo que hay se rechaza y no mueve el stock", async ({ page }) => {
  const f = await ventaDeBombas(page, { cantidad: "7", precio: "2000" });
  await f.getByRole("button", { name: "Guardar y contabilizar" }).click();
  await expect(f.getByText(/No hay stock suficiente de .* \(disponible 6, se necesitan 7\)/).first()).toBeVisible({ timeout: 20_000 });
  await expect(f.getByText("Contabilizado", { exact: true })).toHaveCount(0);
  const s = await stockDeBomba(page);
  await expect(s.cantidad).toHaveText("6");
  await expect(s.valor).toHaveText("6.000");
});

test("IV3: la nota de crédito por la venta devuelve las Bombas al stock y revierte el costo de venta", async ({ page }) => {
  await verPanel(page, "/ventas/facturas", "ventasinv");
  let f = pantalla(page);
  await f.getByRole("link", { name: "V-000001", exact: true }).click({ timeout: 40_000 });
  await expect(f.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 40_000 });
  await f.getByRole("button", { name: "Emitir nota de crédito" }).click();
  await expect(f.getByRole("dialog")).toBeVisible();
  await f.getByRole("dialog").getByRole("button").filter({ hasNotText: /Cancelar|Cerrar/ }).last().click();
  await expect(f.getByText("Borrador", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  await f.getByText("Folio SII *").locator("xpath=following::input[1]").fill(String(++folio));
  await f.getByRole("button", { name: "Guardar y contabilizar" }).click();
  await expect(f.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  const href = await f.getByRole("link", { name: "Ver asiento contable completo" }).first().getAttribute("href");
  await page.goto(href!);
  const g = pantalla(page);
  await expect(g.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 40_000 });
  // Revierte la venta y el costo: las Bombas vuelven a Existencias al costo promedio de ese momento.
  await expect(celda(g, "4.1.1 Ventas", "debe")).toHaveText("8.000");
  await expect(celda(g, "1.1.2 Clientes Nacionales", "haber")).toHaveText("8.000");
  await expect(celda(g, "1.1.5 Existencias", "debe")).toHaveText("4.000");
  await expect(celda(g, "5.1 Costo de Ventas", "haber")).toHaveText("4.000");

  const s = await stockDeBomba(page);
  await expect(s.cantidad).toHaveText("10");
  await expect(s.costo).toHaveText("1.000");
  await expect(s.valor).toHaveText("10.000");
});
