import { esPermiso, PERMISOS_PERFIL_BASE, type Permiso, type Rol } from "@erp/shared";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../client";
import { perfiles, usuarioEmpresa } from "../schema";

/** Id del perfil base de un rol, como subconsulta: para guardar el perfil junto al rol al asignar empresas. */
export const perfilBaseDe = (rol: Rol) => sql`(select ${perfiles.id} from ${perfiles} where ${perfiles.base} = ${rol})`;

/**
 * Permisos de un usuario en una empresa de la firma: los de su perfil, o los del perfil base de su
 * rol si la asignación aún no tiene perfil. Vacío si no tiene la empresa asignada. Se consulta en
 * cada petición (no viaja en la sesión), así un cambio de perfil rige de inmediato.
 * El Administrador de la firma no pasa por aquí: tiene todos los permisos en todas las empresas.
 */
export async function permisosEnEmpresa(usuarioId: string, empresaId: string): Promise<ReadonlySet<Permiso>> {
  const [fila] = await db
    .select({ rol: usuarioEmpresa.rol, base: perfiles.base, permisos: perfiles.permisos })
    .from(usuarioEmpresa)
    .leftJoin(perfiles, eq(perfiles.id, usuarioEmpresa.perfilId))
    .where(and(eq(usuarioEmpresa.usuarioId, usuarioId), eq(usuarioEmpresa.empresaId, empresaId)));
  if (!fila) return new Set();
  return new Set(permisosDePerfil(fila));
}

/** Permisos efectivos de un perfil. Un perfil base usa los del código; los demás, los guardados que sigan en el catálogo. */
export function permisosDePerfil(fila: { rol: Rol; base: Rol | null; permisos: string[] | null }): Permiso[] {
  if (fila.base) return [...PERMISOS_PERFIL_BASE[fila.base]];
  if (fila.permisos) return fila.permisos.filter(esPermiso);
  return [...PERMISOS_PERFIL_BASE[fila.rol]];
}

/** Perfiles de la firma, los base primero. */
export async function listarPerfiles() {
  return db
    .select({ id: perfiles.id, nombre: perfiles.nombre, descripcion: perfiles.descripcion, base: perfiles.base, permisos: perfiles.permisos })
    .from(perfiles)
    .orderBy(sql`${perfiles.base} is null`, perfiles.nombre);
}
