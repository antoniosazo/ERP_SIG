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

test("A1: quien tiene una sola empresa entra directo a ella", async ({ page }) => {
  await ingresar(page, "asistente");
  await page.waitForURL(/\/(entrar|panel)\//, { timeout: 45_000 });
  await expect(page).toHaveURL(new RegExp(`/(entrar|panel)/${semilla().empresaId}`));
  await verPanel(page);
  await expect(page.getByText("Empresa E2E").first()).toBeVisible();
});

test("A2: sin sesión, el panel manda a iniciar sesión", async ({ page }) => {
  await page.goto(`/panel/${semilla().empresaId}`);
  await expect(page).toHaveURL(/\/login/);
});

// A2: un usuario con perfil de asistente no puede crear asientos: la pantalla ni existe para él.
test("A2: el asistente no puede crear asientos", async ({ page }) => {
  await ingresar(page, "asistente");
  await verPanel(page, "/contabilidad/asientos/nuevo");
  await expect(page.getByRole("heading", { name: "404" })).toBeVisible({ timeout: 40_000 });
  await expect(page.getByRole("button", { name: "Contabilizar" })).toHaveCount(0);
});
