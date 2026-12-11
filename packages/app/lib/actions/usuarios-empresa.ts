"use server";

import {
  accesoActualEnEmpresa,
  crearUsuarioInvitado,
  guardarAccesoEnEmpresa,
  miembroDeFirmaPorEmail,
  nivelEnFirma,
  perfilConPermisos,
  permisosEnEmpresa,
  quitarAccesoDeEmpresa,
} from "@erp/db";
import {
  accesoEmpresaSchema,
  excepcionesPara,
  invitarEnEmpresaSchema,
  permisosEfectivos,
  uuid,
  type AccesoEmpresaInput,
  type InvitarEnEmpresaInput,
} from "@erp/shared";
import type { Session } from "next-auth";
import { revalidatePath } from "next/cache";
import { motivoRechazoGestion } from "@/lib/acceso-empresa-reglas";
import { auditCtx, requirePermiso } from "@/lib/auth-helpers";

export type AccesoEmpresaResultado = { ok: true } | { ok: false; error: string };
export type InvitarEnEmpresaResultado = { ok: true; token: string | null; yaTeniaCuenta: boolean } | { ok: false; error: string };

const mensaje = (error: unknown) =>
  error instanceof Error && !error.message.startsWith("Failed query") ? error.message : "No se pudo completar la operación. Inténtalo de nuevo.";

/** Quien gestiona: exige el permiso en la empresa y trae sus propios permisos allí (el tope de lo que puede dar). */
async function gestor(empresaId: string) {
  const session = await requirePermiso(empresaId, "config.usuarios.gestionar");
  const todo = session.user.esAdminFirma;
  const permisos = todo ? new Set<string>() : ((await permisosEnEmpresa(session.user.id, empresaId)) ?? new Set<string>());
  return { session, actor: { id: session.user.id, todo, permisos } };
}

/** El perfil elegido y lo que la persona terminaría teniendo con él y los permisos ajustados. */
async function accesoPedido(input: AccesoEmpresaInput) {
  const perfil = await perfilConPermisos(input.perfilId);
  if (!perfil) throw new Error("El perfil elegido ya no existe. Recarga la página.");
  const { extra, quitados } = input.permisos ? excepcionesPara(perfil.permisos, input.permisos) : { extra: [], quitados: [] };
  return { perfil, extra, quitados, resultantes: permisosEfectivos(perfil.permisos, extra, quitados) };
}

const ruta = (empresaId: string) => `/panel/${empresaId}/configuracion/usuarios`;
const actorGestion = (session: Session) => ({ id: session.user.id, nombre: session.user.name ?? "—", esSuperAdmin: session.user.esSuperAdmin });

/** Cambia el perfil y los permisos ajustados de una persona en esta empresa. */
export async function guardarAccesoEmpresaAction(empresaId: string, usuarioId: string, input: AccesoEmpresaInput): Promise<AccesoEmpresaResultado> {
  if (!uuid.safeParse(usuarioId).success) return { ok: false, error: "Usuario inválido." };
  const parsed = accesoEmpresaSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    const { session, actor } = await gestor(empresaId);
    const [nivel, actual, pedido] = await Promise.all([
      nivelEnFirma(session.user.firmaContableId, usuarioId),
      accesoActualEnEmpresa(empresaId, usuarioId),
      accesoPedido(parsed.data),
    ]);
    if (!nivel || !actual) return { ok: false, error: "Esa persona no tiene acceso a esta empresa." };
    const motivo = motivoRechazoGestion({ actor, destino: { id: usuarioId, ...nivel }, actuales: actual.permisos, resultantes: pedido.resultantes });
    if (motivo) return { ok: false, error: motivo };
    await guardarAccesoEnEmpresa(empresaId, usuarioId, { perfilId: pedido.perfil.id, base: pedido.perfil.base, extra: pedido.extra, quitados: pedido.quitados }, auditCtx(session), usuarioId);
    revalidatePath(ruta(empresaId));
    return { ok: true };
  } catch (error) {
    return { ok: false, error: mensaje(error) };
  }
}

/** Quita a una persona de esta empresa (sigue en la firma y en sus otras empresas). */
export async function quitarAccesoEmpresaAction(empresaId: string, usuarioId: string): Promise<AccesoEmpresaResultado> {
  if (!uuid.safeParse(usuarioId).success) return { ok: false, error: "Usuario inválido." };
  try {
    const { session, actor } = await gestor(empresaId);
    const [nivel, actual] = await Promise.all([nivelEnFirma(session.user.firmaContableId, usuarioId), accesoActualEnEmpresa(empresaId, usuarioId)]);
    if (!actual) return { ok: false, error: "Esa persona ya no tiene acceso a esta empresa." };
    const destino = { id: usuarioId, esAdminFirma: !!nivel?.esAdminFirma, esSuperAdmin: !!nivel?.esSuperAdmin };
    const motivo = motivoRechazoGestion({ actor, destino, actuales: actual.permisos, resultantes: null });
    if (motivo) return { ok: false, error: motivo };
    await quitarAccesoDeEmpresa(empresaId, usuarioId, auditCtx(session), usuarioId);
    revalidatePath(ruta(empresaId));
    return { ok: true };
  } catch (error) {
    return { ok: false, error: mensaje(error) };
  }
}

/**
 * Da acceso a esta empresa por email. Si la persona ya está en la firma, solo se le agrega esta
 * empresa; si no, se la invita (cuenta nueva con link, o su cuenta de otra firma) solo a esta empresa.
 * Nunca como administrador de la firma.
 */
export async function invitarEnEmpresaAction(empresaId: string, input: InvitarEnEmpresaInput): Promise<InvitarEnEmpresaResultado> {
  const parsed = invitarEnEmpresaSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    const { session, actor } = await gestor(empresaId);
    const firmaId = session.user.firmaContableId;
    const pedido = await accesoPedido(parsed.data);
    const acceso = { perfilId: pedido.perfil.id, base: pedido.perfil.base, extra: pedido.extra, quitados: pedido.quitados };
    const miembro = await miembroDeFirmaPorEmail(firmaId, parsed.data.email);

    if (miembro) {
      const actual = await accesoActualEnEmpresa(empresaId, miembro.usuarioId);
      if (actual && !miembro.esAdminFirma) return { ok: false, error: "Esa persona ya tiene acceso a esta empresa: cámbialo desde la lista." };
      const motivo = motivoRechazoGestion({ actor, destino: { id: miembro.usuarioId, ...miembro }, actuales: actual?.permisos ?? null, resultantes: pedido.resultantes });
      if (motivo) return { ok: false, error: motivo };
      await guardarAccesoEnEmpresa(empresaId, miembro.usuarioId, acceso, auditCtx(session), parsed.data.email);
      revalidatePath(ruta(empresaId));
      return { ok: true, token: null, yaTeniaCuenta: true };
    }

    const motivo = motivoRechazoGestion({ actor, destino: null, actuales: null, resultantes: pedido.resultantes });
    if (motivo) return { ok: false, error: motivo };
    const r = await crearUsuarioInvitado(
      firmaId,
      { nombre: parsed.data.nombre, email: parsed.data.email, esAdminFirma: false, empresas: [{ empresaId, perfilId: pedido.perfil.id }] },
      actorGestion(session),
    );
    if (pedido.extra.length > 0 || pedido.quitados.length > 0) {
      await guardarAccesoEnEmpresa(empresaId, r.usuarioId, acceso, auditCtx(session), parsed.data.email);
    }
    revalidatePath(ruta(empresaId));
    return { ok: true, token: r.token, yaTeniaCuenta: r.yaTeniaCuenta };
  } catch (error) {
    return { ok: false, error: mensaje(error) };
  }
}
