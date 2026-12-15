import { expect, test } from "@playwright/test";
import { ingresar, pantalla, verPanel } from "./ayudas";

type Marco = ReturnType<typeof pantalla>;
type Linea = { cuenta: string; debe?: string; haber?: string };

/** Elige una cuenta de la línea n escribiendo su código y tomando la primera opción. */
async function elegirCuenta(f: Marco, linea: number, texto: string) {
  await f.getByRole("button", { name: `Cuenta línea ${linea}` }).click();
  const campo = f.getByRole("textbox", { name: `Cuenta línea ${linea}` });
  await campo.fill(texto);
  await campo.press("Enter");
}

async function llenarLineas(f: Marco, lineas: Linea[]) {
  for (const [i, l] of lineas.entries()) {
    await elegirCuenta(f, i + 1, l.cuenta);
    const fila = f.locator("tbody tr").nth(i);
    if (l.debe) await fila.locator("input[type=text]").nth(0).fill(l.debe);
    if (l.haber) await fila.locator("input[type=text]").nth(1).fill(l.haber);
  }
}

async function nuevoAsiento(page: Parameters<typeof verPanel>[0], opciones: { fecha?: string; libro?: string; glosa?: string; lineas: Linea[] }) {
  await verPanel(page, "/contabilidad/asientos/nuevo");
  const f = pantalla(page);
  await f.getByText("Totales").waitFor({ timeout: 40_000 });
  if (opciones.libro) {
    await f.getByText("Libro", { exact: true }).locator("xpath=following::button[@role='combobox'][1]").click();
    await f.getByRole("option", { name: opciones.libro, exact: true }).click();
  }
  await llenarLineas(f, opciones.lineas);
  await f.getByLabel("Glosa", { exact: true }).first().fill(opciones.glosa ?? "Prueba e2e");
  // La fecha se pone al final: antes de que la página termine de hidratarse, el formulario la repone.
  if (opciones.fecha) {
    const fecha = f.getByLabel("Fecha de contabilización");
    await fecha.fill(opciones.fecha);
    await expect(fecha).toHaveValue(opciones.fecha);
  }
  return f;
}

test.beforeEach(async ({ page }) => {
  await ingresar(page, "contador");
});

test("C1, C4 y C5: asiento cuadrado, no se edita y se anula una sola vez", async ({ page }) => {
  const f = await nuevoAsiento(page, { glosa: "Arriendo C1", lineas: [{ cuenta: "5.2.2", debe: "100000" }, { cuenta: "1.1.1", haber: "100000" }] });
  await f.getByRole("button", { name: "Contabilizar" }).click();
  await expect(f.getByText("Contabilizado", { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(f.getByRole("heading", { name: /Asiento N° \d+ · / })).toBeVisible();
  // C4: un asiento contabilizado solo se anula o se duplica.
  await expect(f.getByRole("button", { name: /Guardar borrador|Editar/ })).toHaveCount(0);
  await expect(f.getByRole("button", { name: "Anular (revertir)" })).toBeVisible();
  // C5: anular crea la reversa y ya no se puede anular de nuevo.
  await f.getByRole("button", { name: "Anular (revertir)" }).click();
  await f.getByLabel("Motivo").fill("Prueba de anulación");
  await f.getByRole("button", { name: "Crear reversa" }).click();
  await expect(f.getByRole("dialog")).toHaveCount(0, { timeout: 20_000 });
  await expect(f.getByRole("button", { name: "Anular (revertir)" })).toHaveCount(0);
  // La reversa existe en el libro diario, con el mismo monto.
  await verPanel(page, "/contabilidad/asientos");
  const g = pantalla(page);
  await g.getByText("Libro diario").waitFor({ timeout: 40_000 });
  await expect(g.getByText("Arriendo C1", { exact: true })).toHaveCount(1);
  await expect(g.getByText("Reversa: Arriendo C1", { exact: true })).toHaveCount(1);
  await expect(g.getByText("100.000")).toHaveCount(2);
});

test("C2: un asiento que no cuadra no se contabiliza; al cuadrar queda contabilizado", async ({ page }) => {
  const f = await nuevoAsiento(page, { lineas: [{ cuenta: "1.1.1", debe: "1000" }, { cuenta: "3.1", haber: "900" }] });
  const contabilizar = f.getByRole("button", { name: "Contabilizar" });
  await expect(f.getByText("Diferencia")).toBeVisible();
  await expect(contabilizar).toBeDisabled();
  await f.locator("tbody tr").nth(1).locator("input[type=text]").nth(1).fill("1000");
  await expect(contabilizar).toBeEnabled();
  await contabilizar.click();
  await expect(f.getByText("Contabilizado", { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(f.getByText(/Asiento N° \d+ contabilizado/)).toBeVisible();
});

test("C7: un mes bloqueado no admite asientos", async ({ page }) => {
  const f = await nuevoAsiento(page, { fecha: "2025-03-10", lineas: [{ cuenta: "1.1.1", debe: "500" }, { cuenta: "3.1", haber: "500" }] });
  await f.getByRole("button", { name: "Contabilizar" }).click();
  await expect(f.getByText(/bloquead/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(f.getByText("Contabilizado", { exact: true })).toHaveCount(0);
});

test("C9 y C10: las cuentas de orden solo cuadran entre sí", async ({ page }) => {
  let f = await nuevoAsiento(page, { lineas: [{ cuenta: "6.1", debe: "700" }, { cuenta: "1.1.1", haber: "700" }] });
  await f.getByRole("button", { name: "Contabilizar" }).click();
  await expect(f.getByText(/deben cuadrar entre sí/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(f.getByText("Contabilizado", { exact: true })).toHaveCount(0);

  f = await nuevoAsiento(page, { lineas: [{ cuenta: "6.1", debe: "700" }, { cuenta: "6.2", haber: "700" }] });
  await f.getByRole("button", { name: "Contabilizar" }).click();
  await expect(f.getByText("Contabilizado", { exact: true })).toBeVisible({ timeout: 20_000 });
});

test("L4: un asiento solo del libro IFRS aparece en ese libro y no en el Tributario", async ({ page }) => {
  const f = await nuevoAsiento(page, { libro: "IFRS", glosa: "Solo IFRS", lineas: [{ cuenta: "5.2.4", debe: "7777" }, { cuenta: "1.1.1", haber: "7777" }] });
  await f.getByRole("button", { name: "Contabilizar" }).click();
  await expect(f.getByText("Contabilizado", { exact: true })).toBeVisible({ timeout: 20_000 });
  for (const [libro, aparece] of [["IFRS", true], ["Tributario", false]] as const) {
    await verPanel(page, `/informes/estado-resultados?libro=${libro}`);
    const g = pantalla(page);
    await expect(g.getByText(/(Utilidad|Pérdida) del período/).first()).toBeVisible({ timeout: 40_000 });
    await expect(g.getByText("5.2.4 Materiales de Oficina")).toHaveCount(aparece ? 1 : 0);
  }
});
