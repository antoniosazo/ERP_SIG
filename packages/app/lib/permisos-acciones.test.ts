import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { PERMISOS, PERMISOS_PERFIL_BASE, ROL, ROLES_CONFIG_PLAN_CUENTAS, ROLES_FINANZAS, esPermiso } from "@erp/shared";
import { PERMISO_DE_ACCION } from "./permisos-acciones";

const DIR_ACCIONES = path.join(import.meta.dirname, "actions");

/** Lee de las Server Actions qué roles exige hoy cada una (`requireRolEnEmpresa(empresaId, [...])`). */
function rolesActuales(): Map<string, string[][]> {
  const conocidas: Record<string, string[]> = { ROLES_FINANZAS, ROLES_CONFIG_PLAN_CUENTAS };
  const resultado = new Map<string, string[][]>();
  for (const archivo of readdirSync(DIR_ACCIONES).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))) {
    const codigo = readFileSync(path.join(DIR_ACCIONES, archivo), "utf8");
    const locales = new Map<string, string>();
    for (const m of codigo.matchAll(/^const (ROLES\w*) = ([^;]+);/gm)) locales.set(m[1]!, m[2]!.trim());
    for (const trozo of codigo.split(/^(?=export async function )/m)) {
      const nombre = /^export async function (\w+)/.exec(trozo)?.[1];
      if (!nombre) continue;
      for (const llamada of trozo.matchAll(/requireRolEnEmpresa\(\s*[^,]+,\s*([^)]*?)\)\s*;/g)) {
        let expr = llamada[1]!.replace(/\s+/g, " ").replace(/,\s*$/, "").trim();
        expr = locales.get(expr) ?? expr;
        // Un control condicional (`cond ? [...] : [...]`) aporta cada rama por separado.
        const ramas = expr.includes("?") ? expr.split(/[?:]/).slice(1) : [expr];
        for (const rama of ramas) {
          const r = rama.trim();
          const roles = conocidas[r] ?? [...r.matchAll(/"([^"]+)"/g)].map((x) => x[1]!);
          assert.ok(roles.length > 0, `No se pudo leer el control de ${nombre}: ${r}`);
          resultado.set(nombre, [...(resultado.get(nombre) ?? []), roles]);
        }
      }
    }
  }
  return resultado;
}

const actuales = rolesActuales();

test("todas las acciones con control de rol tienen su permiso, y no sobra ninguno", () => {
  assert.ok(actuales.size > 100, "el lector de acciones no encontró los controles");
  const sinPermiso = [...actuales.keys()].filter((a) => !(a in PERMISO_DE_ACCION));
  const sobrantes = Object.keys(PERMISO_DE_ACCION).filter((a) => !actuales.has(a));
  assert.deepEqual(sinPermiso, [], "acciones sin permiso asignado");
  assert.deepEqual(sobrantes, [], "permisos de acciones que ya no existen");
});

test("los perfiles base dan exactamente el acceso de los roles actuales", () => {
  for (const [accion, controles] of actuales) {
    // cambiarEstadoPeriodoAction: `esReapertura ? [reabrir] : [gestionar]`, en el orden del código.
    const permisos = accion === "cambiarEstadoPeriodoAction"
      ? ["contabilidad.periodos.reabrir", "contabilidad.periodos.gestionar"]
      : [PERMISO_DE_ACCION[accion]!];
    assert.equal(permisos.length, controles.length, `${accion}: controles distintos de permisos`);
    permisos.forEach((permiso, i) => {
      for (const rol of ROL) {
        const antes = controles[i]!.includes(rol);
        const ahora = PERMISOS_PERFIL_BASE[rol].includes(permiso as never);
        assert.equal(ahora, antes, `${accion} (${permiso}) para ${rol}: antes ${antes}, ahora ${ahora}`);
      }
    });
  }
});

test("el catálogo no repite permisos y todo permiso mapeado existe", () => {
  assert.equal(new Set(PERMISOS).size, PERMISOS.length);
  for (const p of Object.values(PERMISO_DE_ACCION)) assert.ok(esPermiso(p), p);
});

test("el Asistente solo mira: ningún permiso de escritura ni la auditoría", () => {
  for (const p of PERMISOS_PERFIL_BASE.Asistente) assert.ok(p.endsWith(".ver"), p);
  assert.ok(!PERMISOS_PERFIL_BASE.Asistente.includes("config.auditoria.ver"));
  assert.equal(PERMISOS_PERFIL_BASE.Administrador.length, PERMISOS.length);
});
