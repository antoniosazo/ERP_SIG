import { expect, test } from "@playwright/test";
import { ingresar, pantalla, verPanel } from "./ayudas";

type Marco = ReturnType<typeof pantalla>;
const celdaAsiento = (f: Marco, cuenta: string, columna: "debe" | "haber") => f.locator("tr", { hasText: cuenta }).locator("td").nth(columna === "debe" ? -2 : -1);
let folio = 300_000 + Math.floor(Math.random() * 500_000);

test.beforeEach(async ({ page }) => {
  await ingresar(page, "contador");
});

// Las pruebas van en orden: el mismo activo se crea, se capitaliza, se deprecia y se da de baja.
test.describe.configure({ mode: "serial" });

/** Factura de compra exenta de 1.200.000 imputada a la cuenta de activos por capitalizar (1.2.3). */
async function comprarActivo(page: Parameters<typeof verPanel>[0]) {
  await verPanel(page, "/compras/facturas", "activos");
  const f = pantalla(page);
  await f.getByRole("link", { name: /Nuev/ }).or(f.getByRole("button", { name: /Nuev/ })).first().click({ timeout: 40_000 });
  await f.getByText("Selecciona un proveedor").first().click();
  await f.locator("input:focus").fill("Prueba");
  await page.keyboard.press("Enter");
  await f.getByText("Artículo", { exact: true }).first().click();
  await f.locator("[role=option]", { hasText: "Servicio" }).click();
  await f.getByText("Folio SII *").locator("xpath=following::input[1]").fill(String(++folio));
  await f.getByText("Selecciona una cuenta").click();
  await f.locator("input:focus").fill("1.2.3");
  await page.keyboard.press("Enter");
  const linea = f.locator("tbody tr").first();
  await linea.locator("input").first().fill("Notebook de gerencia");
  await linea.locator("input[type=number]").first().fill("1");
  await linea.locator("input[type=text]").first().fill("1200000");
  await linea.locator("button").nth(1).click();
  await f.locator("[role=option]", { hasText: "EXE" }).click();
  await f.getByRole("button", { name: "Guardar y contabilizar" }).click();
  await expect(f.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
}

test("K1: una factura imputada a una cuenta de activo fijo crea el activo en estado Nuevo", async ({ page }) => {
  await comprarActivo(page);
  await verPanel(page, "/activos-fijos/activos", "activos");
  const f = pantalla(page);
  const fila = f.locator("tr", { hasText: "Notebook de gerencia" });
  await expect(fila).toBeVisible({ timeout: 40_000 });
  await expect(fila).toContainText("Nuevo");
});

async function abrirActivo(page: Parameters<typeof verPanel>[0]) {
  await verPanel(page, "/activos-fijos/activos", "activos");
  const f = pantalla(page);
  await f.locator("tr", { hasText: "Notebook de gerencia" }).locator("[title=\"Ver ficha\"]").first().click({ timeout: 40_000 });
  return f;
}

test("K2: completar con clase y vida útil, y capitalizar deja el activo en Activo con su asiento", async ({ page }) => {
  const f = await abrirActivo(page);
  await f.getByRole("button", { name: "Completar datos" }).click();
  await f.locator("#claseId").click();
  await f.getByRole("option", { name: /Equipos/ }).first().click();
  await f.locator("#libro").click();
  await f.getByRole("option", { name: "Tributario" }).click();
  await f.locator("#reglaInicio").click();
  await f.getByRole("option", { name: /Desde el mes/ }).click();
  await f.locator("#vidaUtilMeses").fill("60");
  await f.locator("#fechaInicioDep").fill("2026-12-01");
  await f.getByRole("button", { name: /Guardar|Completar/ }).last().click();
  await expect(f.getByRole("button", { name: "Capitalizar" })).toBeVisible({ timeout: 20_000 });
  await f.getByRole("button", { name: "Capitalizar" }).click();
  await f.locator("#importe-Tributario").fill("1200000");
  await f.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(f.getByText("Activo", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  // El asiento de capitalización: debe el activo (1.2.1), haber la cuenta transitoria (1.2.3).
  await f.getByText("Asiento", { exact: true }).first().click();
  await expect(f.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 40_000 });
  await expect(celdaAsiento(f, "1.2.1", "debe")).toHaveText("1.200.000");
  await expect(celdaAsiento(f, "1.2.3", "haber")).toHaveText("1.200.000");
});

test("K3: la depreciación mensual (1.200.000 / 60 = 20.000) se contabiliza en el libro", async ({ page }) => {
  await verPanel(page, "/activos-fijos/depreciacion", "activos");
  const f = pantalla(page);
  await f.getByRole("combobox").first().click({ timeout: 40_000 });
  await f.getByRole("option", { name: "Tributario" }).click();
  await f.getByRole("combobox").nth(1).click();
  await f.getByRole("option", { name: /^2026-12/ }).click();
  await f.getByRole("button", { name: "Simular" }).click();
  await expect(f.locator("tr", { hasText: "Notebook de gerencia" })).toContainText("20.000", { timeout: 20_000 });
  await f.getByRole("button", { name: /Confirmar|Contabilizar/ }).click();
  await expect(f.getByText(/Depreciación contabilizada/)).toBeVisible({ timeout: 20_000 });
  await verPanel(page, "/contabilidad/asientos?desde=2026-12-01&hasta=2026-12-31", "activos");
  const a = pantalla(page);
  await a.getByText("Libro diario").waitFor({ timeout: 40_000 });
  await a.locator("tr", { hasText: /epreciaci/ }).locator("a").first().click();
  await expect(a.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 40_000 });
  await expect(celdaAsiento(a, "5.4.1", "debe")).toHaveText("20.000");
  await expect(celdaAsiento(a, "1.2.2", "haber")).toHaveText("20.000");
});

test("K5: la conciliación entre libros muestra el costo y la depreciación del activo solo en el Tributario", async ({ page }) => {
  await verPanel(page, "/informes/activos-fijos-conciliacion", "activos");
  const f = pantalla(page);
  const fila = f.locator("tr", { hasText: "Notebook de gerencia" });
  await expect(fila).toBeVisible({ timeout: 40_000 });
  const celdas = fila.locator("td");
  // Costo Tributario, costo IFRS, diferencia, depreciación Tributario, IFRS y diferencia (el activo solo está en el libro Tributario).
  await expect(celdas.nth(1)).toHaveText("1.200.000");
  await expect(celdas.nth(2)).toHaveText("0");
  await expect(celdas.nth(4)).toHaveText("20.000");
  await expect(celdas.nth(5)).toHaveText("0");
  await expect(celdas.nth(3)).toHaveText("1.200.000");
  await expect(celdas.nth(6)).toHaveText("20.000");
});

test("K4: dar de baja por castigo deja el activo dado de baja y cancela su valor", async ({ page }) => {
  const f = await abrirActivo(page);
  await f.getByRole("button", { name: "Más acciones" }).click();
  await f.getByRole("menuitem", { name: "Dar de baja" }).click();
  await f.getByRole("combobox").first().click();
  await f.getByRole("option", { name: "Castigo" }).click();
  await f.getByRole("button", { name: "Dar de baja" }).last().click();
  await expect(f.getByText("Activo dado de baja")).toBeVisible({ timeout: 20_000 });
  await expect(f.getByText("Dado de baja", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  // El asiento de la baja: sale el costo (1.2.1 al haber) y se cancela la depreciación acumulada.
  await verPanel(page, "/contabilidad/asientos?desde=2026-12-01&hasta=2026-12-31", "activos");
  const a = pantalla(page);
  await a.getByText("Libro diario").waitFor({ timeout: 40_000 });
  await a.locator("tr", { hasText: /Castigo/ }).locator("a").first().click();
  await expect(a.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 40_000 });
  await expect(celdaAsiento(a, "1.2.1", "haber")).toHaveText("1.200.000");
  // Se cancela la depreciación acumulada (20.000) y la pérdida es el valor libro: 1.200.000 − 20.000.
  await expect(celdaAsiento(a, "1.2.2", "debe")).toHaveText("20.000");
  await expect(celdaAsiento(a, "5.3", "debe")).toHaveText("1.180.000");
});

test("M10: el año en curso no se puede cerrar en activos fijos y se explica por qué", async ({ page }) => {
  await verPanel(page, "/activos-fijos/cierre?anio=2026", "activos");
  const f = pantalla(page);
  await expect(f.getByText("No se puede cerrar todavía:")).toBeVisible({ timeout: 40_000 });
  await expect(f.getByText(/Hay meses sin bloquear en 2026/)).toBeVisible();
  await expect(f.getByText(/aún no termina: se puede cerrar desde el 1 de enero de 2027/)).toBeVisible();
  await expect(f.getByRole("button", { name: /Cerrar ejercicio/ })).toHaveCount(0);
  await expect(f.getByText("No cerrado")).toBeVisible();
});
