import { expect, test } from "@playwright/test";
import { ingresar, pantalla, verPanel } from "./ayudas";

test.beforeEach(async ({ page }) => {
  await ingresar(page, "contador");
});

// M1: un ejercicio que aún no termina no se puede cerrar. El año del mensaje es el vigente.
test("M1: el cierre de ejercicio avisa que el año en curso aún no termina", async ({ page }) => {
  await verPanel(page, "/configuracion/cierre-ejercicio");
  const f = pantalla(page);
  await expect(f.getByText("No se puede cerrar todavía")).toBeVisible({ timeout: 40_000 });
  const anio = Number(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric" }).format(new Date()));
  await expect(f.getByText(new RegExp(`El ejercicio ${anio} aún no termina`))).toBeVisible();
});

test("L1: el balance abre y cuadra", async ({ page }) => {
  await verPanel(page, "/informes/balance");
  const f = pantalla(page);
  await expect(f.getByText("Balance de 8 columnas")).toBeVisible({ timeout: 40_000 });
  await expect(f.getByText("Comprobación")).toBeVisible();
  await expect(f.getByText("Cuadra ✔")).toBeVisible();
});

test("L2: el estado de resultados abre", async ({ page }) => {
  await verPanel(page, "/informes/estado-resultados");
  await expect(pantalla(page).getByRole("heading", { name: /estado de resultados/i }).first()).toBeVisible({ timeout: 40_000 });
});

test("B: el balance cambia al libro IFRS", async ({ page }) => {
  await verPanel(page, "/informes/balance");
  const f = pantalla(page);
  await f.getByRole("link", { name: "IFRS" }).click({ timeout: 40_000 });
  await expect(f.getByText(/Libro IFRS\./)).toBeVisible();
});
