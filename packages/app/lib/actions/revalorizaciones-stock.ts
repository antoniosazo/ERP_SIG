"use server";

import { anularRevalorizacion, crearRevalorizacion } from "@erp/db";
import { anularAjusteStockSchema, revalorizacionSchema, type AnularAjusteStockInput, type RevalorizacionInput } from "@erp/shared";
import { revalidatePath } from "next/cache";
import { auditCtx, requirePermiso } from "@/lib/auth-helpers";

export type RevalorizacionResultado = { ok: true; codigo: string } | { ok: false; error: string };

const mensaje = (e: unknown) => (e instanceof Error ? e.message : "Error desconocido");
const revalidar = (empresaId: string) => {
  for (const r of ["revalorizaciones", "stock"]) revalidatePath(`/panel/${empresaId}/inventario/${r}`);
};

export async function crearRevalorizacionAction(empresaId: string, input: RevalorizacionInput): Promise<RevalorizacionResultado> {
  const session = await requirePermiso(empresaId, "inventario.revalorizaciones.crear");
  const parsed = revalorizacionSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    const documento = await crearRevalorizacion(empresaId, parsed.data, auditCtx(session));
    revalidar(empresaId);
    return { ok: true, codigo: documento.codigo };
  } catch (error) {
    return { ok: false, error: mensaje(error) };
  }
}

export async function anularRevalorizacionAction(empresaId: string, id: string, input: AnularAjusteStockInput): Promise<RevalorizacionResultado> {
  const session = await requirePermiso(empresaId, "inventario.revalorizaciones.anular");
  const parsed = anularAjusteStockSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    const documento = await anularRevalorizacion(empresaId, id, parsed.data, auditCtx(session));
    revalidar(empresaId);
    return { ok: true, codigo: documento.codigo };
  } catch (error) {
    return { ok: false, error: mensaje(error) };
  }
}
