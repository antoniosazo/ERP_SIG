"use server";

import { anularTraslado, crearTraslado } from "@erp/db";
import { anularTrasladoSchema, trasladoSchema, type AnularTrasladoInput, type TrasladoInput } from "@erp/shared";
import { revalidatePath } from "next/cache";
import { auditCtx, requirePermiso } from "@/lib/auth-helpers";

export type TrasladoResultado = { ok: true; codigo: string } | { ok: false; error: string };

const mensaje = (e: unknown) => (e instanceof Error ? e.message : "Error desconocido");
const revalidar = (empresaId: string) => {
  revalidatePath(`/panel/${empresaId}/inventario/traslados`);
  revalidatePath(`/panel/${empresaId}/inventario/stock`);
};

export async function crearTrasladoAction(empresaId: string, input: TrasladoInput): Promise<TrasladoResultado> {
  const session = await requirePermiso(empresaId, "inventario.traslados.crear");
  const parsed = trasladoSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    const traslado = await crearTraslado(empresaId, parsed.data, auditCtx(session));
    revalidar(empresaId);
    return { ok: true, codigo: traslado.codigo };
  } catch (error) {
    return { ok: false, error: mensaje(error) };
  }
}

export async function anularTrasladoAction(empresaId: string, trasladoId: string, input: AnularTrasladoInput): Promise<TrasladoResultado> {
  const session = await requirePermiso(empresaId, "inventario.traslados.anular");
  const parsed = anularTrasladoSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    const traslado = await anularTraslado(empresaId, trasladoId, parsed.data, auditCtx(session));
    revalidar(empresaId);
    return { ok: true, codigo: traslado.codigo };
  } catch (error) {
    return { ok: false, error: mensaje(error) };
  }
}
