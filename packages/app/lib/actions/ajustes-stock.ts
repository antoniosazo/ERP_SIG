"use server";

import { anularAjusteStock, crearAjusteStock, crearConceptoAjuste, editarConceptoAjuste } from "@erp/db";
import {
  ajusteStockSchema,
  anularAjusteStockSchema,
  conceptoAjusteSchema,
  type AjusteStockClase,
  type AjusteStockInput,
  type AnularAjusteStockInput,
  type ConceptoAjusteInput,
} from "@erp/shared";
import type { Session } from "next-auth";
import { revalidatePath } from "next/cache";
import { auditCtx, requirePermiso } from "@/lib/auth-helpers";

export type AjusteResultado = { ok: true; codigo: string } | { ok: false; error: string };
export type ConceptoResultado = { ok: true } | { ok: false; error: string };

const mensaje = (e: unknown) => (e instanceof Error ? e.message : "Error desconocido");
const revalidar = (empresaId: string) => {
  for (const r of ["entradas", "salidas", "stock", "conceptos-ajuste"]) revalidatePath(`/panel/${empresaId}/inventario/${r}`);
};

async function crear(session: Session, empresaId: string, clase: AjusteStockClase, input: AjusteStockInput): Promise<AjusteResultado> {
  // La clase la fija la acción: el permiso de entradas no sirve para registrar una salida.
  const parsed = ajusteStockSchema.safeParse({ ...input, clase });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    const ajuste = await crearAjusteStock(empresaId, parsed.data, auditCtx(session));
    revalidar(empresaId);
    return { ok: true, codigo: ajuste.codigo };
  } catch (error) {
    return { ok: false, error: mensaje(error) };
  }
}

async function anular(session: Session, empresaId: string, clase: AjusteStockClase, id: string, input: AnularAjusteStockInput): Promise<AjusteResultado> {
  const parsed = anularAjusteStockSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    const ajuste = await anularAjusteStock(empresaId, id, clase, parsed.data, auditCtx(session));
    revalidar(empresaId);
    return { ok: true, codigo: ajuste.codigo };
  } catch (error) {
    return { ok: false, error: mensaje(error) };
  }
}

export async function crearEntradaMercanciasAction(empresaId: string, input: AjusteStockInput): Promise<AjusteResultado> {
  const session = await requirePermiso(empresaId, "inventario.entradas.crear");
  return crear(session, empresaId, "entrada", input);
}

export async function crearSalidaMercanciasAction(empresaId: string, input: AjusteStockInput): Promise<AjusteResultado> {
  const session = await requirePermiso(empresaId, "inventario.salidas.crear");
  return crear(session, empresaId, "salida", input);
}

export async function anularEntradaMercanciasAction(empresaId: string, id: string, input: AnularAjusteStockInput): Promise<AjusteResultado> {
  const session = await requirePermiso(empresaId, "inventario.entradas.anular");
  return anular(session, empresaId, "entrada", id, input);
}

export async function anularSalidaMercanciasAction(empresaId: string, id: string, input: AnularAjusteStockInput): Promise<AjusteResultado> {
  const session = await requirePermiso(empresaId, "inventario.salidas.anular");
  return anular(session, empresaId, "salida", id, input);
}

export async function crearConceptoAjusteAction(empresaId: string, input: ConceptoAjusteInput): Promise<ConceptoResultado> {
  const session = await requirePermiso(empresaId, "inventario.conceptos.editar");
  const parsed = conceptoAjusteSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    await crearConceptoAjuste(empresaId, parsed.data, auditCtx(session));
    revalidar(empresaId);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: mensaje(error) };
  }
}

export async function editarConceptoAjusteAction(
  empresaId: string,
  id: string,
  input: Omit<ConceptoAjusteInput, "clase">,
): Promise<ConceptoResultado> {
  const session = await requirePermiso(empresaId, "inventario.conceptos.editar");
  const parsed = conceptoAjusteSchema.omit({ clase: true }).safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    await editarConceptoAjuste(empresaId, id, parsed.data, auditCtx(session));
    revalidar(empresaId);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: mensaje(error) };
  }
}
