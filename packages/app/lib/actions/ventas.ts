"use server";

import {
  actualizarFechasDocumentoVenta,
  anularDocumentoVenta,
  contabilizarDocumentoVenta,
  crearNotaCreditoDesdeFactura,
  descartarBorradorDocumentoVenta,
  crearYGuardarDocumentoVenta,
  guardarDocumentoVentaYFinalizar,
  listarAuditoriaDeRegistro,
  obtenerAsientoVentaContabilizado,
  obtenerDocumentoVentaConLineas,
  vistaPreviaAsientoVenta,
} from "@erp/db";
import {
  anularDocumentoVentaSchema,
  crearDocumentoVentaSchema,
  emitirNotaCreditoSchema,
  guardarDocumentoVentaSchema,
  type AnularDocumentoVentaInput,
  type CrearDocumentoVentaInput,
  type GuardarDocumentoVentaInput,
} from "@erp/shared";
import { revalidatePath } from "next/cache";
import { auditCtx, requirePermiso } from "@/lib/auth-helpers";

export type DocVentaResultado =
  | { ok: true; docId: string; contabilizado?: boolean }
  | { ok: false; error: string };
export type DocVentaAccionResultado = { ok: true } | { ok: false; error: string };

function mensajeError(error: unknown): string {
  if (!(error instanceof Error)) return "Error desconocido";
  const texto = `${error.message} ${error.cause instanceof Error ? error.cause.message : ""}`;
  if (texto.includes("documentos_venta_empresa_tipo_folio_unique")) {
    return "Ya existe un documento de ese tipo con ese folio.";
  }
  return error.message;
}

function rev(empresaId: string, docId?: string) {
  for (const slug of ["facturas", "notas-credito", "notas-debito"]) {
    revalidatePath(`/panel/${empresaId}/ventas/${slug}`);
  }
  if (docId) revalidatePath(`/panel/${empresaId}/ventas/documentos/${docId}`);
}

/** Las facturas de venta no tienen borrador: guardar siempre las contabiliza. */
const finalizaAlGuardar = (clase: string, finalizar?: boolean) => clase === "Factura" || !!finalizar;

export async function guardarDocumentoVentaAction(
  empresaId: string,
  docId: string,
  input: GuardarDocumentoVentaInput,
  opciones: { finalizar?: boolean } = {},
): Promise<DocVentaResultado> {
  const session = await requirePermiso(empresaId, "ventas.documentos.crear");
  const parsed = guardarDocumentoVentaSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  }
  try {
    const detalle = await obtenerDocumentoVentaConLineas(docId, empresaId);
    if (!detalle) return { ok: false, error: "El documento no existe." };
    const r = await guardarDocumentoVentaYFinalizar(
      docId,
      empresaId,
      parsed.data,
      auditCtx(session),
      finalizaAlGuardar(detalle.documento.clase, opciones.finalizar),
    );
    rev(empresaId, docId);
    return { ok: true, docId, ...r };
  } catch (error) {
    return { ok: false, error: mensajeError(error) };
  }
}

/** Alta y guardado en un solo paso: el documento no existe hasta que se guarda con éxito. */
export async function crearYGuardarDocumentoVentaAction(
  empresaId: string,
  clase: CrearDocumentoVentaInput["clase"],
  input: GuardarDocumentoVentaInput,
  opciones: { finalizar?: boolean } = {},
): Promise<DocVentaResultado> {
  const session = await requirePermiso(empresaId, "ventas.documentos.crear");
  const claseValida = crearDocumentoVentaSchema.shape.clase.safeParse(clase);
  const parsed = guardarDocumentoVentaSchema.safeParse(input);
  if (!claseValida.success) return { ok: false, error: "Clase de documento inválida" };
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  }
  try {
    const r = await crearYGuardarDocumentoVenta(
      empresaId,
      claseValida.data,
      parsed.data,
      auditCtx(session),
      finalizaAlGuardar(claseValida.data, opciones.finalizar),
    );
    rev(empresaId, r.docId);
    return { ok: true, ...r };
  } catch (error) {
    return { ok: false, error: mensajeError(error) };
  }
}

const fechaIso = /^\d{4}-\d{2}-\d{2}$/;

/** Vencimiento y contabilización: lo único editable de una factura ya contabilizada. */
export async function actualizarFechasDocumentoVentaAction(
  empresaId: string,
  docId: string,
  input: { fechaVencimiento: string; fechaContabilizacion: string },
): Promise<DocVentaAccionResultado> {
  const session = await requirePermiso(empresaId, "ventas.documentos.editar");
  if (!fechaIso.test(input.fechaVencimiento) || !fechaIso.test(input.fechaContabilizacion)) {
    return { ok: false, error: "Indica fechas válidas." };
  }
  try {
    await actualizarFechasDocumentoVenta(docId, empresaId, input, auditCtx(session));
    rev(empresaId, docId);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: mensajeError(error) };
  }
}

export async function emitirNotaCreditoDesdeFacturaAction(
  empresaId: string,
  facturaId: string,
  tipoDocumentoId: string,
  montoMaximo: number,
): Promise<DocVentaResultado> {
  const session = await requirePermiso(empresaId, "ventas.documentos.crear");
  const parsed = emitirNotaCreditoSchema.safeParse({ facturaId, tipoDocumentoId, montoMaximo });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  }
  try {
    const doc = await crearNotaCreditoDesdeFactura(
      empresaId,
      parsed.data.facturaId,
      parsed.data.tipoDocumentoId,
      parsed.data.montoMaximo,
      auditCtx(session),
    );
    rev(empresaId, facturaId);
    return { ok: true, docId: doc.id };
  } catch (error) {
    return { ok: false, error: mensajeError(error) };
  }
}

export type AsientoVistaLinea = {
  cuenta: string;
  centroCosto: string | null;
  glosa: string | null;
  debe: number;
  haber: number;
};
export type AsientoVistaDTO = {
  asientoId?: string;
  modo: "real" | "previa";
  correlativo?: number;
  fecha: string;
  glosa: string;
  lineas: AsientoVistaLinea[];
  totalDebe: number;
  totalHaber: number;
  cuadra: boolean;
  errores: string[];
};
export type VerAsientoResultado =
  | { ok: true; data: AsientoVistaDTO }
  | { ok: false; error: string };

/** Asiento real si el documento tiene uno; si no, vista previa calculada con validaciones. */
export async function verAsientoVentaAction(
  empresaId: string,
  docId: string,
): Promise<VerAsientoResultado> {
  await requirePermiso(empresaId, "ventas.documentos.consultar");
  try {
    const detalle = await obtenerDocumentoVentaConLineas(docId, empresaId);
    if (!detalle) return { ok: false, error: "El documento no existe" };
    if (detalle.documento.asientoId) {
      const real = await obtenerAsientoVentaContabilizado(detalle.documento.asientoId, empresaId);
      if (real) return { ok: true, data: real };
    }
    const previa = await vistaPreviaAsientoVenta(empresaId, docId);
    return { ok: true, data: previa };
  } catch (error) {
    return { ok: false, error: mensajeError(error) };
  }
}

export type HistorialFila = {
  id: string;
  creadoEn: string;
  usuarioNombre: string;
  accion: string;
  motivo: string | null;
  valoresAnteriores: Record<string, unknown> | null;
  valoresNuevos: Record<string, unknown> | null;
};
export type HistorialResultado =
  | { ok: true; filas: HistorialFila[] }
  | { ok: false; error: string };

/** Bitácora de modificaciones de este documento de venta. */
export async function historialDocumentoVentaAction(
  empresaId: string,
  docId: string,
): Promise<HistorialResultado> {
  await requirePermiso(empresaId, "ventas.documentos.consultar");
  try {
    const filas = await listarAuditoriaDeRegistro(empresaId, "documentos_venta", docId);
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

export async function reintentarFacturaPendienteAction(
  empresaId: string,
  docId: string,
): Promise<DocVentaAccionResultado> {
  const session = await requirePermiso(empresaId, "ventas.documentos.crear");
  try {
    await contabilizarDocumentoVenta(docId, empresaId, auditCtx(session));
    rev(empresaId, docId);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: mensajeError(error) };
  }
}

export async function descartarFacturaPendienteAction(
  empresaId: string,
  docId: string,
): Promise<DocVentaAccionResultado> {
  const session = await requirePermiso(empresaId, "ventas.documentos.editar");
  try {
    await descartarBorradorDocumentoVenta(
      docId,
      empresaId,
      "Factura pendiente descartada por el usuario",
      auditCtx(session),
    );
    rev(empresaId, docId);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: mensajeError(error) };
  }
}

export async function anularDocumentoVentaAction(
  empresaId: string,
  docId: string,
  input: AnularDocumentoVentaInput,
): Promise<DocVentaAccionResultado> {
  const session = await requirePermiso(empresaId, "ventas.documentos.anular");
  const parsed = anularDocumentoVentaSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos" };
  }
  try {
    await anularDocumentoVenta(
      docId,
      empresaId,
      parsed.data.motivo,
      parsed.data.fechaReversa,
      auditCtx(session),
    );
    rev(empresaId, docId);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: mensajeError(error) };
  }
}
