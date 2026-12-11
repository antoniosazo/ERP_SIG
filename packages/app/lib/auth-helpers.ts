import { obtenerEmpresa, permisosEnEmpresa, type AuditoriaCtx } from "@erp/db";
import { PERMISOS, type Permiso } from "@erp/shared";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { auth } from "@/auth";
import { rutaInicial } from "@/lib/inicio";
import { permisoDeRuta } from "@/lib/permisos-rutas";
import type { Session } from "next-auth";

type Empresa = NonNullable<Awaited<ReturnType<typeof obtenerEmpresa>>>;

/** Contexto de auditoría a partir de la sesión, para pasar a las queries de mutación. */
export function auditCtx(session: Session, motivo?: string): AuditoriaCtx {
  return {
    usuarioId: session.user.id,
    usuarioNombre: session.user.name ?? "—",
    ...(motivo ? { motivo } : {}),
  };
}

/** Sesión o null — para Server Components/Actions que necesitan saber si hay usuario logueado. */
export async function obtenerSesion(): Promise<Session | null> {
  return auth();
}

/**
 * Sesión con una firma activa, para páginas que consultan la base de la firma: sin sesión va al
 * login y, si todavía no eligió firma, a donde la elige. Layouts y páginas redirigen al mismo
 * destino, así que no importa cuál responda primero.
 */
export async function obtenerSesionDeFirma(): Promise<Session> {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (!session.user.firmaContableId) redirect(rutaInicial(session.user));
  return session;
}

/** Exige sesión. Lanza si no hay — úsalo al inicio de Server Actions que escriben datos. */
export async function requireSession(): Promise<Session> {
  const session = await auth();
  if (!session?.user) throw new Error("No hay sesión activa");
  return session;
}

/** Exige que el usuario sea Administrador de la firma (gestión de usuarios, datos de la firma). */
export async function requireAdminFirma(): Promise<Session> {
  const session = await requireSession();
  if (!session.user.firmaContableId) throw new Error("Elige primero la firma con la que vas a trabajar");
  if (!session.user.esAdminFirma) {
    throw new Error("Se requiere ser Administrador de la firma para esta acción");
  }
  return session;
}

const TODOS_LOS_PERMISOS: ReadonlySet<Permiso> = new Set(PERMISOS);

/**
 * Permisos de la sesión en una empresa. El Administrador de la firma (y el superadmin dentro de
 * ella) tiene todos; el resto, los de su perfil y excepciones en esa empresa, leídos de la base en
 * cada petición para que un cambio rija de inmediato. `null`: ya no tiene la empresa asignada.
 * Memorizado por petición.
 */
const permisosDeSesion = cache(async (usuarioId: string, esAdminFirma: boolean, empresaId: string): Promise<ReadonlySet<Permiso> | null> =>
  esAdminFirma ? TODOS_LOS_PERMISOS : permisosEnEmpresa(usuarioId, empresaId),
);

export type AccesoEmpresa = {
  session: Session;
  empresa: Empresa;
  rol: string | null;
  permisos: ReadonlySet<Permiso>;
};

/**
 * Acceso de lectura al entorno de una empresa (`/panel/[empresaId]`). No lanza: devuelve
 * `null` cuando no hay sesión, la empresa no existe, no pertenece a la firma del usuario,
 * o el usuario no es Administrador de firma ni tiene la empresa asignada en `usuario_empresa`.
 * Los layouts la usan para hacer `notFound()`. Memorizado por petición (layout y página la piden).
 */
export const obtenerAccesoEmpresa = cache(async (empresaId: string): Promise<AccesoEmpresa | null> => {
  const session = await auth();
  if (!session?.user) return null;
  // Empresa asignada en otra firma (o sin firma activa todavía): `/entrar` deja activa la firma
  // que corresponde y vuelve aquí. Así un link directo a la empresa siempre funciona.
  const enOtraFirma = session.user.misEmpresas.find((e) => e.empresaId === empresaId && e.firmaId !== session.user.firmaContableId);
  if (session.user.soloEmpresas && enOtraFirma) redirect(`/entrar/${empresaId}`);
  if (!session.user.firmaContableId) redirect(rutaInicial(session.user));

  // La consulta va a la base de la firma de la sesión: una empresa de otra firma no existe ahí.
  const empresa = await obtenerEmpresa(empresaId);
  if (!empresa) return null;

  const asignacion = session.user.empresas.find((e) => e.empresaId === empresaId);
  if (!session.user.esAdminFirma && !asignacion) return null;

  // La sesión puede tardar unos minutos en enterarse de que le quitaron la empresa; la base no.
  const permisos = await permisosDeSesion(session.user.id, session.user.esAdminFirma, empresaId);
  if (!permisos) return null;
  return { session, empresa, rol: asignacion?.rol ?? null, permisos };
});

/**
 * Para las páginas del panel: exige acceso a la empresa y el permiso de la pantalla (ver
 * `permisos-rutas.ts`). Sin acceso o sin permiso, la página no existe para esa persona.
 */
export async function exigirVerRuta(empresaId: string, ruta: string): Promise<AccesoEmpresa> {
  const acceso = await obtenerAccesoEmpresa(empresaId);
  if (!acceso) notFound();
  const permiso = permisoDeRuta(ruta);
  if (permiso && !acceso.permisos.has(permiso)) notFound();
  return acceso;
}

/**
 * Exige un permiso en esa empresa — el control de toda Server Action que lee o escribe datos de
 * una empresa. El Administrador de firma pasa siempre, pero solo en empresas de SU firma: la
 * consulta va a la base de la firma de la sesión, donde una empresa de otra firma no existe.
 */
export async function requirePermiso(empresaId: string, permiso: Permiso): Promise<Session> {
  const session = await requireSession();
  if (session.user.esAdminFirma) {
    if (!(await obtenerEmpresa(empresaId))) throw new Error("No tienes permiso para esta acción en esta empresa");
    return session;
  }
  const permisos = await permisosDeSesion(session.user.id, false, empresaId);
  if (!permisos?.has(permiso)) throw new Error("No tienes permiso para esta acción en esta empresa");
  return session;
}

/** Exige que el usuario sea superadmin del sistema (crear/gestionar firmas contables). */
export async function requireSuperAdmin(): Promise<Session> {
  const session = await requireSession();
  if (!session.user.esSuperAdmin) {
    throw new Error("Se requiere ser superadmin del sistema para esta acción");
  }
  return session;
}
