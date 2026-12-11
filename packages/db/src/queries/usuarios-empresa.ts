import { permisosEfectivos, type Permiso } from "@erp/shared";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, dbPlataforma } from "../client";
import { membresias, usuarios as cuentas } from "../plataforma/schema";
import { perfiles, usuarioEmpresa, usuarios } from "../schema";
import { type AuditoriaCtx, registrarAuditoria } from "./auditoria";
import { permisosDePerfil } from "./perfiles";
import { normalizarEmail } from "./usuarios";

/**
 * Acceso de las personas a UNA empresa, para quien administra sus usuarios desde la empresa. Todo
 * toca solo la fila de esa empresa en `usuario_empresa`: el resto del acceso de cada persona (otras
 * empresas, su cuenta, su nivel en la firma) lo maneja el Administrador de la firma.
 */

/** Personas con la empresa asignada, con su perfil, sus excepciones y sus permisos efectivos allí. */
export async function listarAccesosDeEmpresa(firmaContableId: string, empresaId: string) {
  const filas = await db
    .select({
      usuarioId: usuarioEmpresa.usuarioId,
      nombre: usuarios.nombre,
      email: usuarios.email,
      perfilId: usuarioEmpresa.perfilId,
      perfil: perfiles.nombre,
      base: perfiles.base,
      permisosPerfil: perfiles.permisos,
      extra: usuarioEmpresa.permisosExtra,
      quitados: usuarioEmpresa.permisosQuitados,
    })
    .from(usuarioEmpresa)
    .innerJoin(usuarios, eq(usuarios.id, usuarioEmpresa.usuarioId))
    .innerJoin(perfiles, eq(perfiles.id, usuarioEmpresa.perfilId))
    .where(eq(usuarioEmpresa.empresaId, empresaId))
    .orderBy(asc(usuarios.nombre));
  if (filas.length === 0) return [];

  const plataforma = await dbPlataforma
    .select({ id: cuentas.id, estado: cuentas.estado, esSuperAdmin: cuentas.esSuperAdmin, esAdminFirma: membresias.esAdminFirma, membresia: membresias.estado })
    .from(membresias)
    .innerJoin(cuentas, eq(cuentas.id, membresias.usuarioId))
    .where(and(eq(membresias.firmaContableId, firmaContableId), inArray(membresias.usuarioId, filas.map((f) => f.usuarioId))));

  return filas.map((f) => {
    const p = plataforma.find((x) => x.id === f.usuarioId);
    const delPerfil = permisosDePerfil({ base: f.base, permisos: f.permisosPerfil });
    return {
      usuarioId: f.usuarioId,
      nombre: f.nombre,
      email: f.email,
      estado: !p ? "Sin acceso a la firma" : p.membresia === "Suspendida" || p.estado === "Suspendido" ? "Suspendido" : p.estado,
      esAdminFirma: !!p?.esAdminFirma,
      esSuperAdmin: !!p?.esSuperAdmin,
      perfilId: f.perfilId,
      perfil: f.perfil,
      extra: f.extra,
      quitados: f.quitados,
      permisosPerfil: delPerfil,
      permisos: permisosEfectivos(delPerfil, f.extra, f.quitados),
    };
  });
}

/** Cuenta de la firma con ese email (o null): para sumar a la empresa a alguien que ya trabaja en la firma. */
export async function miembroDeFirmaPorEmail(firmaContableId: string, email: string) {
  const [fila] = await dbPlataforma
    .select({ usuarioId: cuentas.id, esAdminFirma: membresias.esAdminFirma, esSuperAdmin: cuentas.esSuperAdmin })
    .from(membresias)
    .innerJoin(cuentas, eq(cuentas.id, membresias.usuarioId))
    .where(and(eq(membresias.firmaContableId, firmaContableId), sql`lower(${cuentas.email}) = ${normalizarEmail(email)}`));
  return fila ?? null;
}

/** Nivel de una persona en la firma, para que nadie desde una empresa toque a un administrador. */
export async function nivelEnFirma(firmaContableId: string, usuarioId: string) {
  const [fila] = await dbPlataforma
    .select({ esAdminFirma: membresias.esAdminFirma, esSuperAdmin: cuentas.esSuperAdmin })
    .from(membresias)
    .innerJoin(cuentas, eq(cuentas.id, membresias.usuarioId))
    .where(and(eq(membresias.firmaContableId, firmaContableId), eq(membresias.usuarioId, usuarioId)));
  return fila ?? null;
}

/** Permisos del perfil y de la fila actual de la persona en la empresa (null si no la tiene). */
export async function accesoActualEnEmpresa(empresaId: string, usuarioId: string) {
  const [fila] = await db
    .select({ perfilId: usuarioEmpresa.perfilId, base: perfiles.base, permisos: perfiles.permisos, extra: usuarioEmpresa.permisosExtra, quitados: usuarioEmpresa.permisosQuitados })
    .from(usuarioEmpresa)
    .innerJoin(perfiles, eq(perfiles.id, usuarioEmpresa.perfilId))
    .where(and(eq(usuarioEmpresa.empresaId, empresaId), eq(usuarioEmpresa.usuarioId, usuarioId)));
  if (!fila) return null;
  return { perfilId: fila.perfilId, permisos: permisosEfectivos(permisosDePerfil(fila), fila.extra, fila.quitados) };
}

/** Perfil de la firma con sus permisos efectivos (null si no existe). */
export async function perfilConPermisos(perfilId: string) {
  const [p] = await db.select().from(perfiles).where(eq(perfiles.id, perfilId));
  return p ? { id: p.id, nombre: p.nombre, base: p.base, permisos: permisosDePerfil(p) } : null;
}

/**
 * Deja a una persona en la empresa con ese perfil y esas excepciones (crea o reemplaza solo la fila
 * de esta empresa). Quien llama ya comprobó que puede hacerlo.
 */
export async function guardarAccesoEnEmpresa(
  empresaId: string,
  usuarioId: string,
  acceso: { perfilId: string; base: string | null; extra: Permiso[]; quitados: Permiso[] },
  ctx: AuditoriaCtx,
  etiqueta: string,
) {
  const valores = {
    perfilId: acceso.perfilId,
    rol: acceso.base as "Administrador" | "Contador" | "Asistente" | null,
    permisosExtra: acceso.extra,
    permisosQuitados: acceso.quitados,
  };
  await db.transaction(async (tx) => {
    const [antes] = await tx
      .select({ perfilId: usuarioEmpresa.perfilId, extra: usuarioEmpresa.permisosExtra, quitados: usuarioEmpresa.permisosQuitados })
      .from(usuarioEmpresa)
      .where(and(eq(usuarioEmpresa.empresaId, empresaId), eq(usuarioEmpresa.usuarioId, usuarioId)));
    await tx
      .insert(usuarioEmpresa)
      .values({ usuarioId, empresaId, ...valores })
      .onConflictDoUpdate({ target: [usuarioEmpresa.usuarioId, usuarioEmpresa.empresaId], set: { ...valores, updatedAt: new Date() } });
    await registrarAuditoria(tx, {
      empresaId, ctx, tabla: "usuario_empresa", registroId: usuarioId, etiqueta, accion: antes ? "editar" : "crear",
      antes, despues: { perfilId: acceso.perfilId, extra: acceso.extra, quitados: acceso.quitados },
    });
  });
}

/** Quita a una persona de la empresa (solo esta empresa; sigue en la firma y en sus otras empresas). */
export async function quitarAccesoDeEmpresa(empresaId: string, usuarioId: string, ctx: AuditoriaCtx, etiqueta: string) {
  await db.transaction(async (tx) => {
    const borradas = await tx
      .delete(usuarioEmpresa)
      .where(and(eq(usuarioEmpresa.empresaId, empresaId), eq(usuarioEmpresa.usuarioId, usuarioId)))
      .returning({ perfilId: usuarioEmpresa.perfilId });
    if (borradas.length === 0) throw new Error("Esa persona ya no tiene acceso a esta empresa.");
    await registrarAuditoria(tx, { empresaId, ctx, tabla: "usuario_empresa", registroId: usuarioId, etiqueta, accion: "eliminar", antes: borradas[0] });
  });
}
