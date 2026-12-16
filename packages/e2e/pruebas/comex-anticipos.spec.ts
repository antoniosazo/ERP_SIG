import { expect, test } from "@playwright/test";
import { ingresar, pantalla, verPanel } from "./ayudas";

type Marco = ReturnType<typeof pantalla>;

// Empresa propia con una orden de compra abierta de 100.000 y la cuenta de anticipos a proveedores.
// Las pruebas van en orden: cada una parte de lo que dejó la anterior.
test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ page }) => {
  await ingresar(page, "contador");
});

async function abrirOrden(page: Parameters<typeof verPanel>[0]) {
  await verPanel(page, "/compras/pedidos", "anticipos");
  const f = pantalla(page);
  await f.getByRole("link", { name: "OC-00001", exact: true }).click({ timeout: 40_000 });
  await expect(f.getByText("Abierto", { exact: true }).first()).toBeVisible({ timeout: 40_000 });
  return f;
}

async function pedirAnticipo(f: Marco, monto: string, folio: string) {
  await expect(async () => {
    await f.getByRole("button", { name: "Pedir anticipo" }).click();
    await expect(f.getByRole("dialog")).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  const d = f.getByRole("dialog");
  await d.locator("#ant-monto").fill(monto);
  await d.locator("#ant-folio").fill(folio);
  await d.getByRole("button", { name: "Contabilizar anticipo" }).click();
  return d;
}

const celda = (g: Marco, cuenta: string, columna: "debe" | "haber") => g.locator("tr", { hasText: cuenta }).locator("td").nth(columna === "debe" ? -2 : -1);

test("AN1: un anticipo del 30 % deja un activo contra el proveedor, sin IVA", async ({ page }) => {
  const f = await abrirOrden(page);
  await pedirAnticipo(f, "30000", "PF-1");
  await expect(f.getByText("Anticipo contabilizado")).toBeVisible({ timeout: 30_000 });
  await expect(f.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 40_000 });
  const href = await f.getByRole("link", { name: "Ver asiento contable completo" }).first().getAttribute("href");
  await page.goto(href!);
  const g = pantalla(page);
  await expect(g.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 40_000 });
  await expect(celda(g, "1.1.7 Anticipos a proveedores", "debe")).toHaveText("30.000");
  await expect(celda(g, "2.1.1 Proveedores Nacionales", "haber")).toHaveText("30.000");
  await expect(celda(g, "Total", "debe")).toHaveText("30.000");
});

test("AN2: los anticipos de una orden no pueden superar su total", async ({ page }) => {
  const f = await abrirOrden(page);
  // Quedan 70.000 de la orden: pedir 80.000 se rechaza.
  const d = await pedirAnticipo(f, "80000", "PF-2");
  await expect(d.getByText(/El anticipo supera lo que queda de la orden/)).toBeVisible({ timeout: 20_000 });
  await d.getByRole("button", { name: "Cancelar" }).click();
  // Y pedir exactamente lo que queda sí se acepta.
  await pedirAnticipo(f, "70000", "PF-3");
  await expect(f.getByText("Anticipo contabilizado")).toBeVisible({ timeout: 30_000 });
});

test("AN3: con la orden anticipada por completo ya no se ofrece pedir más", async ({ page }) => {
  const f = await abrirOrden(page);
  await expect(f.getByRole("button", { name: "Pedir anticipo" })).toBeDisabled();
});
