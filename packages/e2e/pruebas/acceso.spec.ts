import { expect, test } from "@playwright/test";
import { ingresar, semilla, verPanel } from "./ayudas";

// A1–A2 del plan de pruebas: acceso.
test("A1: con una clave equivocada no entra y avisa", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(semilla().admin);
  await page.getByLabel("Contraseña", { exact: true }).fill("incorrecta-123");
  await page.getByRole("button", { name: /iniciar sesión|ingresar|entrar/i }).click();
  await expect(page.locator("#login-errores")).toContainText(/credenciales|contraseña|incorrect|inválid/i);
  await expect(page).toHaveURL(/\/login/);
});

test("A1: el contador entra directo a su empresa", async ({ page }) => {
  await ingresar(page, "contador");
  await page.waitForURL(/\/(entrar|panel)\//, { timeout: 45_000 });
  await expect(page).toHaveURL(new RegExp(`/(entrar|panel)/${semilla().empresaId}`));
  await verPanel(page);
  await expect(page.getByText("Empresa E2E").first()).toBeVisible();
});

test("A2: sin sesión, el panel manda a iniciar sesión", async ({ page }) => {
  await page.goto(`/panel/${semilla().empresaId}`);
  await expect(page).toHaveURL(/\/login/);
});
