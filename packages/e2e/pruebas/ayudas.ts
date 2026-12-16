import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page } from "@playwright/test";

export const semilla = (): { password: string; empresaId: string; cierreId: string; cobrosId: string; bancosId: string; sociosId: string; ifrsId: string; inventarioId: string; activosId: string; monedaId: string; cargaId: string; saldosId: string; importacionesId: string; cierreAfId: string; maestrosInvId: string; ventasInvId: string; comexId: string; anticiposId: string; comprasUsdId: string; devolucionesId: string; retornoId: string; empresaBId: string; adminb: string; superadmin: string; lector: string; gestor: string; multi: string; admin: string; contador: string; asistente: string } =>
  JSON.parse(readFileSync(path.resolve(import.meta.dirname, "../.semilla.json"), "utf8"));

export async function ingresar(page: Page, quien: "admin" | "contador" | "asistente" | "adminb" | "superadmin" | "lector" | "gestor" | "multi") {
  const s = semilla();
  await page.goto("/login");
  await page.getByLabel("Email").fill(s[quien]);
  await page.getByLabel("Contraseña", { exact: true }).fill(s.password);
  await page.getByRole("button", { name: /iniciar sesión|ingresar|entrar/i }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 45_000 });
}

export const verPanel = async (page: Page, ruta = "", empresa: "principal" | "cierre" | "cobros" | "bancos" | "socios" | "ifrs" | "inventario" | "activos" | "moneda" | "carga" | "saldos" | "importaciones" | "cierreaf" | "maestrosinv" | "ventasinv" | "comex" | "anticipos" | "comprasusd" | "devoluciones" | "retorno" = "principal") => {
  const s = semilla();
  await page.goto(`/panel/${{ principal: s.empresaId, cierre: s.cierreId, cobros: s.cobrosId, bancos: s.bancosId, socios: s.sociosId, ifrs: s.ifrsId, inventario: s.inventarioId, activos: s.activosId, moneda: s.monedaId, carga: s.cargaId, saldos: s.saldosId, importaciones: s.importacionesId, cierreaf: s.cierreAfId, maestrosinv: s.maestrosInvId, ventasinv: s.ventasInvId, comex: s.comexId, anticipos: s.anticiposId, comprasusd: s.comprasUsdId, devoluciones: s.devolucionesId, retorno: s.retornoId }[empresa]}${ruta}`);
  await expect(page.locator("body")).not.toContainText("Application error");
};

/** El panel abre cada pantalla dentro de una pestaña (iframe): el contenido se busca ahí. */
export const pantalla = (page: Page) => page.frameLocator("iframe:visible").first();
