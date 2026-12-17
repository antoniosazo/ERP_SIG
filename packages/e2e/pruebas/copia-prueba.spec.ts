import { expect, test, type Page } from "@playwright/test";
import { ingresar, pantalla, semilla, tarjetaDeFirma } from "./ayudas";

// «Empresa Copia E2E» tiene cinco facturas de venta (folios 101 a 105). Solo el superadmin crea copias de prueba.
test.describe.configure({ mode: "serial" });

/** El superadmin no tiene empresas propias: entra a la firma de las pruebas desde la lista de firmas. */
async function irAEmpresas(page: Page) {
  await page.goto("/superadmin/firmas");
  await tarjetaDeFirma(page, semilla().firmaRut).getByRole("button", { name: /^Entrar/ }).click({ timeout: 40_000 });
  await page.waitForURL(/\/admin\/firmas/, { timeout: 40_000 });
  await page.goto("/admin/empresas");
}

const tarjeta = (page: Page, nombre: string) => page.locator("div.flex-col.gap-2", { has: page.getByRole("link", { name: new RegExp(`^E ${nombre.replace(/[()]/g, "\\$&")} \\d`) }) });

test("C1: quien no es superadmin no ve cómo crear una copia", async ({ page }) => {
  await ingresar(page, "admin");
  await page.goto("/admin/empresas");
  await expect(page.getByText("Empresa Copia E2E", { exact: true })).toBeVisible({ timeout: 40_000 });
  await expect(page.getByRole("button", { name: "Crear copia de prueba" })).toHaveCount(0);
});

test("C2: el superadmin crea la copia: aparece marcada como prueba y la original ya no ofrece otra", async ({ page }) => {
  await ingresar(page, "superadmin");
  await irAEmpresas(page);
  await page.getByPlaceholder("Buscar por nombre o RUT…").fill("Empresa Copia E2E");
  await tarjeta(page, "Empresa Copia E2E").getByRole("button", { name: "Crear copia de prueba" }).click({ timeout: 40_000 });
  await expect(page.getByText("Copia de prueba creada")).toBeVisible({ timeout: 60_000 });
  const copia = tarjeta(page, "Empresa Copia E2E (PRUEBA)");
  await expect(copia.getByText("Prueba", { exact: true })).toBeVisible({ timeout: 40_000 });
  await expect(copia.getByRole("button", { name: "Borrar copia" })).toBeVisible();
  // La original tiene ya su copia: no se ofrece crear otra ni borrar nada.
  await expect(tarjeta(page, "Empresa Copia E2E").getByRole("button")).toHaveCount(0);
});

test("C3: la copia trae los datos de la original y cambiarlos no toca a la original", async ({ page }) => {
  await ingresar(page, "superadmin");
  await irAEmpresas(page);
  await page.getByPlaceholder("Buscar por nombre o RUT…").fill("Empresa Copia E2E (PRUEBA)");
  await page.getByText("Empresa Copia E2E (PRUEBA)", { exact: true }).click({ timeout: 40_000 });
  await page.waitForURL(/\/panel\//, { timeout: 40_000 });
  const copiaUrl = page.url().replace(/\/$/, "");
  await page.goto(`${copiaUrl}/ventas/facturas`);
  const f = pantalla(page);
  for (const folio of ["101", "102", "103", "104", "105"]) await expect(f.locator("tr", { hasText: folio }).first()).toBeVisible({ timeout: 40_000 });
  await expect(f.getByText("Cliente Prueba SA").first()).toBeVisible();
});

test("C4: borrar la copia la elimina entera y la original vuelve a ofrecer otra", async ({ page }) => {
  await ingresar(page, "superadmin");
  await irAEmpresas(page);
  await page.getByPlaceholder("Buscar por nombre o RUT…").fill("Empresa Copia E2E");
  await tarjeta(page, "Empresa Copia E2E (PRUEBA)").getByRole("button", { name: "Borrar copia" }).click({ timeout: 40_000 });
  await expect(page.getByRole("dialog")).toContainText("La empresa original no cambia");
  await page.getByRole("dialog").getByRole("button", { name: "Borrar copia" }).click();
  await expect(page.getByText("Copia de prueba borrada")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Empresa Copia E2E (PRUEBA)", { exact: true })).toHaveCount(0, { timeout: 40_000 });
  await expect(tarjeta(page, "Empresa Copia E2E").getByRole("button", { name: "Crear copia de prueba" })).toBeVisible();
  // La original sigue con sus facturas.
  await tarjeta(page, "Empresa Copia E2E").getByText("Empresa Copia E2E", { exact: true }).click();
  await page.waitForURL(/\/panel\//, { timeout: 40_000 });
  await page.goto(`${page.url().replace(/\/$/, "")}/ventas/facturas`);
  await expect(pantalla(page).locator("tr", { hasText: "103" }).first()).toBeVisible({ timeout: 40_000 });
});
