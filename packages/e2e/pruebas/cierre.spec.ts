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

test("B4 y L3: el plan cuadra con el resultado sin cerrar y el mayor suma saldo inicial más movimientos", async ({ page }) => {
  // Ya dentro de 2026, con 2025 sin cerrar, el plan explica la utilidad de 600.000 que aún no está en ninguna cuenta.
  await verPanel(page, "/configuracion/plan-cuentas?hasta=2026-06-30", "cierre");
  const f = pantalla(page);
  await expect(f.getByText(/Cuadratura al 2026-06-30: diferencia = 0/)).toBeVisible({ timeout: 40_000 });
  await expect(f.getByText(/✔ \(debe = haber\)/)).toBeVisible();
  await expect(f.getByText(/Incluye una utilidad de 600\.000 de ejercicios anteriores sin cerrar/)).toBeVisible();

  // Mayor de una cuenta de balance: 1.000.000 al debe y 400.000 al haber dejan 600.000.
  const mayor = async (codigo: string, rango: string) => {
    await verPanel(page, "/configuracion/plan-cuentas?hasta=2025-12-31", "cierre");
    await pantalla(page).getByRole("button", { name: "Expandir todo" }).click({ timeout: 40_000 });
    const href = await pantalla(page).getByTitle(`Ver detalle de movimientos de ${codigo}`).getAttribute("href", { timeout: 40_000 });
    await verPanel(page, href!.replace(/^\/panel\/[^/]+/, "").replace(/\?.*$/, "") + rango, "cierre");
    const g = pantalla(page);
    await expect(g.getByText(new RegExp(`Libro mayor · ${codigo.replace(/\./g, "\\.")} `))).toBeVisible({ timeout: 40_000 });
    const dato = (r: string) => g.getByText(r, { exact: true }).locator("xpath=following-sibling::*[1]");
    return dato;
  };
  let dato = await mayor("1.1.1", "?desde=2025-01-01&hasta=2025-12-31");
  await expect(dato("Saldo inicial")).toHaveText("0");
  await expect(dato("Total debe")).toHaveText("1.000.000");
  await expect(dato("Total haber")).toHaveText("400.000");
  await expect(dato("Saldo final")).toHaveText("600.000");

  // Una cuenta de resultado parte de cero cada enero: en 2026 no arrastra los ingresos de 2025.
  dato = await mayor("4.1.1", "?desde=2026-01-01&hasta=2026-12-31");
  await expect(dato("Saldo inicial")).toHaveText("0");
  await expect(dato("Saldo final")).toHaveText("0");
  await expect(pantalla(page).getByText(/el saldo parte de cero cada enero/)).toBeVisible();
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
  page.on("dialog", (d) => void d.accept("Corrección de prueba"));
  // Si la página aún no se hidrató, el clic no hace nada: se reintenta mientras el botón siga ahí.
  await expect(async () => {
    const boton = pantalla(page).getByRole("button", { name: /Reabrir/ });
    if (await boton.count()) await boton.click({ timeout: 3_000 });
    await expect(pantalla(page).getByText("No cerrado")).toBeVisible({ timeout: 8_000 });
  }).toPass({ timeout: 60_000 });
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

/** Cierra 2025 de la empresa indicada con el resultado en 3.3 (si la pantalla lo pide). */
async function cerrar2025(page: Parameters<typeof verPanel>[0], empresa: "socios" | "ifrs") {
  await verPanel(page, "/configuracion/cierre-ejercicio?anio=2025", empresa);
  const f = pantalla(page);
  await f.getByRole("button", { name: "Cerrar ejercicio 2025" }).click({ timeout: 40_000 });
  const cuenta = f.locator("#cuentaResultado");
  if (await cuenta.count()) {
    await cuenta.click();
    await f.getByRole("option", { name: /3\.3/ }).click();
  }
  await f.getByRole("dialog").getByRole("button", { name: "Cerrar ejercicio 2025" }).click();
  await expect(f.getByText("Cerrado", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  return f;
}

test("M8: un año sin ingresos ni gastos se cierra sin asiento", async ({ page }) => {
  await cerrar2025(page, "socios");
  await verPanel(page, "/contabilidad/asientos?desde=2025-01-01&hasta=2025-12-31", "socios");
  await pantalla(page).getByText("Libro diario").waitFor({ timeout: 40_000 });
  await expect(pantalla(page).getByText("Cierre del ejercicio 2025")).toHaveCount(0);
});

test("M9: con IFRS el cierre crea un asiento por libro con su propio resultado", async ({ page }) => {
  await cerrar2025(page, "ifrs");
  await verPanel(page, "/contabilidad/asientos?desde=2025-12-01&hasta=2025-12-31", "ifrs");
  const f = pantalla(page);
  await f.getByText("Libro diario").waitFor({ timeout: 40_000 });
  // Uno para lo común a ambos libros y otro para lo que es solo del libro IFRS.
  await expect(f.getByText("Cierre del ejercicio 2025", { exact: true })).toHaveCount(1);
  await expect(f.getByText("Cierre del ejercicio 2025 — libro IFRS", { exact: true })).toHaveCount(1);
  // El estado de resultados de cada libro sigue mostrando su resultado: 600.000 tributario, 500.000 IFRS.
  for (const [libro, utilidad] of [["Tributario", "600.000"], ["IFRS", "500.000"]] as const) {
    await verPanel(page, `/informes/estado-resultados?hasta=2025-12-31&libro=${libro}`, "ifrs");
    const g = pantalla(page);
    await expect(g.getByText("Utilidad del período").first()).toBeVisible({ timeout: 40_000 });
    await expect(g.getByText(utilidad).first()).toBeVisible();
  }
});
