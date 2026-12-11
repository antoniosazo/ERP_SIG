import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  PERMISOS,
  PERMISOS_PERFIL_BASE,
  PERMISOS_SOLO_ADMINISTRADOR,
  PERMISOS_SOLO_PERFIL_PROPIO,
  completarPermisos,
  esPermiso,
  excepcionesPara,
  permisosEfectivos,
} from "@erp/shared";
import { PERMISO_DE_ACCION } from "./permisos-acciones";

const DIR_ACCIONES = path.join(import.meta.dirname, "actions");
const archivosAcciones = () => readdirSync(DIR_ACCIONES).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));

/** Lee de las Server Actions qué permisos exige cada una (`requirePermiso(empresaId, "…")`). */
function permisosEnCodigo(): Map<string, string[]> {
  const resultado = new Map<string, string[]>();
  for (const archivo of archivosAcciones()) {
    const codigo = readFileSync(path.join(DIR_ACCIONES, archivo), "utf8");
    for (const trozo of codigo.split(/^(?=export async function )/m)) {
      const nombre = /^export async function (\w+)/.exec(trozo)?.[1];
      if (!nombre) continue;
      for (const llamada of trozo.matchAll(/requirePermiso\(\s*[^,]+,\s*([^;]*?)\)\s*;/g)) {
        const permisos = [...llamada[1]!.matchAll(/"([^"]+)"/g)].map((x) => x[1]!);
        assert.ok(permisos.length > 0, `No se pudo leer el permiso de ${nombre}: ${llamada[1]}`);
        resultado.set(nombre, [...(resultado.get(nombre) ?? []), ...permisos]);
      }
    }
  }
  return resultado;
}

const enCodigo = permisosEnCodigo();

test("ninguna acción quedó con el control por rol", () => {
  for (const archivo of archivosAcciones()) {
    assert.ok(!readFileSync(path.join(DIR_ACCIONES, archivo), "utf8").includes("requireRolEnEmpresa"), archivo);
  }
});

test("cada acción exige el permiso que le asigna el mapa, y el mapa no tiene sobrantes", () => {
  assert.ok(enCodigo.size > 100, "el lector de acciones no encontró los controles");
  for (const [accion, permisos] of enCodigo) {
    const esperado = accion === "cambiarEstadoPeriodoAction"
      ? ["contabilidad.periodos.reabrir", "contabilidad.periodos.gestionar"]
      : [PERMISO_DE_ACCION[accion]];
    assert.deepEqual(permisos, esperado, accion);
  }
  const sobrantes = Object.keys(PERMISO_DE_ACCION).filter((a) => !enCodigo.has(a));
  assert.deepEqual(sobrantes, [], "permisos de acciones que ya no existen");
});

/**
 * Antes de los perfiles, todas estas acciones exigían Administrador o Contador, y unas pocas solo
 * Administrador (`PERMISOS_SOLO_ADMINISTRADOR`, que incluye la reapertura de períodos). Los
 * perfiles base deben conservar ese acceso exacto.
 */
test("los perfiles base conservan el acceso que daban los roles", () => {
  const usados = new Set([...enCodigo.values()].flat());
  for (const permiso of usados) {
    const soloAdmin = PERMISOS_SOLO_ADMINISTRADOR.includes(permiso as never);
    assert.ok(PERMISOS_PERFIL_BASE.Administrador.includes(permiso as never), `Administrador: ${permiso}`);
    assert.equal(PERMISOS_PERFIL_BASE.Contador.includes(permiso as never), !soloAdmin, `Contador: ${permiso}`);
    assert.ok(!PERMISOS_PERFIL_BASE.Asistente.includes(permiso as never), `Asistente: ${permiso}`);
  }
});

test("el catálogo no repite permisos y todo permiso mapeado existe", () => {
  assert.equal(new Set(PERMISOS).size, PERMISOS.length);
  for (const p of Object.values(PERMISO_DE_ACCION)) assert.ok(esPermiso(p), p);
  for (const p of PERMISOS_SOLO_ADMINISTRADOR) assert.ok(esPermiso(p), p);
});

test("el Asistente solo mira: ningún permiso de escritura ni la auditoría", () => {
  for (const p of PERMISOS_PERFIL_BASE.Asistente) assert.ok(p.endsWith(".ver"), p);
  assert.ok(!PERMISOS_PERFIL_BASE.Asistente.includes("config.auditoria.ver"));
  assert.equal(PERMISOS_PERFIL_BASE.Administrador.length, PERMISOS.length - PERMISOS_SOLO_PERFIL_PROPIO.length);
});

test("los permisos nuevos (gestionar usuarios de la empresa) no los trae ningún perfil base", () => {
  for (const p of PERMISOS_SOLO_PERFIL_PROPIO) {
    assert.ok(esPermiso(p), p);
    for (const rol of ["Administrador", "Contador", "Asistente"] as const) assert.ok(!PERMISOS_PERFIL_BASE[rol].includes(p), `${rol}: ${p}`);
  }
});

test("las excepciones agregan con lo que necesitan y quitan con lo que depende", () => {
  const perfil = completarPermisos(["ventas.documentos.crear"]);
  // Dar anular arrastra lo que necesita; quitar ver se lleva crear.
  assert.deepEqual(permisosEfectivos(perfil, ["ventas.documentos.anular"], []), ["ventas.documentos.ver", "ventas.documentos.crear", "ventas.documentos.anular"]);
  assert.deepEqual(permisosEfectivos(perfil, [], ["ventas.documentos.ver"]), []);
  // Solo se guardan las diferencias con el perfil, y aplicarlas reproduce lo pedido.
  const deseados = ["ventas.documentos.ver", "compras.documentos.ver"];
  const { extra, quitados } = excepcionesPara(perfil, deseados);
  assert.deepEqual(extra, ["compras.documentos.ver"]);
  assert.deepEqual(quitados, ["ventas.documentos.crear"]);
  assert.deepEqual(permisosEfectivos(perfil, extra, quitados), ["ventas.documentos.ver", "compras.documentos.ver"]);
});

test("un perfil propio se completa con lo que necesita para funcionar", () => {
  assert.deepEqual(completarPermisos(["contabilidad.asientos.anular"]), ["contabilidad.asientos.ver", "contabilidad.asientos.anular"]);
  assert.deepEqual(completarPermisos(["ventas.documentos.editar"]), ["ventas.documentos.ver", "ventas.documentos.crear", "ventas.documentos.editar"]);
  // Pantallas que cargan sus datos con `consultar`.
  assert.deepEqual(completarPermisos(["bancos.cartolas.ver"]), ["bancos.cartolas.ver", "bancos.cartolas.consultar"]);
  assert.deepEqual(completarPermisos(["integraciones.sii-bandeja.gestionar"]), ["integraciones.sii-bandeja.ver", "integraciones.sii-bandeja.consultar", "integraciones.sii-bandeja.gestionar"]);
  // Funciones sin `ver` (el mapa de relaciones) no inventan uno; lo ajeno al catálogo se descarta.
  assert.deepEqual(completarPermisos(["contabilidad.relaciones.consultar", "x.y.z"]), ["contabilidad.relaciones.consultar"]);
  // Administrador y Contador ya vienen completos: completarlos no cambia nada.
  for (const rol of ["Administrador", "Contador"] as const) {
    assert.deepEqual(completarPermisos(PERMISOS_PERFIL_BASE[rol]), [...PERMISOS_PERFIL_BASE[rol]], rol);
  }
});
