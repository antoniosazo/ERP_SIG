import { expect, test } from "@playwright/test";
import { ingresar, pantalla, verPanel } from "./ayudas";

type Marco = ReturnType<typeof pantalla>;

test.beforeEach(async ({ page }) => {
  await ingresar(page, "contador");
});

// Las pruebas van en orden: cada una parte del stock que dejó la anterior.
test.describe.configure({ mode: "serial" });

async function elegir(f: Marco, nombre: string, texto: string) {
  await f.getByRole("button", { name: nombre }).first().click();
  const campo = f.getByRole("textbox", { name: nombre }).first();
  await campo.fill(texto);
  await campo.press("Enter");
}

/** Abre «Nueva entrada» o «Nueva salida» y llena una línea. */
async function nuevoAjuste(page: Parameters<typeof verPanel>[0], o: { clase: "entradas" | "salidas"; concepto: string; producto: string; cantidad: string; costo?: string; cuenta?: string }) {
  await verPanel(page, `/inventario/${o.clase}`, "inventario");
  const f = pantalla(page);
  await f.getByRole("button", { name: o.clase === "entradas" ? "Nueva entrada" : "Nueva salida" }).click({ timeout: 40_000 });
  const d = f.getByRole("dialog");
  await d.locator("#aj-concepto").click();
  await f.getByRole("option", { name: o.concepto, exact: true }).click();
  await elegir(d, "Producto", o.producto);
  await d.getByLabel("Cantidad").fill(o.cantidad);
  if (o.costo) await d.getByLabel("Costo unitario").fill(o.costo);
  if (o.cuenta) await elegir(d, "Cuenta contable", o.cuenta);
  return { f, d };
}

/** Abre el stock, despliega el grupo y devuelve la fila del producto (cantidad, costo promedio y valor son sus últimas celdas). */
async function stockDe(page: Parameters<typeof verPanel>[0], producto: string) {
  await verPanel(page, "/inventario/stock", "inventario");
  const f = pantalla(page);
  await f.getByText(/^Grupo \(\d+\)/).click({ timeout: 40_000 });
  const fila = f.locator("tr", { hasText: producto });
  return {
    f,
    cantidad: fila.locator("td").nth(-3),
    costo: fila.locator("td").nth(-2),
    valor: fila.locator("td").nth(-1),
    total: f.locator("tr", { hasText: "Valor total del inventario" }).locator("td").last(),
  };
}
const celdaAsiento = (f: Marco, cuenta: string, columna: "debe" | "haber") => f.locator("tr", { hasText: cuenta }).locator("td").nth(columna === "debe" ? -2 : -1);

test("I1: una entrada de 10 unidades a 1.000 sube el stock y el inventario", async ({ page }) => {
  const { f, d } = await nuevoAjuste(page, { clase: "entradas", concepto: "Inventario inicial", producto: "Bomba", cantidad: "10", costo: "1000" });
  await d.getByRole("button", { name: "Registrar entrada" }).click();
  await expect(f.getByText(/Entrada .* registrada/)).toBeVisible({ timeout: 20_000 });
  await expect(f.locator("tr", { hasText: "Bomba" })).toContainText("10.000", { timeout: 20_000 });

  const bomba = await stockDe(page, "Bomba");
  await expect(bomba.cantidad).toHaveText("10");
  await expect(bomba.costo).toHaveText("1.000");
  await expect(bomba.valor).toHaveText("10.000");
  // El asiento: debe Existencias, haber la contrapartida del concepto (Capital).
  await verPanel(page, "/contabilidad/asientos", "inventario");
  const a = pantalla(page);
  await a.getByText("Libro diario").waitFor({ timeout: 40_000 });
  await a.locator("tr", { hasText: /Inventario inicial|Entrada/ }).locator("a").first().click();
  await expect(a.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 40_000 });
  await expect(celdaAsiento(a, "1.1.5", "debe")).toHaveText("10.000");
  await expect(celdaAsiento(a, "3.1", "haber")).toHaveText("10.000");
});

test("I2: una salida por más de lo que hay se rechaza", async ({ page }) => {
  const { f, d } = await nuevoAjuste(page, { clase: "salidas", concepto: "Merma", producto: "Bomba", cantidad: "11" });
  await d.getByRole("button", { name: "Registrar salida" }).click();
  await expect(d.getByRole("alert")).toContainText(/stock|insuficiente/i, { timeout: 20_000 });
  // Con el stock que hay sí se puede: 2 unidades de merma dejan 8.
  await d.getByLabel("Cantidad").fill("2");
  await d.getByRole("button", { name: "Registrar salida" }).click();
  await expect(f.getByText(/Salida .* registrada/)).toBeVisible({ timeout: 20_000 });
  const bomba = await stockDe(page, "Bomba");
  await expect(bomba.cantidad).toHaveText("8");
  await expect(bomba.valor).toHaveText("8.000");
});

test("I3: revalorizar un producto a un costo mayor sube el inventario por la diferencia", async ({ page }) => {
  await verPanel(page, "/inventario/revalorizaciones", "inventario");
  const f = pantalla(page);
  await f.getByRole("button", { name: "Nueva revalorización" }).click({ timeout: 40_000 });
  const d = f.getByRole("dialog");
  await elegir(d, "Producto", "Bomba");
  await d.getByLabel("Costo nuevo").fill("1500");
  await d.getByRole("button", { name: "Registrar revalorización" }).click();
  await expect(f.getByText(/Revalorización .* registrada/)).toBeVisible({ timeout: 20_000 });
  // 8 unidades que pasan de 1.000 a 1.500: el inventario sube 4.000 y queda en 12.000.
  const bomba = await stockDe(page, "Bomba");
  await expect(bomba.cantidad).toHaveText("8");
  await expect(bomba.costo).toHaveText("1.500");
  await expect(bomba.valor).toHaveText("12.000");
});

test("I4: un traslado entre almacenes no cambia el stock total", async ({ page }) => {
  await verPanel(page, "/inventario/traslados", "inventario");
  const f = pantalla(page);
  await f.getByRole("button", { name: "Nuevo traslado" }).click({ timeout: 40_000 });
  const d = f.getByRole("dialog");
  await d.locator("#tr-origen").click();
  await f.getByRole("option").filter({ hasText: /Principal|PRINCIPAL|^P/ }).first().click();
  await d.locator("#tr-destino").click();
  await f.getByRole("option", { name: /B2/ }).click();
  await elegir(d, "Selecciona un producto", "Bomba");
  await d.getByLabel("Cantidad").fill("3");
  await d.getByRole("button", { name: /Registrar|Guardar|Trasladar/ }).last().click();
  await expect(f.getByText(/Traslado .* registrado/)).toBeVisible({ timeout: 20_000 });
  const bomba = await stockDe(page, "Bomba");
  await expect(bomba.cantidad).toHaveText("8");
  await expect(bomba.valor).toHaveText("12.000");
  await expect(bomba.f.locator("tr", { hasText: "Bomba" })).toContainText("B2 3");
});

test("I5: el kardex recalcula el costo promedio y su saldo valorizado cuadra con Existencias", async ({ page }) => {
  // Dos compras de Válvula a distinto costo: 10 a 1.000 y 30 a 2.000 dejan 40 a 1.750 (un promedio simple daría 1.500).
  for (const [cantidad, costo] of [["10", "1000"], ["30", "2000"]]) {
    const { f, d } = await nuevoAjuste(page, { clase: "entradas", concepto: "Inventario inicial", producto: "Válvula", cantidad: cantidad!, costo: costo! });
    await d.getByRole("button", { name: "Registrar entrada" }).click();
    await expect(f.getByText(/Entrada .* registrada/)).toBeVisible({ timeout: 20_000 });
  }
  const valvula = await stockDe(page, "Válvula");
  await expect(valvula.cantidad).toHaveText("40");
  await expect(valvula.costo).toHaveText("1.750");
  await expect(valvula.valor).toHaveText("70.000");
  // Bomba 12.000 + Válvula 70.000: el valor total del inventario.
  await expect(valvula.total).toHaveText("82.000");

  // El kardex de la válvula: su saldo final es 40 unidades a 1.750.
  const href = await valvula.f.locator("tr", { hasText: "Válvula" }).getByRole("link").first().getAttribute("href");
  await verPanel(page, href!.replace(/^\/panel\/[^/]+/, ""), "inventario");
  const k = pantalla(page);
  await expect(k.getByText(/Kardex — .*Válvula/)).toBeVisible({ timeout: 40_000 });
  const filas = k.locator("tbody tr");
  await expect(filas).toHaveCount(2);
  // Saldo en unidades y costo promedio tras cada compra: 10 a 1.000 y luego 40 a 1.750.
  const saldos = await filas.evaluateAll((trs) => trs.map((tr) => { const t = tr.querySelectorAll("td"); return `${t[t.length - 3]!.innerText} a ${t[t.length - 1]!.innerText}`; }));
  expect([...saldos].sort()).toEqual(["10 a 1.000", "40 a 1.750"]);

  // El saldo de la cuenta Existencias (mayor) es el mismo valor total: 82.000.
  await verPanel(page, "/configuracion/plan-cuentas", "inventario");
  const p = pantalla(page);
  await p.getByRole("button", { name: "Expandir todo" }).click({ timeout: 40_000 });
  const m = await p.getByTitle("Ver detalle de movimientos de 1.1.5").getAttribute("href");
  await verPanel(page, m!.replace(/^\/panel\/[^/]+/, "").replace(/\?.*$/, ""), "inventario");
  const g = pantalla(page);
  await expect(g.getByText("Saldo final", { exact: true }).locator("xpath=following-sibling::*[1]")).toHaveText("82.000", { timeout: 40_000 });
});

test("I6: una cuenta de orden como contrapartida de un ajuste se rechaza", async ({ page }) => {
  const { f, d } = await nuevoAjuste(page, { clase: "entradas", concepto: "Otro", producto: "Válvula", cantidad: "1", costo: "500", cuenta: "6.1" });
  await d.getByRole("button", { name: "Registrar entrada" }).click();
  await expect(d.getByRole("alert")).toContainText(/orden/i, { timeout: 20_000 });
  await expect(f.getByText(/Entrada .* registrada/)).toHaveCount(0);
});
