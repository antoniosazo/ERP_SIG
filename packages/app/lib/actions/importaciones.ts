"use server";

import {
  anularPrecioEntrega,
  asignarCarpetaDocumento,
  crearPrecioEntrega,
  vistaPreviaPrecioEntrega,
  type VistaPreviaPrecioEntrega,
  cambiarEstadoCarpeta,
  crearCarpetaImportacion,
  crearDin,
} from "@erp/db";
import {
  carpetaImportacionSchema,
  crearDinSchema,
  fechaISO,
  precioEntregaSchema,
  type PrecioEntregaInput,
  uuid,
  type CarpetaImportacionInput,
  type CrearDinInput,
} from "@erp/shared";
import { revalidatePath } from "next/cache";
import { auditCtx, requirePermiso } from "@/lib/auth-helpers";

export type ImportacionResultado = { ok: true; id: string } | { ok: false; error: string };

const fallo = (error: unknown): ImportacionResultado => ({
  ok: false,
  error: error instanceof Error ? error.message : "Error desconocido",
});

function revalidar(empresaId: string, docId?: string, carpetaId?: string | null) {
  revalidatePath(`/panel/${empresaId}/compras/importaciones`);
  revalidatePath(`/panel/${empresaId}/compras/din`);
  if (carpetaId) revalidatePath(`/panel/${empresaId}/compras/importaciones/${carpetaId}`);
  if (docId) revalidatePath(`/panel/${empresaId}/compras/documentos/${docId}`);
}

export async function crearCarpetaImportacionAction(empresaId: string, input: CarpetaImportacionInput): Promise<ImportacionResultado> {
  const session = await requirePermiso(empresaId, "compras.documentos.crear");
  const parsed = carpetaImportacionSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    const carpeta = await crearCarpetaImportacion(empresaId, parsed.data, auditCtx(session));
    revalidar(empresaId);
    return { ok: true, id: carpeta.id };
  } catch (error) {
    return fallo(error);
  }
}

export async function cambiarEstadoCarpetaAction(empresaId: string, carpetaId: string, estado: "abierta" | "cerrada"): Promise<ImportacionResultado> {
  const session = await requirePermiso(empresaId, "compras.documentos.editar");
  if (!uuid.safeParse(carpetaId).success || (estado !== "abierta" && estado !== "cerrada")) return { ok: false, error: "Datos inválidos" };
  try {
    await cambiarEstadoCarpeta(empresaId, carpetaId, estado, auditCtx(session));
    revalidar(empresaId, undefined, carpetaId);
    return { ok: true, id: carpetaId };
  } catch (error) {
    return fallo(error);
  }
}

/** Pone o saca (null) un documento de compra de una carpeta. No cambia la contabilidad. */
export async function asignarCarpetaAction(empresaId: string, documentoId: string, carpetaId: string | null): Promise<ImportacionResultado> {
  const session = await requirePermiso(empresaId, "compras.documentos.editar");
  if (!uuid.safeParse(documentoId).success || (carpetaId !== null && !uuid.safeParse(carpetaId).success)) return { ok: false, error: "Datos inválidos" };
  try {
    await asignarCarpetaDocumento(empresaId, documentoId, carpetaId, auditCtx(session));
    revalidar(empresaId, documentoId, carpetaId);
    return { ok: true, id: documentoId };
  } catch (error) {
    return fallo(error);
  }
}

export async function crearDinAction(empresaId: string, input: CrearDinInput): Promise<ImportacionResultado> {
  const session = await requirePermiso(empresaId, "compras.documentos.crear");
  const parsed = crearDinSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    const doc = await crearDin(empresaId, parsed.data, auditCtx(session));
    revalidar(empresaId, doc.id, doc.carpetaId);
    return { ok: true, id: doc.id };
  } catch (error) {
    return fallo(error);
  }
}

export async function vistaPreviaPrecioEntregaAction(
  empresaId: string,
  input: PrecioEntregaInput,
): Promise<{ ok: true; data: VistaPreviaPrecioEntrega } | { ok: false; error: string }> {
  await requirePermiso(empresaId, "compras.documentos.crear");
  const parsed = precioEntregaSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    return { ok: true, data: await vistaPreviaPrecioEntrega(empresaId, parsed.data) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Error desconocido" };
  }
}

export async function crearPrecioEntregaAction(empresaId: string, input: PrecioEntregaInput): Promise<ImportacionResultado> {
  const session = await requirePermiso(empresaId, "compras.documentos.crear");
  const parsed = precioEntregaSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    const pe = await crearPrecioEntrega(empresaId, parsed.data, auditCtx(session));
    revalidar(empresaId, undefined, pe.carpetaId);
    return { ok: true, id: pe.id };
  } catch (error) {
    return fallo(error);
  }
}

export async function anularPrecioEntregaAction(empresaId: string, carpetaId: string, id: string, fechaReversa: string): Promise<ImportacionResultado> {
  const session = await requirePermiso(empresaId, "compras.documentos.anular");
  if (!uuid.safeParse(id).success || !uuid.safeParse(carpetaId).success || !fechaISO.safeParse(fechaReversa).success) return { ok: false, error: "Datos inválidos" };
  try {
    await anularPrecioEntrega(empresaId, id, fechaReversa, auditCtx(session));
    revalidar(empresaId, undefined, carpetaId);
    return { ok: true, id };
  } catch (error) {
    return fallo(error);
  }
}
