/** Lo mínimo de la sesión que decide a dónde llega cada usuario. */
export type UsuarioInicio = {
  esSuperAdmin: boolean;
  esAdminFirma: boolean;
  /** Firma con la que trabaja ahora; vacía mientras no haya elegido una. */
  firmaContableId: string;
  /** No es superadmin ni administra ninguna firma: trabaja solo en sus empresas asignadas. */
  soloEmpresas?: boolean;
  /** Empresas asignadas en todas sus firmas. */
  misEmpresas?: { empresaId: string }[];
};

/** Un superadmin que todavía no eligió una firma no tiene "su" cartera: primero elige en Firmas. */
export const superadminSinFirma = (u: UsuarioInicio) => u.esSuperAdmin && !u.firmaContableId;

/**
 * Página de inicio por rol. Quien solo trabaja en empresas asignadas no pasa por la firma: con
 * una empresa entra directo a ella y con varias elige en "Mis empresas" (que lo lleva a la última
 * en que trabajó). Al resto, sin firma elegida: el superadmin elige en Firmas y quien pertenece a
 * varias firmas elige en `/elegir-firma`; con firma, el admin parte en su firma.
 */
export function rutaInicial(u: UsuarioInicio): string {
  if (u.soloEmpresas) {
    const empresas = u.misEmpresas ?? [];
    return empresas.length === 1 ? `/entrar/${empresas[0]!.empresaId}` : "/mis-empresas";
  }
  if (!u.firmaContableId) return u.esSuperAdmin ? "/superadmin/firmas" : "/elegir-firma";
  if (u.esAdminFirma) return "/admin/firmas";
  return "/admin/empresas";
}
