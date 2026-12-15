import { expect, test } from "@playwright/test";
import { ingresar, pantalla, verPanel } from "./ayudas";

// Plan de cuentas: lo edita el administrador.
test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ page }) => {
  await ingresar(page, "admin");
});

async function abrirPlan(page: Parameters<typeof verPanel>[0], empresa: "principal" | "cierre") {
  await verPanel(page, "/configuracion/plan-cuentas", empresa);
  const f = pantalla(page);
  await f.getByRole("button", { name: "Expandir todo" }).click({ timeout: 40_000 });
  return f;
}

test("B1: una cuenta nueva hereda la clase de su raíz y se puede usar en asientos", async ({ page }) => {
  let f = await abrirPlan(page, "principal");
  await f.getByRole("button", { name: "Crear subcuenta de 1.1 Activo Corriente" }).click();
  await expect(f.getByRole("dialog").getByText("Nueva cuenta")).toBeVisible();
  await f.locator("#nombreCuenta").fill("Banco Nuevo E2E");
  await expect(f.locator("#codigoCuenta")).toHaveValue("1.1.4");
  await f.getByRole("button", { name: "Crear cuenta" }).click();
  await expect(f.getByRole("dialog")).toHaveCount(0, { timeout: 20_000 });
  const fila = f.locator("tr", { hasText: "Banco Nuevo E2E" });
  await expect(fila).toContainText("1.1.4", { timeout: 20_000 });
  // La clase es la de la raíz (Activo): al editarla, el campo viene bloqueado con ese valor.
  await f.getByRole("button", { name: "Editar 1.1.4 Banco Nuevo E2E" }).click();
  await expect(f.getByRole("dialog").locator("#clase")).toContainText("Activo");
  await expect(f.getByRole("dialog").locator("#clase")).toBeDisabled();
  await f.getByRole("button", { name: "Cancelar" }).click();

  // Se ofrece al imputar un asiento.
  await verPanel(page, "/contabilidad/asientos/nuevo");
  f = pantalla(page);
  await f.getByText("Totales").waitFor({ timeout: 40_000 });
  await f.getByRole("button", { name: "Cuenta línea 1" }).click();
  await f.getByRole("textbox", { name: "Cuenta línea 1" }).fill("Banco Nuevo E2E");
  await expect(f.locator("li", { hasText: "1.1.4" })).toHaveCount(1);
});

test("B3: una cuenta con movimientos bloquea su código, su padre y su clase", async ({ page }) => {
  // En la empresa «Cierre» la rama 1.1 (Caja y Bancos) tiene movimientos de 2025.
  const f = await abrirPlan(page, "cierre");
  await f.getByRole("button", { name: "Editar 1.1 Activo Corriente" }).click();
  const dialogo = f.getByRole("dialog");
  await expect(dialogo.getByText(/tienen movimientos: código, cuenta padre y clase están bloqueados/)).toBeVisible();
  await expect(dialogo.locator("#codigoCuenta")).toHaveAttribute("readonly", "");
  await expect(dialogo.locator("#cuentaPadreId")).toBeDisabled();
  await expect(dialogo.locator("#clase")).toBeDisabled();
  // El nombre sí se puede cambiar.
  await expect(dialogo.locator("#nombreCuenta")).not.toHaveAttribute("readonly", "");
});
