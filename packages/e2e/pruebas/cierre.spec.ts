import { expect, test } from "@playwright/test";
import { ingresar, pantalla, verPanel } from "./ayudas";

// El cierre es solo del Administrador. Estas pruebas van en orden: cierran, revisan y reabren 2025.
test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ page }) => {
  await ingresar(page, "admin");
});

test("M2 y M6: un año con meses sin bloquear no se cierra y el aviso los lista", async ({ page }) => {
  await verPanel(page, "/configuracion/cierre-ejercicio?anio=2025");
  const f = pantalla(page);
  await expect(f.getByText("No se puede cerrar todavía")).toBeVisible({ timeout: 40_000 });
  // En la empresa principal marzo está bloqueado; los demás meses no.
  await expect(f.getByText(/Hay meses sin bloquear en 2025: 01, 02, 04/)).toBeVisible();
  await expect(f.getByRole("button", { name: /Cerrar ejercicio 2025/ })).toHaveCount(0);
});

test("M6: un año no se cierra sin cerrar antes el anterior", async ({ page }) => {
  await verPanel(page, "/configuracion/cierre-ejercicio?anio=2026");
  await expect(pantalla(page).getByText(/Cierra primero el ejercicio 2025/)).toBeVisible({ timeout: 40_000 });
});

test("M3, M4, M5 y M7: cerrar 2025, revisar informes, año siguiente, reabrir y volver a cerrar", async ({ page }) => {
  const cerrar = async () => {
    const f = pantalla(page);
    await f.getByRole("button", { name: "Cerrar ejercicio 2025" }).click();
    await f.locator("#cuentaResultado").click();
    await f.getByRole("option", { name: /3\.3/ }).click();
    await f.getByRole("dialog").getByRole("button", { name: "Cerrar ejercicio 2025" }).click();
  };

  // M3: con 2025 terminado, los 12 meses bloqueados y 600.000 de utilidad.
  await verPanel(page, "/configuracion/cierre-ejercicio?anio=2025", "cierre");
  const f = pantalla(page);
  await expect(f.getByText("Utilidad del ejercicio")).toBeVisible({ timeout: 40_000 });
  await expect(f.getByText("No se puede cerrar todavía")).toHaveCount(0);
  await cerrar();
  await expect(f.getByText("Cerrado", { exact: true }).first()).toBeVisible({ timeout: 30_000 });

  // M4: el estado de resultados de 2025 sigue mostrando el resultado y el balance cuadra.
  await verPanel(page, "/informes/estado-resultados?hasta=2025-12-31", "cierre");
  await expect(pantalla(page).getByText("Utilidad del período").first()).toBeVisible({ timeout: 40_000 });
  await expect(pantalla(page).getByText("600.000").first()).toBeVisible();
  await verPanel(page, "/informes/balance?hasta=2025-12-31&vista=8columnas", "cierre");
  await expect(pantalla(page).getByText("Cuadra ✔")).toBeVisible({ timeout: 40_000 });

  // M5: el balance de 2026 parte con lo de 2025 y cuadra.
  await verPanel(page, "/informes/balance?hasta=2026-12-15&vista=8columnas", "cierre");
  await expect(pantalla(page).getByText("Cuadra ✔")).toBeVisible({ timeout: 40_000 });

  await verPanel(page, "/contabilidad/asientos?desde=2025-12-01&hasta=2025-12-31", "cierre");
  await pantalla(page).getByText("Libro diario").waitFor({ timeout: 40_000 });
  await expect(pantalla(page).getByText("Cierre del ejercicio 2025", { exact: true })).toHaveCount(1);
  await expect(pantalla(page).getByText("1.000.000").first()).toBeVisible();
  // M7: reabrir con un motivo y volver a cerrar.
  await verPanel(page, "/configuracion/cierre-ejercicio?anio=2025", "cierre");
  page.once("dialog", (d) => void d.accept("Corrección de prueba"));
  await pantalla(page).getByRole("button", { name: /Reabrir/ }).click();
  await expect(pantalla(page).getByText("No cerrado")).toBeVisible({ timeout: 30_000 });
  await verPanel(page, "/contabilidad/asientos?desde=2025-12-01&hasta=2026-12-31", "cierre");
  await pantalla(page).getByText("Libro diario").waitFor({ timeout: 40_000 });
  await expect(pantalla(page).getByText("Reversa: Cierre del ejercicio 2025", { exact: true })).toHaveCount(1);
  await verPanel(page, "/configuracion/cierre-ejercicio?anio=2025", "cierre");
  await cerrar();
  await expect(pantalla(page).getByText("Cerrado", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  // El segundo cierre generó su propio asiento: ahora hay dos, además de la reversa del primero.
  await verPanel(page, "/contabilidad/asientos?desde=2025-12-01&hasta=2026-12-31", "cierre");
  await pantalla(page).getByText("Libro diario").waitFor({ timeout: 40_000 });
  await expect(pantalla(page).getByText("Cierre del ejercicio 2025", { exact: true })).toHaveCount(2);
});
