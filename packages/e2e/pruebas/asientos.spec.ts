import { expect, test } from "@playwright/test";
import { ingresar, pantalla, verPanel } from "./ayudas";

type Marco = ReturnType<typeof pantalla>;
type Linea = { cuenta: string; debe?: string; haber?: string };

/** Elige una cuenta de la línea n escribiendo su código y tomando la primera opción. */
async function elegirCuenta(f: Marco, linea: number, texto: string) {
  const campo = f.getByRole("textbox", { name: `Cuenta línea ${linea}` });
  // Si la página aún no se hidrató, el clic no abre el selector: se reintenta.
  await expect(async () => {
    if (!(await campo.count())) await f.getByRole("button", { name: `Cuenta línea ${linea}` }).click({ timeout: 3_000 });
    await expect(campo).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 40_000 });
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

test("B2: una cuenta de título no se ofrece para imputar en un asiento", async ({ page }) => {
  const f = await nuevoAsiento(page, { lineas: [] });
  await f.getByRole("button", { name: "Cuenta línea 1" }).click();
  const campo = f.getByRole("textbox", { name: "Cuenta línea 1" });
  await campo.fill("Activo Corriente");
  await expect(f.getByText("Sin coincidencias")).toBeVisible();
  await expect(f.locator("li", { hasText: "Activo Corriente" })).toHaveCount(0);
  // Una cuenta imputable de la misma rama sí aparece.
  await campo.fill("Caja y Bancos");
  await expect(f.locator("li", { hasText: /1\.1\.1/ })).toHaveCount(1);
});

test("C3: un borrador se guarda, se edita y al contabilizar recibe su número", async ({ page }) => {
  let f = await nuevoAsiento(page, { glosa: "Borrador C3", lineas: [{ cuenta: "5.2.4", debe: "2000" }, { cuenta: "1.1.1", haber: "2000" }] });
  await f.getByRole("button", { name: "Guardar borrador" }).click();
  // El borrador se abre como formulario editable, sin número ni saldos.
  await expect(f.getByRole("heading", { name: "Borrador de asiento" })).toBeVisible({ timeout: 20_000 });
  await expect(f.getByText("Contabilizado", { exact: true })).toHaveCount(0);
  // Se puede cambiar libremente: ahora el monto es 2.500 y recién entonces se contabiliza.
  const gasto = f.locator("tbody tr", { hasText: "Materiales de Oficina" });
  const banco = f.locator("tbody tr", { hasText: "Caja y Bancos" });
  await expect(gasto.locator("input[type=text]").nth(-2)).toHaveValue("2.000");
  await expect(banco.locator("input[type=text]").nth(-1)).toHaveValue("2.000");
  await gasto.locator("input[type=text]").nth(-2).fill("2500");
  await banco.locator("input[type=text]").nth(-1).fill("2500");
  await f.getByRole("button", { name: "Contabilizar" }).click();
  await expect(f.getByText("Contabilizado", { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(f.getByText(/Asiento N° \d+ contabilizado/)).toBeVisible();
  await expect(f.locator("tr", { hasText: "5.2.4" })).toContainText("2.500");
});

test("C6: una cuenta de clientes sin socio no se contabiliza", async ({ page }) => {
  const f = await nuevoAsiento(page, { lineas: [{ cuenta: "1.1.2", debe: "3000" }, { cuenta: "4.1.2", haber: "3000" }] });
  await expect(f.getByText("Esta cuenta exige socio")).toBeVisible();
  await f.getByRole("button", { name: "Contabilizar" }).click();
  await expect(f.getByText(/exige socio|socio/i).first()).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(1500);
  await expect(f.getByText("Contabilizado", { exact: true })).toHaveCount(0);
  await expect(f.getByText(/Asiento N° \d+ contabilizado/)).toHaveCount(0);
});

test("C11: la reversión programada solo se ejecuta cuando su fecha ya llegó", async ({ page }) => {
  // Asiento de hace 3 días: una reversa a 30 días es futura y otra de ayer ya venció (distinta de la fecha de ejecución).
  const iso = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago" }).format(d);
  const hoy = iso(new Date());
  // Se desplaza desde el mediodía para que el cambio de hora no salte un día.
  const dia = (n: number) => iso(new Date(new Date(`${hoy}T12:00:00-03:00`).getTime() + n * 86_400_000));
  const asiento = dia(-3);
  const reversaVencida = dia(-1); // distinta de hoy: la reversa lleva su fecha programada, no la de ejecución
  const reversaFutura = dia(30);
  const programar = async (glosa: string, fechaReversa: string) => {
    const f = await nuevoAsiento(page, { glosa, lineas: [{ cuenta: "5.2.4", debe: "4321" }, { cuenta: "1.1.1", haber: "4321" }] });
    await f.getByLabel("Programar reversión").check();
    const fecha = f.getByLabel("Fecha de contabilización");
    await fecha.fill(asiento);
    await expect(fecha).toHaveValue(asiento);
    await f.getByLabel("Fecha de reversión").fill(fechaReversa);
    await expect(f.getByLabel("Fecha de reversión")).toHaveValue(fechaReversa);
    await f.getByRole("button", { name: "Contabilizar" }).click();
    await expect(f.getByText("Contabilizado", { exact: true })).toBeVisible({ timeout: 20_000 });
  };
  const libro = `/contabilidad/asientos?desde=${asiento}&hasta=${reversaFutura}`;

  await programar("Provisión futura C11", reversaFutura);
  await verPanel(page, libro);
  let g = pantalla(page);
  await expect(g.getByText("Provisión futura C11", { exact: true })).toBeVisible({ timeout: 40_000 });
  // La fecha aún no llega: no hay aviso ni reversa.
  await expect(g.getByText(/marcados para revertir/)).toHaveCount(0);
  await expect(g.getByText("Reversa: Provisión futura C11")).toHaveCount(0);

  await programar("Provisión vencida C11", reversaVencida);
  await verPanel(page, libro);
  g = pantalla(page);
  await expect(g.getByText(/Hay 1 asiento\(s\) marcados para revertir/)).toBeVisible({ timeout: 40_000 });
  await expect(g.getByText("Reversa: Provisión vencida C11")).toHaveCount(0);
  await g.getByRole("button", { name: "Ejecutar 1 reversión(es)" }).click();
  await expect(g.getByText("1 reversión(es) contabilizada(s).")).toBeVisible({ timeout: 20_000 });
  // Solo se revirtió la vencida, con su fecha de reversión; la futura sigue esperando.
  await expect(g.getByText("Reversa: Provisión vencida C11")).toHaveCount(1, { timeout: 20_000 });
  await expect(g.getByText(/marcados para revertir/)).toHaveCount(0);
  await expect(g.getByText("Reversa: Provisión futura C11")).toHaveCount(0);
  await expect(g.locator("tr", { hasText: "Reversa: Provisión vencida C11" })).toContainText(reversaVencida);
});

test("C8: en pesos no se admiten centavos", async ({ page }) => {
  const f = await nuevoAsiento(page, { lineas: [{ cuenta: "5.2.4", debe: "100,50" }, { cuenta: "1.1.1", haber: "100,50" }] });
  await f.getByRole("button", { name: "Contabilizar" }).click();
  await expect(f.getByText(/admite 0 decimales/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(f.getByText("Contabilizado", { exact: true })).toHaveCount(0);
});

test("A3: cada empresa muestra solo sus propios asientos", async ({ page }) => {
  const rango = "/contabilidad/asientos?desde=2025-01-01&hasta=2027-12-31";
  // «Cierre» tiene sus asientos de 2025; «Cobros» tiene los de sus facturas y ninguno de esos.
  await verPanel(page, rango, "cierre");
  let f = pantalla(page);
  await expect(f.getByText("Venta 2025", { exact: true })).toBeVisible({ timeout: 40_000 });
  await verPanel(page, rango, "cobros");
  f = pantalla(page);
  await f.getByText("Libro diario").waitFor({ timeout: 40_000 });
  await expect(f.getByText("Venta 2025", { exact: true })).toHaveCount(0);
  await expect(f.getByText("Arriendo 2025", { exact: true })).toHaveCount(0);
  // Y lo contrario: los asientos de las facturas de «Cobros» no están en «Cierre».
  await expect(f.getByText(/Factura|V-0000/).first()).toBeVisible();
  await verPanel(page, rango, "cierre");
  f = pantalla(page);
  await f.getByText("Libro diario").waitFor({ timeout: 40_000 });
  await expect(f.getByText(/V-0000/)).toHaveCount(0);
  // Los clientes también son de cada empresa.
  await verPanel(page, "/maestros/terceros", "cierre");
  const t = pantalla(page);
  // El grupo parte plegado: si no hay clientes ni aparece su encabezado, y si lo hay se despliega y no debe haber filas de Cobros.
  const grupo = t.getByText(/^Cliente \(\d+\)$/);
  await t.getByRole("heading", { name: /Socios de negocio|Terceros/ }).first().waitFor({ timeout: 40_000 });
  await expect(grupo.or(t.getByText(/no tiene terceros/i)).first()).toBeVisible({ timeout: 20_000 });
  if (await grupo.count()) await grupo.click();
  await expect(t.getByText("Cliente Prueba SA")).toHaveCount(0);
  await verPanel(page, "/maestros/terceros", "cobros");
  const c = pantalla(page);
  await c.getByText(/^Cliente \(\d+\)$/).click({ timeout: 40_000 });
  await expect(c.getByText("Cliente Prueba SA").first()).toBeVisible();
});
