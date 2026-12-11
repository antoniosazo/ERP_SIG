import { cookies } from "next/headers";
import { COOKIE_FIRMA_ACTIVA, crearFirmaActiva, VIGENCIA_FIRMA_ACTIVA_SEG } from "@/lib/firma-activa";

/** Última empresa en que trabajó quien solo entra a empresas asignadas: "Mis empresas" lo lleva a ella. */
export const COOKIE_ULTIMA_EMPRESA = "erp_ultima_empresa";

/** Fija la firma activa (cookie firmada y ligada al usuario). Solo en Server Actions y Route Handlers. */
export async function fijarFirmaActiva(usuarioId: string, firmaId: string) {
  (await cookies()).set(COOKIE_FIRMA_ACTIVA, crearFirmaActiva(usuarioId, firmaId), {
    path: "/",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: VIGENCIA_FIRMA_ACTIVA_SEG,
  });
}

export async function recordarUltimaEmpresa(empresaId: string) {
  (await cookies()).set(COOKIE_ULTIMA_EMPRESA, empresaId, {
    path: "/",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 365,
  });
}
