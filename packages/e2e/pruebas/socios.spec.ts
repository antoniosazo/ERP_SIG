import { expect, test } from "@playwright/test";
import { ingresar, pantalla, verPanel } from "./ayudas";

type Marco = ReturnType<typeof pantalla>;

/**
 * Empresa «Socios» (con IFRS): el cliente tiene cinco facturas (100.000, 100.000, 50.000, 70.000 y
 * 80.000), un cobro de 30.000 sobre la primera y un asiento de 25.000 que lo afecta solo en el libro IFRS.
 * Por cobrar al libro tributario: 400.000 - 30.000 = 370.000.
 */
const POR_COBRAR = "370.000";

test.beforeEach(async ({ page }) => {
  await ingresar(page, "contador");
});

/** Ruta (sin el prefijo del panel) de la cuenta corriente del cliente, tomada del listado de socios. */
async function rutaCuentaDelCliente(page: Parameters<typeof verPanel>[0]) {
  await verPanel(page, "/maestros/terceros", "socios");
  const f = pantalla(page);
  // El listado agrupa por tipo y viene con los grupos cerrados.
  for (const grupo of [/^Cliente \(\d+\)$/, /^Proveedor \(\d+\)$/]) await f.getByText(grupo).click({ timeout: 40_000 });
  const fila = f.locator("tr", { hasText: "Cliente Prueba SA" });
  await expect(fila).toBeVisible({ timeout: 40_000 });
  const href = await fila.getByTitle("Ver detalle de la cuenta").getAttribute("href");
  return { f, fila, ruta: href!.replace(/^\/panel\/[^/]+/, "") };
}

const indicador = (f: Marco, rotulo: string) => f.getByText(rotulo, { exact: true }).locator("xpath=following-sibling::*[1]");

test("H1: la cuenta corriente suma lo pendiente y su saldo es el del mayor del cliente", async ({ page }) => {
  const { ruta } = await rutaCuentaDelCliente(page);
  await verPanel(page, ruta, "socios");
  const f = pantalla(page);
  await expect(f.getByText("Cuenta de Cliente Prueba SA")).toBeVisible({ timeout: 40_000 });
  await expect(indicador(f, "Por cobrar (cliente)")).toHaveText(POR_COBRAR);

  // Las facturas por cobrar: la primera con el cobro descontado, y la suma de sus saldos es el saldo.
  const abiertas = f.locator("table").first().locator("tbody tr");
  await expect(abiertas).toHaveCount(5);
  const saldos = await abiertas.evaluateAll((trs) => trs.map((tr) => (tr.lastElementChild as HTMLElement).innerText));
  expect(saldos.map((s) => Number(s.replace(/\./g, ""))).sort((a, b) => a - b)).toEqual([50_000, 70_000, 70_000, 80_000, 100_000]);
  expect(saldos.reduce((a, s) => a + Number(s.replace(/\./g, "")), 0)).toBe(370_000);
  await expect(abiertas.filter({ hasText: "V-000001" })).toContainText("70.000");

  // Los movimientos: cinco facturas al debe y el cobro al haber; el saldo acumulado termina en lo mismo.
  const movimientos = f.locator("table").last().locator("tbody tr");
  await expect(movimientos).toHaveCount(6);
  await expect(movimientos.last().locator("td").last()).toHaveText(POR_COBRAR);
  // El cobro de 30.000 va al haber (no al debe) y las facturas al debe.
  const cobro = movimientos.filter({ hasText: "30.000" }).first();
  await expect(cobro.locator("td").nth(-3)).toHaveText("");
  await expect(cobro.locator("td").nth(-2)).toHaveText("30.000");
  await expect(movimientos.first().locator("td").nth(-3)).toHaveText("100.000");
});

test("H2: el saldo del listado de socios coincide con la cuenta corriente", async ({ page }) => {
  const { fila } = await rutaCuentaDelCliente(page);
  // «Por cobrar» del cliente, y nada por pagar.
  await expect(fila.locator("td").nth(4)).toHaveText(POR_COBRAR);
  await expect(fila.locator("td").nth(5)).toHaveText("—");
  // El proveedor no debe nada: ni por cobrar ni por pagar.
  const proveedor = pantalla(page).locator("tr", { hasText: "Proveedor Prueba SA" });
  await expect(proveedor.locator("td").nth(4)).toHaveText("—");
  await expect(proveedor.locator("td").nth(5)).toHaveText("—");
});

test("H3: un asiento solo del libro IFRS no cambia el saldo del cliente", async ({ page }) => {
  const { fila, ruta } = await rutaCuentaDelCliente(page);
  await expect(fila.locator("td").nth(4)).toHaveText(POR_COBRAR);
  await verPanel(page, ruta, "socios");
  const f = pantalla(page);
  await expect(indicador(f, "Por cobrar (cliente)")).toHaveText(POR_COBRAR, { timeout: 40_000 });
  await expect(f.getByText("Ajuste IFRS del cliente")).toHaveCount(0);
  // El asiento sí existe y está contabilizado: se ve en el libro IFRS (ingresos 400.000 + 25.000) y no en el Tributario.
  for (const [libro, ingresos] of [["IFRS", "425.000"], ["Tributario", "400.000"]] as const) {
    await verPanel(page, `/informes/estado-resultados?libro=${libro}`, "socios");
    const g = pantalla(page);
    await expect(g.locator("tr", { hasText: "4.1.2" })).toContainText(ingresos, { timeout: 40_000 });
  }
});
