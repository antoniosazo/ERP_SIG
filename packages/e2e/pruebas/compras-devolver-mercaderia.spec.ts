import { expect, test, type Page } from "@playwright/test";
import { ingresar, pantalla, verPanel } from "./ayudas";

type Marco = ReturnType<typeof pantalla>;
let folio = 600_000 + Math.floor(Math.random() * 90_000);

// Empresa con 10 Bombas a 1.000 recibidas y facturadas (folio 100), y 10.000 más en Existencias por
// dos entradas de Válvulas. Las pruebas van en orden.
test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ page }) => {
  await ingresar(page, "contador");
});

const celda = (g: Marco, cuenta: string, columna: "debe" | "haber") => g.locator("tr", { hasText: cuenta }).locator("td").nth(columna === "debe" ? -2 : -1);

/** Nota de crédito sobre la factura 100 con una línea de Bombas. */
async function devolver(page: Page, cantidad: string, precio: string) {
  await verPanel(page, "/compras/notas-credito", "retorno");
  const f = pantalla(page);
  await f.getByRole("link", { name: /Nuev/ }).or(f.getByRole("button", { name: /Nuev/ })).first().click({ timeout: 40_000 });
  await f.getByText("Selecciona un proveedor").first().click();
  await f.locator("input:focus").fill("Prueba");
  await page.keyboard.press("Enter");
  await f.getByText("Folio SII *").locator("xpath=following::input[1]").fill(String(++folio));
  await f.getByText("Selecciona la factura").click();
  await f.locator("input:focus").fill("100");
  await page.keyboard.press("Enter");
  await f.getByText("Selecciona un producto").first().click();
  await f.locator("input:focus").fill("Bomba");
  await page.keyboard.press("Enter");
  const linea = f.locator("tbody tr").first();
  await expect(linea.getByRole("combobox", { name: "Almacén" })).toContainText("El de la factura");
  await linea.locator("input[type=number]").first().fill(cantidad);
  await linea.locator("input[type=text]").first().fill(precio);
  await f.getByRole("button", { name: "Guardar y contabilizar" }).click();
  return f;
}

async function asiento(page: Page, f: Marco) {
  await expect(f.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  const href = await f.getByRole("link", { name: "Ver asiento contable completo" }).first().getAttribute("href");
  await page.goto(href!);
  const g = pantalla(page);
  await expect(g.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 40_000 });
  return g;
}

async function stockDeBomba(page: Page) {
  await verPanel(page, "/inventario/stock", "retorno");
  const f = pantalla(page);
  await f.getByText(/^Grupo \(\d+\)/).click({ timeout: 40_000 });
  const fila = f.locator("tr", { hasText: "Bomba" });
  return { cantidad: fila.locator("td").nth(-3), costo: fila.locator("td").nth(-2), valor: fila.locator("td").nth(-1) };
}

/** El mayor de Existencias debe decir lo mismo que el kardex. */
async function existenciasEnElMayor(page: Page, saldo: string) {
  await verPanel(page, "/configuracion/plan-cuentas", "retorno");
  const p = pantalla(page);
  await p.getByRole("button", { name: "Expandir todo" }).click({ timeout: 40_000 });
  const href = await p.getByTitle("Ver detalle de movimientos de 1.1.5").getAttribute("href");
  await verPanel(page, href!.replace(/^\/panel\/[^/]+/, "").replace(/\?.*$/, ""), "retorno");
  await expect(pantalla(page).getByText("Saldo final", { exact: true }).locator("xpath=following-sibling::*[1]")).toHaveText(saldo, { timeout: 40_000 });
}

test("DM1: devolver 3 Bombas las saca del stock y el mayor sigue igual al kardex", async ({ page }) => {
  const g = await asiento(page, await devolver(page, "3", "1000"));
  await expect(celda(g, "2.1.1", "debe")).toHaveText("3.000");
  await expect(celda(g, "1.1.5", "haber")).toHaveText("3.000");
  await expect(celda(g, "Total", "debe")).toHaveText("3.000");
  const bomba = await stockDeBomba(page);
  await expect(bomba.cantidad).toHaveText("7");
  await expect(bomba.costo).toHaveText("1.000");
  await expect(bomba.valor).toHaveText("7.000");
  await existenciasEnElMayor(page, "17.000");
});

test("DM2: no se puede devolver más de lo que queda de la factura", async ({ page }) => {
  const f = await devolver(page, "8", "100");
  await expect(f.getByText(/de esa factura quedan 7 unidades por devolver, no 8/).first()).toBeVisible({ timeout: 20_000 });
  await expect(f.getByText("Contabilizado", { exact: true })).toHaveCount(0);
  await expect((await stockDeBomba(page)).cantidad).toHaveText("7");
});

test("DM3: si el proveedor abona menos que el costo, la diferencia queda en la cuenta de diferencia de precio", async ({ page }) => {
  const g = await asiento(page, await devolver(page, "2", "900"));
  await expect(celda(g, "2.1.1", "debe")).toHaveText("1.800");
  await expect(celda(g, "1.1.5", "haber")).toHaveText("2.000");
  await expect(celda(g, "5.2.2", "debe")).toHaveText("200");
  const bomba = await stockDeBomba(page);
  await expect(bomba.cantidad).toHaveText("5");
  await expect(bomba.valor).toHaveText("5.000");
  await existenciasEnElMayor(page, "15.000");
});

test("DM4: anular la nota de crédito devuelve las Bombas al stock", async ({ page }) => {
  await page.context().clearCookies();
  await ingresar(page, "admin");
  await verPanel(page, "/compras/notas-credito", "retorno");
  const f = pantalla(page);
  await f.getByRole("link", { name: "NCC-00001", exact: true }).click({ timeout: 40_000 });
  await expect(async () => {
    await f.getByRole("button", { name: "Anular", exact: true }).click();
    await expect(f.getByRole("dialog")).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await f.getByRole("dialog").getByLabel("Motivo").fill("Prueba de anulación");
  await f.getByRole("dialog").getByRole("button", { name: "Anular y reversar" }).click();
  await expect(f.getByText("Anulado", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  const bomba = await stockDeBomba(page);
  await expect(bomba.cantidad).toHaveText("8");
  await expect(bomba.valor).toHaveText("8.000");
  await existenciasEnElMayor(page, "18.000");
});
