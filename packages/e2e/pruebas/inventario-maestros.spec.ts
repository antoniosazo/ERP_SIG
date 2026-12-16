import { expect, test } from "@playwright/test";
import { ingresar, pantalla, verPanel } from "./ayudas";

// Empresa propia, con la Bodega 2 con 10 Bombas y el almacén principal vacío.
// Las pruebas van en orden: cada una parte de lo que dejó la anterior.
test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ page }) => {
  await ingresar(page, "contador");
});

async function abrirAlmacenes(page: Parameters<typeof verPanel>[0]) {
  await verPanel(page, "/inventario/almacenes", "maestrosinv");
  const f = pantalla(page);
  await expect(f.getByRole("button", { name: "Nuevo almacén" })).toBeVisible({ timeout: 40_000 });
  return f;
}

const filaDe = (f: ReturnType<typeof pantalla>, codigo: string) => f.locator("tr", { has: f.getByRole("cell", { name: codigo, exact: true }) });

/** Abre «Editar» de una fila; el primer clic puede perderse si la página aún no se hidrató. */
async function editar(f: ReturnType<typeof pantalla>, codigo: string) {
  await expect(async () => {
    await filaDe(f, codigo).getByRole("button", { name: "Editar" }).click();
    await expect(f.getByRole("dialog")).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  return f.getByRole("dialog");
}

async function guardar(f: ReturnType<typeof pantalla>, texto: "Crear" | "Guardar") {
  await f.getByRole("dialog").getByRole("button", { name: texto, exact: true }).click();
}

test("AL1: un almacén nuevo aparece en la lista y un código repetido se rechaza", async ({ page }) => {
  const f = await abrirAlmacenes(page);
  await expect(async () => {
    await f.getByRole("button", { name: "Nuevo almacén" }).click();
    await expect(f.getByRole("dialog")).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  let d = f.getByRole("dialog");
  await d.getByLabel("Código").fill("B3");
  await d.getByLabel("Nombre").fill("Bodega 3");
  await d.getByLabel("Comuna").fill("Maipú");
  await d.getByLabel("Encargado").fill("Rosa Pérez");
  await guardar(f, "Crear");
  await expect(f.getByText("Almacén creado")).toBeVisible({ timeout: 20_000 });
  const b3 = filaDe(f, "B3");
  await expect(b3).toContainText("Bodega 3");
  await expect(b3).toContainText("Maipú");
  await expect(b3).toContainText("Rosa Pérez");
  await expect(b3).toContainText("Activo");

  // Otro almacén con el mismo código se rechaza y no se crea.
  await f.getByRole("button", { name: "Nuevo almacén" }).click();
  d = f.getByRole("dialog");
  await d.getByLabel("Código").fill("B3");
  await d.getByLabel("Nombre").fill("Repetida");
  await guardar(f, "Crear");
  await expect(f.getByText("Ya existe un almacén con ese código en esta empresa.")).toBeVisible({ timeout: 20_000 });
  await d.getByRole("button", { name: "Cancelar" }).click();
  await expect(f.getByText("Repetida")).toHaveCount(0);
});

test("AL2: código y nombre son obligatorios", async ({ page }) => {
  const f = await abrirAlmacenes(page);
  await expect(async () => {
    await f.getByRole("button", { name: "Nuevo almacén" }).click();
    await expect(f.getByRole("dialog")).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await guardar(f, "Crear");
  await expect(f.getByText("Código requerido")).toBeVisible();
  await expect(f.getByText("Nombre requerido")).toBeVisible();
});

test("AL3: un almacén con stock no se puede desactivar y uno vacío sí", async ({ page }) => {
  const f = await abrirAlmacenes(page);
  // La Bodega 2 tiene 10 Bombas.
  let d = await editar(f, "B2");
  await d.getByLabel("Estado").click();
  await f.getByRole("option", { name: "Inactivo", exact: true }).click();
  await guardar(f, "Guardar");
  await expect(f.getByText(/No se puede desactivar: el almacén todavía tiene stock/)).toBeVisible({ timeout: 20_000 });
  await d.getByRole("button", { name: "Cancelar" }).click();
  await expect(filaDe(f, "B2")).toContainText("Activo");

  // La Bodega 3 no tiene movimientos.
  d = await editar(f, "B3");
  await d.getByLabel("Estado").click();
  await f.getByRole("option", { name: "Inactivo", exact: true }).click();
  await guardar(f, "Guardar");
  await expect(f.getByText("Almacén actualizado")).toBeVisible({ timeout: 20_000 });
  await expect(filaDe(f, "B3")).toContainText("Inactivo");
});

test("AL4: un almacén inactivo no se ofrece en un traslado", async ({ page }) => {
  await verPanel(page, "/inventario/traslados", "maestrosinv");
  const f = pantalla(page);
  await expect(async () => {
    await f.getByRole("button", { name: "Nuevo traslado" }).click();
    await expect(f.getByRole("dialog")).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 40_000 });
  const d = f.getByRole("dialog");
  await d.locator("#tr-destino").click();
  await expect(f.getByRole("option", { name: /B2/ })).toBeVisible();
  await expect(f.getByRole("option", { name: /B3/ })).toHaveCount(0);
});

test("AL5: el principal no se puede quitar y marcar otro lo traspasa", async ({ page }) => {
  const f = await abrirAlmacenes(page);
  await expect(filaDe(f, "PRINCIPAL")).toContainText("Principal");
  // En el principal no hay casilla para desmarcarlo.
  let d = await editar(f, "PRINCIPAL");
  await expect(d.getByText("Es el almacén principal. Para cambiarlo, marca otro como principal.")).toBeVisible();
  await d.getByRole("button", { name: "Cancelar" }).click();
  // La Bodega 2 pasa a ser la principal y el anterior deja de serlo.
  d = await editar(f, "B2");
  await d.getByLabel("Almacén principal").check();
  await guardar(f, "Guardar");
  await expect(f.getByText("Almacén actualizado")).toBeVisible({ timeout: 20_000 });
  await expect(filaDe(f, "B2")).toContainText("Principal");
  await expect(filaDe(f, "PRINCIPAL")).not.toContainText("Principal");
});

test("AL6: filtrar las existencias por almacén muestra solo lo de ese almacén", async ({ page }) => {
  await verPanel(page, "/inventario/stock", "maestrosinv");
  const f = pantalla(page);
  await f.getByText(/^Grupo \(\d+\)/).click({ timeout: 40_000 });
  const bomba = f.locator("tr", { hasText: "Bomba" });
  await expect(bomba).toContainText("B2 10");
  await f.getByRole("combobox", { name: "Almacén" }).click();
  await f.getByRole("option", { name: /PRINCIPAL/ }).click();
  // El almacén principal no tiene stock: la Bomba no aparece.
  await expect(f.locator("tr", { hasText: "Bomba" })).toHaveCount(0);
  await f.getByRole("combobox", { name: "Almacén" }).click();
  await f.getByRole("option", { name: /B2/ }).click();
  // El grupo se mantiene como estaba: se abre solo si hace falta.
  if (!(await f.locator("tr", { hasText: "Bomba" }).count())) await f.getByText(/^Grupo \(\d+\)/).click();
  await expect(f.locator("tr", { hasText: "Bomba" }).locator("td").nth(-3)).toHaveText("10");
  await expect(f.locator("tr", { hasText: "Bomba" }).locator("td").nth(-1)).toHaveText("10.000");
});

async function abrirProductos(page: Parameters<typeof verPanel>[0]) {
  await verPanel(page, "/inventario/productos", "maestrosinv");
  const f = pantalla(page);
  await expect(f.getByRole("button", { name: "Nuevo producto" })).toBeVisible({ timeout: 40_000 });
  return f;
}

test("PR1: un producto nuevo recibe su código solo y queda activo en su grupo", async ({ page }) => {
  const f = await abrirProductos(page);
  await expect(async () => {
    await f.getByRole("button", { name: "Nuevo producto" }).click();
    await expect(f.getByRole("dialog")).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  const d = f.getByRole("dialog");
  await d.getByLabel("Nombre").fill("Tubo");
  await d.getByLabel("Se compra").check();
  await d.getByLabel(/Es de inventario/).check();
  await d.getByLabel("Peso por unidad (kg)").fill("2");
  await d.getByRole("button", { name: "Crear", exact: true }).click();
  await expect(f.getByText("Producto creado")).toBeVisible({ timeout: 20_000 });
  await f.getByText(/^Grupo \(\d+\)/).click();
  const fila = f.locator("tr", { hasText: "Tubo" });
  await expect(fila).toContainText("Inventario");
  await expect(fila).toContainText("Compra");
  await expect(fila).toContainText("Activo");
  // El código se asignó solo y no está vacío.
  expect((await fila.locator("td").first().innerText()).trim()).not.toBe("");
});

test("PR2: el nombre es obligatorio y un servicio no es de inventario", async ({ page }) => {
  const f = await abrirProductos(page);
  await expect(async () => {
    await f.getByRole("button", { name: "Nuevo producto" }).click();
    await expect(f.getByRole("dialog")).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  const d = f.getByRole("dialog");
  await d.getByRole("button", { name: "Crear", exact: true }).click();
  await expect(d.getByText("Nombre requerido")).toBeVisible();
  // Al elegir «Servicio» la casilla de inventario se bloquea.
  await d.getByRole("combobox").nth(1).click();
  await f.getByRole("option", { name: "Servicio", exact: true }).click();
  await expect(d.getByLabel(/Es de inventario/)).toBeDisabled();
  await expect(d.getByText("(no aplica a servicios)")).toBeVisible();
});

test("PR3: un producto inactivo se marca y no se ofrece en un ajuste de stock", async ({ page }) => {
  let f = await abrirProductos(page);
  await f.getByText(/^Grupo \(\d+\)/).click();
  await expect(async () => {
    await f.locator("tr", { hasText: "Tubo" }).getByRole("button", { name: "Editar" }).click();
    await expect(f.getByRole("dialog")).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  let d = f.getByRole("dialog");
  await d.getByRole("combobox").filter({ hasText: "Activo" }).click();
  await f.getByRole("option", { name: "Inactivo", exact: true }).click();
  await d.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(f.getByText("Producto actualizado")).toBeVisible({ timeout: 20_000 });
  await expect(f.locator("tr", { hasText: "Tubo" })).toContainText("Inactivo");

  await verPanel(page, "/inventario/entradas", "maestrosinv");
  f = pantalla(page);
  await expect(async () => {
    await f.getByRole("button", { name: "Nueva entrada" }).click();
    await expect(f.getByRole("dialog")).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 40_000 });
  d = f.getByRole("dialog");
  await d.getByRole("button", { name: "Producto" }).first().click();
  // Un producto activo sí aparece con la misma búsqueda, así que la lista sí se abrió.
  await d.getByRole("textbox", { name: "Producto" }).first().fill("Bomba");
  await expect(f.locator("li", { hasText: "Bomba" })).toBeVisible();
  await d.getByRole("textbox", { name: "Producto" }).first().fill("Tubo");
  await expect(f.locator("li", { hasText: "Tubo" })).toHaveCount(0);
});
