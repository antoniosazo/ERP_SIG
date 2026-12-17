import { expect, test, type Page } from "@playwright/test";
import { ingresar, pantalla, verPanel } from "./ayudas";

// La descarga real desde el SII necesita las claves de una empresa y no se prueba aquí: los documentos ya
// están en la bandeja (se siembran) y se prueba lo que hace la persona con ellos. Las pruebas van en orden.
test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ page }) => {
  await ingresar(page, "contador");
});

type Marco = ReturnType<typeof pantalla>;

async function abrir(page: Page, origen: "compras" | "ventas", empresa: "sii" | "siisin" = "sii", estado = "") {
  await verPanel(page, `/${origen}/bandeja-sii${estado ? `?estado=${estado}` : ""}`, empresa);
  return pantalla(page);
}

const fila = (f: Marco, folio: string) => f.locator("tr", { has: f.getByLabel(`Seleccionar folio ${folio}`) });

test("SI1: la bandeja de compras muestra lo descargado con su proveedor y sus montos, y el documento se puede ver", async ({ page }) => {
  const f = await abrir(page, "compras");
  for (const folio of ["5001", "5002", "5003", "5004"]) await expect(fila(f, folio)).toBeVisible({ timeout: 40_000 });
  await expect(fila(f, "5001")).toContainText("Proveedor SII SA");
  // Neto, IVA y total del documento.
  await expect(fila(f, "5001")).toContainText("100.000");
  await expect(fila(f, "5001")).toContainText("19.000");
  await expect(fila(f, "5001")).toContainText("119.000");
  // La factura exenta no lleva IVA.
  await expect(fila(f, "5002").locator("td").nth(-2)).toHaveText("0");
  // Una venta no aparece en la bandeja de compras.
  await expect(f.getByLabel("Seleccionar folio 7001")).toHaveCount(0);

  await fila(f, "5001").locator("td").nth(1).click();
  await expect(f.getByRole("dialog")).toContainText("Asesoría tributaria", { timeout: 20_000 });
  await expect(f.getByRole("dialog")).toContainText("Proveedor SII SA");
});

test("SI2: cargar una factura de compra la contabiliza y pasa a Cargados", async ({ page }) => {
  const f = await abrir(page, "compras");
  await f.getByLabel("Seleccionar folio 5001").check({ timeout: 40_000 });
  await f.getByRole("button", { name: "Cargar seleccionados (1)" }).click();
  await expect(f.getByText("1 documento(s) cargado(s): las facturas quedan contabilizadas.")).toBeVisible({ timeout: 40_000 });
  await expect(f.getByLabel("Seleccionar folio 5001")).toHaveCount(0, { timeout: 20_000 });

  const cargados = await abrir(page, "compras", "sii", "cargado");
  await expect(cargados.locator("tr", { hasText: "5001" })).toContainText("119.000", { timeout: 40_000 });

  // Quedó como factura de compra contabilizada, con el IVA y la deuda con el proveedor.
  await verPanel(page, "/compras/facturas", "sii");
  const lista = pantalla(page);
  await expect(lista.locator("tr", { hasText: "5001" })).toContainText("Proveedor SII SA", { timeout: 40_000 });
  await expect(lista.locator("tr", { hasText: "5001" })).not.toContainText(/borrador/i);
  await expect(lista.locator("tr", { hasText: "119.000" }).first()).toBeVisible();
});

test("SI3: una nota de crédito sin su factura contabilizada no se carga y queda con el motivo", async ({ page }) => {
  const f = await abrir(page, "compras");
  await f.getByLabel("Seleccionar folio 5004").check({ timeout: 40_000 });
  await f.getByRole("button", { name: "Cargar seleccionados (1)" }).click();
  await expect(f.getByText(/1 con error/)).toBeVisible({ timeout: 40_000 });
  await expect(fila(f, "5004")).toContainText("carga primero la factura referenciada", { timeout: 20_000 });
  await expect(fila(f, "5004")).toBeVisible();
});

test("SI4: lo descartado sale de la bandeja y se puede devolver", async ({ page }) => {
  let f = await abrir(page, "compras");
  await f.getByLabel("Seleccionar folio 5003").check({ timeout: 40_000 });
  await f.getByRole("button", { name: "Descartar" }).click();
  await expect(f.getByText("Descartado(s).")).toBeVisible({ timeout: 30_000 });
  await expect(f.getByLabel("Seleccionar folio 5003")).toHaveCount(0, { timeout: 20_000 });

  f = await abrir(page, "compras", "sii", "descartado");
  await expect(f.locator("tr", { hasText: "5003" })).toContainText("Proveedor SII SA", { timeout: 40_000 });
  await f.getByLabel("Seleccionar folio 5003").check({ timeout: 40_000 });
  await f.getByRole("button", { name: "Devolver a la bandeja (1)" }).click();
  await expect(f.getByText("Devuelto(s) a la bandeja.")).toBeVisible({ timeout: 30_000 });

  f = await abrir(page, "compras");
  await expect(fila(f, "5003")).toBeVisible({ timeout: 40_000 });
});

test("SI5: una venta de la bandeja se carga como factura de venta", async ({ page }) => {
  const f = await abrir(page, "ventas");
  await expect(fila(f, "7001")).toContainText("Cliente SII SA", { timeout: 40_000 });
  await expect(fila(f, "7001")).toContainText("238.000");
  await f.getByLabel("Seleccionar folio 7001").check();
  await f.getByRole("button", { name: "Cargar seleccionados (1)" }).click();
  await expect(f.getByText("1 documento(s) cargado(s): las facturas quedan contabilizadas.")).toBeVisible({ timeout: 40_000 });

  await verPanel(page, "/ventas/facturas", "sii");
  const venta = pantalla(page).locator("tr", { hasText: "7001" });
  await expect(venta).toContainText("Cliente SII SA", { timeout: 40_000 });
  await expect(venta).toContainText("238.000");
  await expect(venta).not.toContainText(/borrador/i);
});

test("SI6: sin la cuenta de gasto general, la compra no se carga y dice qué falta", async ({ page }) => {
  const f = await abrir(page, "compras", "siisin");
  await f.getByLabel("Seleccionar folio 6001").check({ timeout: 40_000 });
  await f.getByRole("button", { name: "Cargar seleccionados (1)" }).click();
  await expect(fila(f, "6001")).toContainText("Sin cuenta de gasto", { timeout: 40_000 });
  await expect(f.getByLabel("Seleccionar folio 6001")).toBeVisible();
});

test("SI7: sin conexión con el SII no se descarga, y las claves se guardan cifradas sin mostrarse", async ({ page }) => {
  const f = await abrir(page, "compras", "siisin");
  await f.getByRole("button", { name: "Descargar ahora" }).click({ timeout: 40_000 });
  await expect(f.getByText("Configura primero la conexión con el SII.")).toBeVisible({ timeout: 30_000 });

  await verPanel(page, "/configuracion/sii", "siisin");
  const c = pantalla(page);
  await expect(c.getByText("Clave Tributaria: —")).toBeVisible({ timeout: 40_000 });
  await expect(c.getByRole("button", { name: "Probar conexión" })).toBeDisabled();
  await c.getByLabel("RUT del contribuyente").fill("76161616-1");
  await c.getByLabel("Clave Tributaria").fill("clave-de-prueba");
  await c.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(c.getByText("Credenciales guardadas (cifradas).")).toBeVisible({ timeout: 30_000 });
  await expect(c.getByText("Clave Tributaria: configurada ✓")).toBeVisible({ timeout: 30_000 });
  // La clave nunca vuelve a la pantalla.
  await expect(c.getByLabel("Clave Tributaria")).toHaveValue("");
  await expect(c.locator("body")).not.toContainText("clave-de-prueba");
  // Y queda guardada: al volver a abrir la pantalla sigue configurada.
  await verPanel(page, "/configuracion/sii", "siisin");
  await expect(pantalla(page).getByText("Clave Tributaria: configurada ✓")).toBeVisible({ timeout: 40_000 });
});
