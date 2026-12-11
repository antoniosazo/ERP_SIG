"use server";

import { crearPerfil, editarPerfil, eliminarPerfil } from "@erp/db";
import { perfilSchema, uuid, type PerfilInput } from "@erp/shared";
import { revalidatePath } from "next/cache";
import { auditCtx, requireAdminFirma } from "@/lib/auth-helpers";

export type PerfilResultado = { ok: true; perfilId: string } | { ok: false; error: string };

const mensaje = (error: unknown) => (error instanceof Error ? error.message : "No se pudo guardar el perfil.");

/** Crea un perfil propio de la firma (también para copiar uno base: llega con sus permisos). */
export async function crearPerfilAction(input: PerfilInput): Promise<PerfilResultado> {
  const session = await requireAdminFirma();
  const parsed = perfilSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    const perfilId = await crearPerfil(parsed.data, auditCtx(session));
    revalidatePath("/admin/perfiles");
    return { ok: true, perfilId };
  } catch (error) {
    return { ok: false, error: mensaje(error) };
  }
}

export async function editarPerfilAction(perfilId: string, input: PerfilInput): Promise<PerfilResultado> {
  const session = await requireAdminFirma();
  if (!uuid.safeParse(perfilId).success) return { ok: false, error: "Perfil inválido." };
  const parsed = perfilSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    await editarPerfil(perfilId, parsed.data, auditCtx(session));
    revalidatePath("/admin/perfiles");
    return { ok: true, perfilId };
  } catch (error) {
    return { ok: false, error: mensaje(error) };
  }
}

export async function eliminarPerfilAction(perfilId: string): Promise<PerfilResultado> {
  const session = await requireAdminFirma();
  if (!uuid.safeParse(perfilId).success) return { ok: false, error: "Perfil inválido." };
  try {
    await eliminarPerfil(perfilId, auditCtx(session));
    revalidatePath("/admin/perfiles");
    return { ok: true, perfilId };
  } catch (error) {
    return { ok: false, error: mensaje(error) };
  }
}
