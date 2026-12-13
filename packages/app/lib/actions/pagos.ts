"use server";

import {
  anularPago,
  aplicarSaldoPago,
  listarAuditoriaDeRegistro,
  listarDocumentosAbiertos,
  quitarAplicacionPago,
  registrarPago,
  type DocumentoAbierto,
} from "@erp/db";
import {
  anularPagoSchema,
  aplicarSaldoSchema,
  registrarPagoSchema,
  type AnularPagoInput,
  type AplicacionPagoInput,
  type PagoTipo,
  type RegistrarPagoInput,
} from "@erp/shared";
import { revalidatePath } from "next/cache";
import type { HistorialResultado } from "@/lib/actions/ventas";
import { auditCtx, obtenerAccesoEmpresa, requirePermiso } from "@/lib/auth-helpers";
import { PAGO_META } from "@/lib/pagos";

export type PagoResultado = { ok: true; pagoId: string } | { ok: false; error: string };

function mensajeError(error: unknown): string {
  return error instanceof Error ? error.message : "Error desconocido";
}


function revalidar(empresaId: string) {
  for (const m of Object.values(PAGO_META)) revalidatePath(`/panel/${empresaId}/tesoreria/${m.slug}`);
  for (const slug of ["facturas", "notas-debito", "anticipos", "din"]) {
    revalidatePath(`/panel/${empresaId}/compras/${slug}`);
    revalidatePath(`/panel/${empresaId}/ventas/${slug}`);
  }
}

/** Facturas y notas de débito con saldo del tercero (ventas para cobros, compras para pagos). */
export async function documentosAbiertosAction(
  empresaId: string,
  tipo: PagoTipo,
  terceroId: string,
): Promise<{ ok: true; documentos: DocumentoAbierto[] } | { ok: false; error: string }> {
  await requirePermiso(empresaId, "tesoreria.pagos.crear");
  try {
    return { ok: true, documentos: await listarDocumentosAbiertos(empresaId, tipo, terceroId) };
  } catch (error) {
    return { ok: false, error: mensajeError(error) };
  }
}

async function registrar(empresaId: string, session: Awaited<ReturnType<typeof requirePermiso>>, input: RegistrarPagoInput): Promise<PagoResultado> {
  try {
    const { pago } = await registrarPago(empresaId, input, auditCtx(session));
    revalidar(empresaId);
    return { ok: true, pagoId: pago.id };
  } catch (error) {
    return { ok: false, error: mensajeError(error) };
  }
}

/** Registra el pago y lo contabiliza en el mismo paso. */
export async function registrarPagoAction(
  empresaId: string,
  input: RegistrarPagoInput,
): Promise<PagoResultado> {
  const session = await requirePermiso(empresaId, "tesoreria.pagos.crear");
  const parsed = registrarPagoSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  // Conciliar tiene su propio permiso: solo se hace por `registrarPagoDesdeCartolaAction`.
  return registrar(empresaId, session, { ...parsed.data, movimientoCartolaId: null });
}

/** Registra un movimiento que vino en la cartola y lo deja conciliado. */
export async function registrarPagoDesdeCartolaAction(
  empresaId: string,
  input: RegistrarPagoInput,
): Promise<PagoResultado> {
  const session = await requirePermiso(empresaId, "tesoreria.pagos.crear");
  const acceso = await obtenerAccesoEmpresa(empresaId);
  if (!acceso?.permisos.has("bancos.conciliacion.conciliar")) {
    return { ok: false, error: "No tienes permiso para conciliar en esta empresa" };
  }
  const parsed = registrarPagoSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  if (!parsed.data.movimientoCartolaId) return { ok: false, error: "Falta el movimiento de cartola" };
  const resultado = await registrar(empresaId, session, parsed.data);
  if (resultado.ok) revalidatePath(`/panel/${empresaId}/tesoreria/conciliacion`);
  return resultado;
}

export async function anularPagoAction(
  empresaId: string,
  pagoId: string,
  input: AnularPagoInput,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const session = await requirePermiso(empresaId, "tesoreria.pagos.anular");
  const parsed = anularPagoSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    await anularPago(pagoId, empresaId, parsed.data.motivo, auditCtx(session));
    revalidar(empresaId);
    revalidatePath(`/panel/${empresaId}/tesoreria`, "layout");
    return { ok: true };
  } catch (error) {
    return { ok: false, error: mensajeError(error) };
  }
}

/** Aplica a documentos lo que el cobro o pago dejó a cuenta. */
export async function aplicarSaldoPagoAction(
  empresaId: string,
  pagoId: string,
  aplicaciones: AplicacionPagoInput[],
): Promise<{ ok: true } | { ok: false; error: string }> {
  const session = await requirePermiso(empresaId, "tesoreria.pagos.crear");
  const parsed = aplicarSaldoSchema.safeParse(aplicaciones);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  try {
    await aplicarSaldoPago(empresaId, pagoId, parsed.data, auditCtx(session));
    revalidar(empresaId);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: mensajeError(error) };
  }
}

export async function quitarAplicacionPagoAction(
  empresaId: string,
  pagoId: string,
  documentoId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const session = await requirePermiso(empresaId, "tesoreria.pagos.anular");
  try {
    await quitarAplicacionPago(empresaId, pagoId, documentoId, auditCtx(session));
    revalidar(empresaId);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: mensajeError(error) };
  }
}

/** Bitácora de modificaciones de este registro de tesorería. */
export async function historialPagoAction(empresaId: string, registroId: string): Promise<HistorialResultado> {
  await requirePermiso(empresaId, "tesoreria.pagos.consultar");
  try {
    const filas = await listarAuditoriaDeRegistro(empresaId, "pagos", registroId);
    return {
      ok: true,
      filas: filas.map((f) => ({
        id: f.id,
        creadoEn: f.creadoEn.toISOString(),
        usuarioNombre: f.usuarioNombre,
        accion: f.accion,
        motivo: f.motivo,
        valoresAnteriores: (f.valoresAnteriores as Record<string, unknown> | null) ?? null,
        valoresNuevos: (f.valoresNuevos as Record<string, unknown> | null) ?? null,
      })),
    };
  } catch (error) {
    return { ok: false, error: mensajeError(error) };
  }
}
