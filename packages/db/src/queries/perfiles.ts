import { completarPermisos, permisosEfectivos, PERMISOS_PERFIL_BASE, type PerfilInput, type Permiso, type Rol } from "@erp/shared";
import { and, count, eq, sql } from "drizzle-orm";
import { db } from "../client";
import { perfiles, usuarioEmpresa } from "../schema";
import { type AuditoriaCtx, registrarAuditoria } from "./auditoria";

/**
 * Permisos de un usuario en una empresa de la firma: los de su perfil allí, con sus excepciones.
 * `null` si no tiene la empresa asignada (distinto de un perfil sin permisos). Se consulta en cada
 * petición (no viaja en la sesión), así un cambio rige de inmediato. El Administrador de la firma no
 * pasa por aquí: tiene todos los permisos.
 */
export async function permisosEnEmpresa(usuarioId: string, empresaId: string): Promise<ReadonlySet<Permiso> | null> {
  const [fila] = await db
    .select({
      base: perfiles.base,
      permisos: perfiles.permisos,
      extra: usuarioEmpresa.permisosExtra,
      quitados: usuarioEmpresa.permisosQuitados,
    })
    .from(usuarioEmpresa)
    .innerJoin(perfiles, eq(perfiles.id, usuarioEmpresa.perfilId))
    .where(and(eq(usuarioEmpresa.usuarioId, usuarioId), eq(usuarioEmpresa.empresaId, empresaId)));
  if (!fila) return null;
  return new Set(permisosEfectivos(permisosDePerfil(fila), fila.extra, fila.quitados));
}

/** Permisos efectivos de un perfil. Un perfil base usa los del código; uno propio, los guardados que sigan en el catálogo. */
export function permisosDePerfil(perfil: { base: Rol | null; permisos: string[] }): Permiso[] {
  return perfil.base ? [...PERMISOS_PERFIL_BASE[perfil.base]] : completarPermisos(perfil.permisos);
}

/** Perfiles de la firma (los base primero), con sus permisos efectivos y cuántas asignaciones los usan. */
export async function listarPerfiles() {
  const filas = await db
    .select({
      id: perfiles.id,
      nombre: perfiles.nombre,
      descripcion: perfiles.descripcion,
      base: perfiles.base,
      permisos: perfiles.permisos,
      // El id va calificado a mano: drizzle lo escribe sin tabla dentro de la subconsulta y compararía con usuario_empresa.id.
      asignaciones: sql<number>`(select count(*)::int from ${usuarioEmpresa} where ${usuarioEmpresa.perfilId} = "perfiles"."id")`,
    })
    .from(perfiles)
    .orderBy(sql`${perfiles.base} is null`, perfiles.nombre);
  return filas.map((f) => ({ ...f, permisos: permisosDePerfil(f) }));
}

const MENSAJE_NOMBRE_REPETIDO = "Ya existe un perfil con ese nombre.";

function traducirError(error: unknown): never {
  const texto = error instanceof Error ? `${error.message} ${error.cause instanceof Error ? error.cause.message : ""}` : "";
  if (texto.includes("perfiles_nombre_lower_unique")) throw new Error(MENSAJE_NOMBRE_REPETIDO);
  throw error;
}

async function perfilPropio(id: string) {
  const [perfil] = await db.select().from(perfiles).where(eq(perfiles.id, id));
  if (!perfil) throw new Error("El perfil ya no existe.");
  if (perfil.base) throw new Error("Los perfiles base no se modifican: crea una copia y ajústala.");
  return perfil;
}

/** Crea un perfil propio de la firma. Los permisos se completan con sus dependencias. */
export async function crearPerfil(input: PerfilInput, ctx: AuditoriaCtx): Promise<string> {
  const datos = { nombre: input.nombre, descripcion: input.descripcion || null, permisos: completarPermisos(input.permisos) };
  try {
    return await db.transaction(async (tx) => {
      const [perfil] = await tx.insert(perfiles).values(datos).returning({ id: perfiles.id });
      await registrarAuditoria(tx, { empresaId: null, ctx, tabla: "perfiles", registroId: perfil!.id, etiqueta: datos.nombre, accion: "crear", despues: datos });
      return perfil!.id;
    });
  } catch (error) {
    traducirError(error);
  }
}

/** Edita un perfil propio. Rige de inmediato para todos los usuarios que lo tienen. */
export async function editarPerfil(id: string, input: PerfilInput, ctx: AuditoriaCtx): Promise<void> {
  const antes = await perfilPropio(id);
  const datos = { nombre: input.nombre, descripcion: input.descripcion || null, permisos: completarPermisos(input.permisos) };
  try {
    await db.transaction(async (tx) => {
      await tx.update(perfiles).set({ ...datos, updatedAt: new Date() }).where(eq(perfiles.id, id));
      await registrarAuditoria(tx, {
        empresaId: null, ctx, tabla: "perfiles", registroId: id, etiqueta: datos.nombre, accion: "editar",
        antes: { nombre: antes.nombre, descripcion: antes.descripcion, permisos: antes.permisos }, despues: datos,
      });
    });
  } catch (error) {
    traducirError(error);
  }
}

/** Elimina un perfil propio que nadie use. */
export async function eliminarPerfil(id: string, ctx: AuditoriaCtx): Promise<void> {
  const perfil = await perfilPropio(id);
  const [uso] = await db.select({ n: count() }).from(usuarioEmpresa).where(eq(usuarioEmpresa.perfilId, id));
  if (uso && uso.n > 0) {
    throw new Error(`El perfil está asignado ${uso.n === 1 ? "a 1 usuario en una empresa" : `en ${uso.n} asignaciones`}: cámbialo en Usuarios antes de eliminarlo.`);
  }
  await db.transaction(async (tx) => {
    await tx.delete(perfiles).where(eq(perfiles.id, id));
    await registrarAuditoria(tx, {
      empresaId: null, ctx, tabla: "perfiles", registroId: id, etiqueta: perfil.nombre, accion: "eliminar",
      antes: { nombre: perfil.nombre, descripcion: perfil.descripcion, permisos: perfil.permisos },
    });
  });
}
