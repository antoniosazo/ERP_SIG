import { expect, test } from "@playwright/test";
import { ingresar, pantalla, verPanel } from "./ayudas";

type Marco = ReturnType<typeof pantalla>;
let folio = 100_000 + Math.floor(Math.random() * 800_000);

/** Abre la factura de compra, elige al proveedor y llena una línea de servicio (sin folio si se pide). */
async function nuevaCompra(page: Parameters<typeof verPanel>[0], o: { precio: string; impuesto: "IVA-CF" | "EXE"; sinFolio?: boolean; fecha?: string; ruta?: string }) {
  await verPanel(page, o.ruta ?? "/compras/facturas", "cobros");
  const f = pantalla(page);
  await f.getByRole("link", { name: /Nuev/ }).or(f.getByRole("button", { name: /Nuev/ })).first().click({ timeout: 40_000 });
  await f.getByText("Selecciona un proveedor").first().click();
  await f.locator("input:focus").fill("Prueba");
  await page.keyboard.press("Enter");
  await f.getByText("Artículo", { exact: true }).first().click();
  await f.locator("[role=option]", { hasText: "Servicio" }).click();
  if (!o.sinFolio && !o.ruta) await f.getByText("Folio SII *").locator("xpath=following::input[1]").fill(String(++folio));
  await f.getByText("Selecciona una cuenta").click();
  await f.locator("input:focus").fill("5.2.2");
  await page.keyboard.press("Enter");
  const linea = f.locator("tbody tr").first();
  await linea.locator("input").first().fill("Arriendo e2e");
  await linea.locator("input[type=number]").first().fill("1");
  await linea.locator("input[type=text]").first().fill(o.precio);
  await linea.locator("button").nth(1).click();
  await f.locator("[role=option]", { hasText: o.impuesto }).click();
  if (o.fecha) {
    // La fecha va al final (el formulario repone la de hoy mientras se hidrata) y el vencimiento la sigue.
    const campo = f.getByText("Fecha del documento").locator("xpath=following::input[1]");
    await campo.fill(o.fecha);
    await expect(campo).toHaveValue(o.fecha);
  }
  return f;
}

test.beforeEach(async ({ page }) => {
  await ingresar(page, "contador");
});

test("E1 y E2: factura de compra con IVA y folio obligatorio", async ({ page }) => {
  // E2: sin folio no se contabiliza.
  let f = await nuevaCompra(page, { precio: "50000", impuesto: "IVA-CF", sinFolio: true });
  await f.getByRole("button", { name: "Guardar y contabilizar" }).click();
  await expect(f.getByText(/Indica el folio SII/).first()).toBeVisible({ timeout: 20_000 });
  await expect(f.getByText("Contabilizado", { exact: true })).toHaveCount(0);

  // E1: con folio, debe Gasto 50.000 e IVA crédito 9.500, haber Proveedores 59.500.
  f = await nuevaCompra(page, { precio: "50000", impuesto: "IVA-CF" });
  await f.getByRole("button", { name: "Guardar y contabilizar" }).click();
  await expect(f.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  const href = await f.getByRole("link", { name: "Ver asiento contable completo" }).first().getAttribute("href");
  await page.goto(href!);
  const g = pantalla(page);
  await expect(g.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 40_000 });
  const celda = (cuenta: string, columna: "debe" | "haber") => g.locator("tr", { hasText: cuenta }).locator("td").nth(columna === "debe" ? -2 : -1);
  await expect(celda("5.2.2 Arriendo", "debe")).toHaveText("50.000");
  await expect(celda("1.1.3 IVA Crédito Fiscal", "debe")).toHaveText("9.500");
  await expect(celda("2.1.1 Proveedores Nacionales", "haber")).toHaveText("59.500");
  await expect(celda("Total", "debe")).toHaveText("59.500");
  await expect(celda("Total", "haber")).toHaveText("59.500");
});

test("E3: la nota de crédito de compra revierte gasto, IVA y proveedor", async ({ page }) => {
  let f = await nuevaCompra(page, { precio: "50000", impuesto: "IVA-CF" });
  const folioFactura = folio;
  await f.getByRole("button", { name: "Guardar y contabilizar" }).click();
  await expect(f.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 20_000 });

  await verPanel(page, "/compras/notas-credito", "cobros");
  f = pantalla(page);
  await f.getByText("Nuevo nota de crédito").click({ timeout: 40_000 });
  await f.getByText("Selecciona un proveedor").first().click();
  await f.locator("input:focus").fill("Prueba");
  await page.keyboard.press("Enter");
  await f.getByText("Artículo", { exact: true }).first().click();
  await f.locator("[role=option]", { hasText: "Servicio" }).click();
  await f.getByText("Folio SII *").locator("xpath=following::input[1]").fill(String(++folio));
  await f.getByText("Selecciona la factura").click();
  await f.locator("input:focus").fill(String(folioFactura));
  await page.keyboard.press("Enter");
  await f.getByText("Selecciona una cuenta").click();
  await f.locator("input:focus").fill("5.2.2");
  await page.keyboard.press("Enter");
  const linea = f.locator("tbody tr").first();
  await linea.locator("input").first().fill("Corrección e2e");
  await linea.locator("input[type=number]").first().fill("1");
  await linea.locator("input[type=text]").first().fill("50000");
  await linea.locator("button").nth(1).click();
  await f.locator("[role=option]", { hasText: "IVA-CF" }).click();
  await f.getByRole("button", { name: "Guardar y contabilizar" }).click();
  await expect(f.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  const href = await f.getByRole("link", { name: "Ver asiento contable completo" }).first().getAttribute("href");
  await page.goto(href!);
  const g = pantalla(page);
  await expect(g.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 40_000 });
  const celda = (cuenta: string, columna: "debe" | "haber") => g.locator("tr", { hasText: cuenta }).locator("td").nth(columna === "debe" ? -2 : -1);
  await expect(celda("2.1.1 Proveedores Nacionales", "debe")).toHaveText("59.500");
  await expect(celda("5.2.2 Arriendo", "haber")).toHaveText("50.000");
  await expect(celda("1.1.3 IVA Crédito Fiscal", "haber")).toHaveText("9.500");
  await expect(celda("Total", "debe")).toHaveText("59.500");
  await expect(celda("Total", "haber")).toHaveText("59.500");
});

test("F5: pagar la factura por transferencia la deja en cero", async ({ page }) => {
  // Una factura que queda abierta, para distinguir «cargó la lista» de «la lista está vacía».
  const abierta = await nuevaCompra(page, { precio: "1000", impuesto: "EXE" });
  await abierta.getByRole("button", { name: "Guardar y contabilizar" }).click();
  await expect(abierta.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  const f = await nuevaCompra(page, { precio: "50000", impuesto: "IVA-CF" });
  const folioFactura = folio;
  await f.getByRole("button", { name: "Guardar y contabilizar" }).click();
  await expect(f.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 20_000 });

  await verPanel(page, "/tesoreria/pagos-efectuados/nuevo", "cobros");
  const p = pantalla(page);
  await p.getByText("Selecciona un proveedor").first().click({ timeout: 40_000 });
  await p.getByText("Proveedor Prueba SA").click();
  const fila = (g: Marco) => g.locator("tr", { hasText: String(folioFactura) });
  await fila(p).locator("input[type=checkbox]").check();
  await p.getByText("Selecciona", { exact: true }).first().click();
  await p.getByRole("option", { name: "Transferencia" }).click();
  await p.getByRole("button", { name: "Registrar y contabilizar" }).click();
  await expect(p.getByText("Contabilizado", { exact: true })).toBeVisible({ timeout: 20_000 });
  const celda = (cuenta: string, columna: "debe" | "haber") => p.locator("table").last().locator("tr", { hasText: cuenta }).locator("td").nth(columna === "debe" ? -2 : -1);
  await expect(celda("PR-00001 Proveedor Prueba SA", "debe")).toHaveText("59.500");
  await expect(celda("Total", "debe")).toHaveText("59.500");
  await expect(celda("Total", "haber")).toHaveText("59.500");
  await expect(celda("1.1.1 — Caja y Bancos", "haber")).toHaveText("59.500");

  // La factura sale de lo pendiente (se espera a que cargue la lista con otra factura abierta).
  await verPanel(page, "/tesoreria/pagos-efectuados/nuevo", "cobros");
  const q = pantalla(page);
  await q.getByText("Selecciona un proveedor").first().click({ timeout: 40_000 });
  await q.getByText("Proveedor Prueba SA").click();
  await expect(q.locator("tr", { hasText: "1.000" }).first()).toBeVisible({ timeout: 20_000 });
  await expect(fila(q)).toHaveCount(0);
});

test("E5: una factura de compra vencida se marca y su saldo coincide con la cuenta del proveedor", async ({ page }) => {
  // Una factura exenta de 33.000 de octubre, con vencimiento ya pasado.
  const f = await nuevaCompra(page, { precio: "33000", impuesto: "EXE", fecha: "2026-10-01" });
  const folioVencida = folio;
  await f.getByRole("button", { name: "Guardar y contabilizar" }).click();
  await expect(f.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 20_000 });

  await verPanel(page, "/compras/facturas", "cobros");
  const lista = pantalla(page);
  const fila = lista.locator("tr", { hasText: String(folioVencida) });
  await expect(fila).toContainText("Vencida", { timeout: 40_000 });
  await expect(fila).toContainText("33.000");

  // La cuenta corriente del proveedor la marca vencida con el mismo saldo.
  await verPanel(page, "/maestros/terceros", "cobros");
  const t = pantalla(page);
  await t.getByText(/^Proveedor \(\d+\)$/).click({ timeout: 40_000 });
  const href = await t.locator("tr", { hasText: "Proveedor Prueba SA" }).getByTitle("Ver detalle de la cuenta").getAttribute("href");
  await verPanel(page, href!.replace(/^\/panel\/[^/]+/, ""), "cobros");
  const c = pantalla(page);
  const abierta = c.locator("tr", { hasText: String(folioVencida) }).first();
  await expect(abierta).toContainText("(vencido)", { timeout: 40_000 });
  await expect(abierta.locator("td").last()).toHaveText("33.000");
});

test("F10: un pago directo a una cuenta de gasto se contabiliza y una cuenta de orden se rechaza", async ({ page }) => {
  const abrir = async () => {
    await verPanel(page, "/tesoreria/pagos-efectuados/nuevo", "cobros");
    const f = pantalla(page);
    await f.getByRole("button", { name: "A cuentas contables" }).click({ timeout: 40_000 });
    return f;
  };
  const llenar = async (f: Marco, cuenta: string) => {
    await f.getByRole("button", { name: "Cuenta de la línea 1" }).click();
    await f.locator("input:focus").fill(cuenta);
    await f.locator("input:focus").press("Enter");
    await f.getByText("Monto", { exact: true }).first().locator("xpath=following::input[1]").fill("12000");
    await f.getByText("Selecciona", { exact: true }).first().click();
    await f.getByRole("option", { name: "Transferencia" }).click();
  };
  // Una cuenta de orden no se acepta como contrapartida de un pago.
  let f = await abrir();
  await llenar(f, "6.1");
  await f.getByRole("button", { name: "Registrar y contabilizar" }).click();
  await expect(f.getByText(/es de orden/).first()).toBeVisible({ timeout: 20_000 });
  await expect(f.getByText("Contabilizado", { exact: true })).toHaveCount(0);

  // Una cuenta de gasto sí: debe el gasto y haber el banco.
  f = await abrir();
  await llenar(f, "5.2.4");
  await f.getByRole("button", { name: "Registrar y contabilizar" }).click();
  await expect(f.getByText("Contabilizado", { exact: true })).toBeVisible({ timeout: 20_000 });
  const celda = (cuenta: string, columna: "debe" | "haber") => f.locator("table").last().locator("tr", { hasText: cuenta }).locator("td").nth(columna === "debe" ? -2 : -1);
  await expect(celda("5.2.4", "debe")).toHaveText("12.000");
  await expect(celda("1.1.1", "haber")).toHaveText("12.000");
});

test("E4: una orden de compra se trae a factura y queda atendida", async ({ page }) => {
  const f = await nuevaCompra(page, { precio: "45000", impuesto: "EXE", ruta: "/compras/pedidos" });
  await f.getByRole("button", { name: "Guardar y abrir" }).click();
  await expect(f.getByText("Abierto", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  const urlPedido = await f.locator("body").evaluate(() => location.pathname);

  await f.getByRole("button", { name: "Traer a factura" }).click();
  const dialogo = f.getByRole("dialog");
  await expect(dialogo.getByText("Tipo de documento (SII)")).toBeVisible();
  await f.getByPlaceholder("Selecciona el tipo").click();
  await f.locator("input:focus").fill("Factura Electrónica");
  await page.keyboard.press("Enter");
  await dialogo.getByRole("button", { name: "Crear factura de compra" }).click();
  // La factura nace con la línea de la orden.
  await expect(f.locator("tbody tr").first().locator("input").first()).toHaveValue("Arriendo e2e", { timeout: 30_000 });
  await expect(f.locator("tbody tr").first().locator("input[type=text]").first()).toHaveValue("45.000");
  await f.getByText("Folio SII *").locator("xpath=following::input[1]").fill(String(++folio));
  await f.getByRole("button", { name: "Guardar y contabilizar" }).click();
  await expect(f.getByText("Contabilizado", { exact: true }).first()).toBeVisible({ timeout: 20_000 });

  // La orden quedó atendida: ya no ofrece traer lo facturado.
  await page.goto(urlPedido);
  const g = pantalla(page);
  await expect(g.getByText("Cerrado", { exact: true }).first()).toBeVisible({ timeout: 40_000 });
  await expect(g.getByRole("button", { name: "Traer a factura" })).toHaveCount(0);
});
