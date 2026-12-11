import { NextResponse, type NextRequest } from "next/server";
import { uuid } from "@erp/shared";
import { auth } from "@/auth";
import { fijarFirmaActiva, recordarUltimaEmpresa } from "@/lib/firma-activa-cookie";

/**
 * Entrada directa a una empresa asignada, sin pasar por la firma: deja activa la firma a la que
 * pertenece la empresa y abre su panel. Solo sirve para empresas que la sesión tiene asignadas;
 * cualquier otra cosa vuelve al inicio, que decide a dónde corresponde ir.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ empresaId: string }> }) {
  const { empresaId } = await params;
  const session = await auth();
  if (!session?.user) return NextResponse.redirect(new URL("/login", request.url));

  const asignada = uuid.safeParse(empresaId).success
    ? session.user.misEmpresas.find((e) => e.empresaId === empresaId)
    : undefined;
  if (!asignada) return NextResponse.redirect(new URL("/", request.url));

  // Un admin de firma o un superadmin cambia de firma desde su propio selector, no por esta vía.
  if (session.user.soloEmpresas) {
    if (asignada.firmaId !== session.user.firmaContableId) await fijarFirmaActiva(session.user.id, asignada.firmaId);
    await recordarUltimaEmpresa(empresaId);
  } else if (asignada.firmaId !== session.user.firmaContableId) {
    return NextResponse.redirect(new URL("/", request.url));
  }
  return NextResponse.redirect(new URL(`/panel/${empresaId}`, request.url));
}
