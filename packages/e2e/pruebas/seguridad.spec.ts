import { expect, test, type Page } from "@playwright/test";
import { ingresar, pantalla, semilla, verPanel } from "./ayudas";

// Permisos por empresa y varias firmas. Los usuarios (lector, gestor, multi, adminb, superadmin) y la
// segunda firma salen de la siembra. Los casos van en orden: S2 le da un permiso al lector y S8 le quita el acceso.
test.describe.configure({ mode: "serial" });

const noExiste = (page: Page) => page.getByRole("heading", { name: "404" });

test("S1: un perfil propio solo ve y hace lo que su perfil permite", async ({ page }) => {
  await ingresar(page, "lector");
  await page.waitForURL(/\/(entrar|panel)\//, { timeout: 45_000 });
  await verPanel(page, "/contabilidad/asientos");
  await expect(pantalla(page).getByText("Libro diario")).toBeVisible({ timeout: 40_000 });
  await verPanel(page, "/informes/balance");
  await expect(pantalla(page).getByText("Balance de 8 columnas")).toBeVisible({ timeout: 40_000 });
  // Lo que su perfil no incluye no existe para él: crear asientos, ventas y administrar usuarios.
  for (const ruta of ["/contabilidad/asientos/nuevo", "/ventas/facturas", "/configuracion/usuarios"]) {
    await verPanel(page, ruta);
    await expect(noExiste(page), ruta).toBeVisible({ timeout: 40_000 });
  }
});

test("S2: quien administra usuarios solo da lo que tiene y el cambio rige de inmediato en la sesión abierta del otro", async ({ page, browser }) => {
  // La persona ya tiene su sesión abierta: no puede crear asientos.
  await ingresar(page, "lector");
  await verPanel(page, "/contabilidad/asientos/nuevo");
  await expect(noExiste(page)).toBeVisible({ timeout: 40_000 });

  const contextoGestor = await browser.newContext();
  const g = await contextoGestor.newPage();
  await ingresar(g, "gestor");
  await verPanel(g, "/configuracion/usuarios");
  const f = pantalla(g);
  await expect(f.getByRole("heading", { name: "Usuarios" })).toBeVisible({ timeout: 40_000 });
  const fila = (nombre: string) => f.locator("tr", { hasText: nombre });
  // Uno mismo y quien tiene más permisos que uno no se tocan.
  await expect(fila("Gestor E2E")).toContainText("Tú");
  await expect(fila("Gestor E2E").getByRole("button")).toHaveCount(0);
  await expect(fila("Contador E2E")).toContainText("Tiene permisos que tú no tienes");
  await expect(fila("Contador E2E").getByRole("button")).toHaveCount(0);

  // Al lector sí le puede ajustar el acceso, pero solo con permisos que él mismo tiene.
  await fila("Lector E2E").getByRole("button", { name: "Editar acceso" }).click();
  await f.getByRole("combobox").first().click();
  await expect(f.getByRole("option", { name: "Lector de asientos E2E" })).toBeVisible();
  await expect(f.getByRole("option", { name: "Contador", exact: true })).toHaveCount(0); // un perfil con más permisos que los suyos no se ofrece
  await f.getByRole("option", { name: "Lector de asientos E2E" }).click();
  await f.getByLabel(/Ajustar permisos sueltos/).check();
  const asientos = f.locator("li", { hasText: "Asientos" }).first();
  await expect(asientos.getByLabel("Anular")).toBeDisabled(); // el gestor no puede anular asientos
  await expect(asientos.getByLabel("Crear")).toBeEnabled();
  await asientos.getByLabel("Crear").check();
  await f.getByRole("button", { name: "Guardar acceso" }).click();
  await expect(fila("Lector E2E")).toContainText("1 ajuste", { timeout: 20_000 });
  await contextoGestor.close();

  // Sin volver a iniciar sesión, la misma sesión de la persona ya puede crear asientos... y nada más.
  await verPanel(page, "/contabilidad/asientos/nuevo");
  await expect(pantalla(page).getByText("Totales")).toBeVisible({ timeout: 40_000 });
  await verPanel(page, "/contabilidad/asientos");
  await expect(pantalla(page).getByText("Libro diario")).toBeVisible({ timeout: 40_000 });
  await verPanel(page, "/ventas/facturas");
  await expect(noExiste(page)).toBeVisible({ timeout: 40_000 });
});

test("S4: el administrador crea un perfil, invita a una persona, ella activa su cuenta y entra solo a lo que el perfil permite", async ({ page }) => {
  const sufijo = Date.now().toString().slice(-7);
  const perfil = `Facturador E2E ${sufijo}`;
  const email = `nuevo.${sufijo}@e2e.local`;
  const clave = "Prueba-e2e-2026";

  await ingresar(page, "admin");
  // El perfil: puede crear documentos de venta (y por dependencia verlos), nada más.
  await page.goto("/admin/perfiles");
  await page.getByRole("button", { name: "+ Nuevo perfil" }).click({ timeout: 40_000 });
  await page.locator("#perfil-nombre").fill(perfil);
  const ventas = page.locator("li", { hasText: "Documentos de venta" });
  await ventas.getByLabel("Crear").check();
  await expect(ventas.getByLabel("Ver")).toBeChecked(); // marcar crear arrastra ver
  await expect(page.getByText(/\d+ permisos marcados/)).toBeVisible();
  await page.getByRole("button", { name: "Guardar perfil" }).click();
  await expect(page.getByText(perfil)).toBeVisible({ timeout: 20_000 });

  // La invitación: una empresa y ese perfil; no se envía correo, se entrega un link.
  await page.goto("/admin/usuarios");
  await page.locator("#nombre").fill("Facturador Nuevo");
  await page.locator("#email").fill(email);
  await page.getByRole("button", { name: "Agregar empresa" }).click({ timeout: 40_000 });
  await page.getByRole("combobox").nth(0).click();
  await page.getByRole("option", { name: "Empresa E2E", exact: true }).click();
  await page.getByRole("combobox").nth(1).click();
  await page.getByRole("option", { name: perfil }).click();
  await page.getByRole("button", { name: "Invitar", exact: true }).click();
  const link = page.locator("code").filter({ hasText: "/activar/" });
  await expect(link).toBeVisible({ timeout: 20_000 });
  const url = (await link.innerText()).trim();

  // La persona activa su cuenta con el link y entra directo a su empresa.
  await page.context().clearCookies();
  await page.goto(url);
  await page.locator("#password").fill(clave);
  await page.locator("#confirmarPassword").fill(clave);
  await page.getByRole("button", { name: "Definir contraseña" }).click();
  await page.waitForURL(/\/login/, { timeout: 30_000 });
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Contraseña", { exact: true }).fill(clave);
  await page.getByRole("button", { name: /iniciar sesión|ingresar|entrar/i }).click();
  await page.waitForURL(new RegExp(`/(entrar|panel)/${semilla().empresaId}`), { timeout: 45_000 });

  await verPanel(page, "/ventas/facturas");
  await expect(pantalla(page).getByText("Nueva factura").first()).toBeVisible({ timeout: 40_000 });
  for (const ruta of ["/contabilidad/asientos", "/compras/facturas"]) {
    await verPanel(page, ruta);
    await expect(noExiste(page), ruta).toBeVisible({ timeout: 40_000 });
  }
  // El link de activación ya se usó.
  await page.goto(url);
  await expect(page.getByText("Este link ya fue usado, expiró, o no existe")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("#password")).toHaveCount(0);
});

test("S5: cada firma ve solo sus empresas y no puede abrir las de la otra", async ({ page }) => {
  const s = semilla();
  // El administrador de la firma principal no ve la empresa de la otra firma, ni abriéndola por su dirección.
  await ingresar(page, "admin");
  await page.goto("/admin/empresas");
  await expect(page.getByText("Empresa E2E", { exact: true }).first()).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText("Empresa Firma B E2E")).toHaveCount(0);
  await page.goto(`/panel/${s.empresaBId}`);
  await expect(noExiste(page)).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText("Empresa Firma B E2E")).toHaveCount(0);
  await page.goto(`/entrar/${s.empresaBId}`);
  await expect(page).not.toHaveURL(new RegExp(`/panel/${s.empresaBId}`));
  await page.context().clearCookies();

  // Y al revés: el de la otra firma solo ve la suya.
  await ingresar(page, "adminb");
  await page.goto("/admin/empresas");
  await expect(page.getByText("Empresa Firma B E2E", { exact: true }).first()).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText("Empresa E2E", { exact: true })).toHaveCount(0);
  await page.goto("/admin/usuarios");
  await expect(page.getByText("Admin B E2E").first()).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText("Contador E2E")).toHaveCount(0);
  await page.goto(`/panel/${s.empresaId}`);
  await expect(noExiste(page)).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText("Empresa E2E", { exact: true })).toHaveCount(0);
});

test("S6: solo el superadmin ve las firmas de la plataforma", async ({ page }) => {
  await ingresar(page, "admin");
  await page.goto("/superadmin/firmas");
  await expect(page).toHaveURL(/\/admin\//, { timeout: 40_000 });
  await expect(page.getByText("Firma B E2E")).toHaveCount(0);
  await page.context().clearCookies();

  await ingresar(page, "superadmin");
  await page.goto("/superadmin/firmas");
  await expect(page.getByText("Firma B E2E").first()).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText("Firma E2E", { exact: true }).first()).toBeVisible();
});

test("S7: una persona con acceso a dos firmas elige empresa y solo ve lo de cada una", async ({ page }) => {
  const s = semilla();
  await ingresar(page, "multi");
  await page.goto("/mis-empresas?elegir");
  await expect(page.getByText("Empresa E2E", { exact: true })).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText("Empresa Firma B E2E")).toBeVisible();
  // En la empresa de la otra firma trabaja con el perfil que esa firma le dio.
  await page.goto(`/entrar/${s.empresaBId}`);
  await page.waitForURL(new RegExp(`/panel/${s.empresaBId}`), { timeout: 40_000 });
  await expect(page.getByText("Empresa Firma B E2E").first()).toBeVisible({ timeout: 40_000 });
  await page.goto(`/panel/${s.empresaBId}/contabilidad/asientos`);
  await expect(pantalla(page).getByText("Libro diario")).toBeVisible({ timeout: 40_000 });
  // Cambiar a la empresa de la primera firma también funciona, con su propia información.
  await page.goto(`/entrar/${s.empresaId}`);
  await page.waitForURL(new RegExp(`/panel/${s.empresaId}`), { timeout: 40_000 });
  await expect(page.getByText("Empresa E2E", { exact: true }).first()).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText("Empresa Firma B E2E")).toHaveCount(0);
});

test("S8: un perfil base no se edita y un perfil asignado no se elimina", async ({ page }) => {
  await ingresar(page, "admin");
  await page.goto("/admin/perfiles");
  const base = page.locator("li", { hasText: "Contador" }).filter({ hasText: "Base" }).first();
  await expect(base.getByRole("button", { name: "Ver permisos" })).toBeVisible({ timeout: 40_000 });
  await expect(base.getByRole("button", { name: "Editar" })).toHaveCount(0);
  await expect(base.getByRole("button", { name: "Eliminar" })).toHaveCount(0);
  // El perfil del lector tiene asignaciones: eliminarlo se rechaza y sigue en la lista.
  const lector = page.locator("li", { hasText: "Lector de asientos E2E" });
  await expect(lector).toContainText("1 asignación");
  await lector.getByRole("button", { name: "Eliminar" }).click();
  await page.getByRole("button", { name: "Eliminar", exact: true }).last().click();
  await expect(page.getByText(/El perfil está asignado a 1 usuario/)).toBeVisible({ timeout: 20_000 });
  await expect(lector).toBeVisible();
});

test("S9: al quitarle el acceso a una empresa, la persona la pierde de inmediato", async ({ page, browser }) => {
  await ingresar(page, "lector");
  await verPanel(page, "/contabilidad/asientos");
  await expect(pantalla(page).getByText("Libro diario")).toBeVisible({ timeout: 40_000 });

  const contextoGestor = await browser.newContext();
  const g = await contextoGestor.newPage();
  await ingresar(g, "gestor");
  await verPanel(g, "/configuracion/usuarios");
  const f = pantalla(g);
  const fila = f.locator("tr", { hasText: "Lector E2E" });
  await fila.getByRole("button", { name: "Quitar" }).click({ timeout: 40_000 });
  await f.getByRole("button", { name: "Quitar acceso" }).click();
  await expect(f.locator("tr", { hasText: "Lector E2E" })).toHaveCount(0, { timeout: 20_000 });
  await contextoGestor.close();

  await verPanel(page, "/contabilidad/asientos");
  await expect(pantalla(page).getByText("Libro diario")).toHaveCount(0);
});
