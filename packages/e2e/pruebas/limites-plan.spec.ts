import { expect, test } from "@playwright/test";
import { ingresar, pantalla, semilla, tarjetaDeFirma, verPanel } from "./ayudas";

// La firma «Básica» permite 10 empresas y ya tiene las 10; sus consultas a Teo del mes (200) están agotadas.
test.describe.configure({ mode: "serial" });

test("P1: la firma ve cuánto lleva usado de su plan", async ({ page }) => {
  await ingresar(page, "adminbasica");
  await page.goto("/admin/firmas");
  await expect(page.getByText(/Condiciones del plan/)).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText("10 de 10", { exact: true })).toBeVisible();
  await expect(page.getByText("200 de 200", { exact: true })).toBeVisible();
});

test("P2: con las 10 empresas del plan Básico no se ofrece crear otra y se explica cómo seguir", async ({ page }) => {
  await ingresar(page, "adminbasica");
  await page.goto("/admin/empresas");
  await expect(page.getByText("10 de 10 empresas de tu plan. Para crear otra hay que cambiar de plan.")).toBeVisible({ timeout: 40_000 });
  await expect(page.getByRole("link", { name: "+ Nueva empresa" })).toHaveCount(0);
  await expect(page.getByText(/Empresa Básica \d+ E2E/)).toHaveCount(10);
  // Entrando por la dirección, tampoco abre el formulario de alta.
  await page.goto("/admin/empresas/nueva");
  await expect(page).toHaveURL(/\/admin\/empresas$/, { timeout: 40_000 });
});

test("P3: con el cupo mensual de Teo agotado, Teo avisa y no responde", async ({ page }) => {
  // Teo atiende de 7:00 a 24:00 hora de Chile: antes de eso el aviso es otro.
  const hora = Number(new Intl.DateTimeFormat("es-CL", { hour: "numeric", hour12: false, timeZone: "America/Santiago" }).format(new Date()));
  test.skip(hora < 7, "Teo no atiende de madrugada");
  const s = semilla();
  await ingresar(page, "adminbasica");
  await page.goto(`/panel/${s.empresaBasicaId}`);
  await page.getByRole("button", { name: "Abrir el chat de Teo" }).click({ timeout: 40_000, force: true });
  await expect(page.getByLabel("Tu pregunta")).toBeEnabled({ timeout: 20_000 });
  await page.getByLabel("Tu pregunta").fill("¿Cómo anulo una factura?");
  await page.getByRole("button", { name: "Enviar" }).click();
  await expect(page.getByText("Tu firma usó las 200 consultas de este mes que incluye su plan. Se renuevan el día 1.")).toBeVisible({ timeout: 30_000 });
});

test("P4: una firma con plan Profesional ve su propio límite", async ({ page }) => {
  await ingresar(page, "admin");
  await page.goto("/admin/empresas");
  await expect(page.getByText(/empresas de tu plan\./)).toContainText("de 30 empresas", { timeout: 40_000 });
});

test("P5: al pasar la firma a Profesional se puede crear otra empresa y el uso se actualiza", async ({ page }) => {
  await ingresar(page, "superadmin");
  await page.goto("/superadmin/firmas");
  const tarjeta = tarjetaDeFirma(page, semilla().firmaBasicaRut);
  await tarjeta.getByRole("button", { name: "Editar" }).click({ timeout: 40_000 });
  const dialogo = page.getByRole("dialog");
  await dialogo.getByLabel("Plan contratado").click();
  await page.getByRole("option", { name: "Profesional" }).click();
  await dialogo.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByText("Firma actualizada")).toBeVisible({ timeout: 40_000 });
  await page.context().clearCookies();

  await ingresar(page, "adminbasica");
  await page.goto("/admin/empresas");
  await expect(page.getByText("10 de 30 empresas de tu plan.")).toBeVisible({ timeout: 40_000 });
  await expect(page.getByRole("link", { name: "+ Nueva empresa" })).toBeVisible();
  await page.getByRole("link", { name: "+ Nueva empresa" }).click();
  await page.getByLabel("RUT", { exact: true }).fill("77.700.100-0", { timeout: 40_000 });
  await page.getByLabel("Razón social").fill("Empresa Número Once");
  await page.getByLabel("Giro").fill("Pruebas");
  await page.getByLabel("Régimen tributario").fill("General");
  await page.getByLabel("Fecha de inicio de actividades").fill("2026-01-01");
  await page.getByLabel("Moneda funcional").click();
  await page.getByRole("option").first().click();
  await page.getByLabel("Plantilla de plan de cuentas a clonar").click();
  await page.getByRole("option").first().click();
  await page.getByLabel("Fecha del primer periodo contable").fill("2026-01-01");
  await page.getByRole("button", { name: "Crear empresa e inicializar" }).click();
  await page.waitForURL(/\/admin\/empresas\/[0-9a-f-]{36}/, { timeout: 60_000 });
  await page.goto("/admin/empresas");
  await expect(page.getByText("11 de 30 empresas de tu plan.")).toBeVisible({ timeout: 40_000 });
});
