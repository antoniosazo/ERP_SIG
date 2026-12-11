import { permisosFaltantes } from "@erp/shared";

/**
 * Reglas para que quien administra los usuarios de una empresa no pueda darse ni dar más de lo que
 * tiene. Devuelve el motivo del rechazo, o null si puede. El Administrador de la firma (`actor.todo`)
 * no tiene tope de permisos, pero igual no se toca a sí mismo ni a otros administradores de firma.
 */
export function motivoRechazoGestion(a: {
  actor: { id: string; todo: boolean; permisos: ReadonlySet<string> };
  /** Persona a la que se le cambia el acceso; null si todavía no existe (invitación nueva). */
  destino: { id: string; esAdminFirma: boolean; esSuperAdmin: boolean } | null;
  /** Lo que la persona tiene hoy en la empresa (null si no la tiene asignada). */
  actuales: readonly string[] | null;
  /** Lo que quedaría teniendo (null si se le quita la empresa). */
  resultantes: readonly string[] | null;
}): string | null {
  const { actor, destino } = a;
  if (destino) {
    if (destino.id === actor.id) return "No puedes cambiar tu propio acceso: pídeselo a otro administrador.";
    if (destino.esAdminFirma || destino.esSuperAdmin) {
      return "Es administrador de la firma: ya tiene acceso completo y se gestiona desde la administración de la firma.";
    }
  }
  if (actor.todo) return null;
  if (a.actuales && permisosFaltantes(a.actuales, actor.permisos).length > 0) {
    return "Esta persona tiene permisos que tú no tienes en esta empresa: solo un administrador de la firma puede cambiar su acceso.";
  }
  const faltan = a.resultantes ? permisosFaltantes(a.resultantes, actor.permisos) : [];
  if (faltan.length > 0) {
    return `No puedes dar permisos que tú no tienes en esta empresa (${faltan.slice(0, 3).join(", ")}${faltan.length > 3 ? "…" : ""}).`;
  }
  return null;
}
