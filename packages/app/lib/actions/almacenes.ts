"use server";

import { actualizarAlmacen, crearAlmacen } from "@erp/db";
import { crearAlmacenSchema, editarAlmacenSchema, type CrearAlmacenInput, type EditarAlmacenInput } from "@erp/shared";
import { revalidatePath } from "next/cache";
import { auditCtx, requirePermiso } from "@/lib/auth-helpers";

export type AlmacenResultado = { ok: true; almacenId: string } | { ok: false; error: string };

function mensajeError(error: unknown): string {
  if (!(error instanceof Error)) return "Error desconocido";
  const texto = `${error.message} ${error.cause instanceof Error ? error.cause.message : ""}`;
  if (texto.includes("almacenes_empresa_codigo_unique")) return "Ya existe un almacén con ese código en esta empresa.";
  return error.message;
}

export async function crearAlmacenAction(empresaId: string, input: CrearAlmacenInput): Promise<AlmacenResultado> {
  const session = await requirePermiso(empresaId, "inventario.almacenes.editar");
  const parsed = crearAlmacenSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    const almacen = await crearAlmacen(empresaId, parsed.data, auditCtx(session));
    revalidatePath(`/panel/${empresaId}/inventario/almacenes`);
    return { ok: true, almacenId: almacen.id };
  } catch (error) {
    return { ok: false, error: mensajeError(error) };
  }
}

export async function editarAlmacenAction(empresaId: string, almacenId: string, input: EditarAlmacenInput): Promise<AlmacenResultado> {
  const session = await requirePermiso(empresaId, "inventario.almacenes.editar");
  const parsed = editarAlmacenSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    const almacen = await actualizarAlmacen(almacenId, empresaId, parsed.data, auditCtx(session));
    revalidatePath(`/panel/${empresaId}/inventario/almacenes`);
    return { ok: true, almacenId: almacen.id };
  } catch (error) {
    return { ok: false, error: mensajeError(error) };
  }
}
