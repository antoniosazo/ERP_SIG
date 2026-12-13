"use server";

import { conciliar, deshacerConciliacion, type CalceInput } from "@erp/db";
import { calcesSchema, uuid } from "@erp/shared";
import { revalidatePath } from "next/cache";
import { auditCtx, requirePermiso } from "@/lib/auth-helpers";

export type ConciliacionResultado = { ok: true } | { ok: false; error: string };

function mensajeError(error: unknown): string {
  return error instanceof Error ? error.message : "Error desconocido";
}

function revalidar(empresaId: string) {
  revalidatePath(`/panel/${empresaId}/tesoreria/conciliacion`);
  revalidatePath(`/panel/${empresaId}/tesoreria/cartolas`, "layout");
}

export async function conciliarAction(empresaId: string, cuentaBancariaId: string, calces: CalceInput[]): Promise<ConciliacionResultado> {
  const session = await requirePermiso(empresaId, "bancos.conciliacion.conciliar");
  const parsed = calcesSchema.safeParse(calces);
  if (!uuid.safeParse(cuentaBancariaId).success || !parsed.success) return { ok: false, error: "Datos inválidos" };
  try {
    await conciliar(empresaId, cuentaBancariaId, parsed.data, auditCtx(session));
    revalidar(empresaId);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: mensajeError(error) };
  }
}

export async function deshacerConciliacionAction(empresaId: string, conciliacionId: string): Promise<ConciliacionResultado> {
  const session = await requirePermiso(empresaId, "bancos.conciliacion.conciliar");
  if (!uuid.safeParse(conciliacionId).success) return { ok: false, error: "Datos inválidos" };
  try {
    await deshacerConciliacion(empresaId, conciliacionId, auditCtx(session));
    revalidar(empresaId);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: mensajeError(error) };
  }
}
