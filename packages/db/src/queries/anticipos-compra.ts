/**
 * Saldos de anticipos a proveedores: cuánto se ha pagado, cuánto se ha descontado en facturas
 * y cuánto queda disponible. Solo se puede aplicar lo pagado.
 */
import { and, asc, eq, inArray, lte, ne, sql } from "drizzle-orm";
import { db } from "../client";
import type { Tx } from "../client";
import { compraAnticiposAplicaciones, documentosCompra, pagos, pagosDocumentos } from "../schema";

type Exec = Pick<typeof db, "select"> | Tx;

const redondear = (n: number) => Math.round(n * 100) / 100;

/** Aplicaciones vigentes (de facturas contabilizadas), por factura o por anticipo. */
export async function aplicacionesVigentes(
  exec: Exec,
  empresaId: string,
  por: "facturaId" | "anticipoId",
  ids: string[],
  excluirFacturaId?: string,
) {
  if (ids.length === 0) return [];
  return exec
    .select({
      facturaId: compraAnticiposAplicaciones.facturaId,
      anticipoId: compraAnticiposAplicaciones.anticipoId,
      monto: compraAnticiposAplicaciones.monto,
      proveedor: compraAnticiposAplicaciones.montoProveedorFuncional,
      anticipo: compraAnticiposAplicaciones.montoAnticipoFuncional,
    })
    .from(compraAnticiposAplicaciones)
    .innerJoin(documentosCompra, eq(documentosCompra.id, compraAnticiposAplicaciones.facturaId))
    .where(and(
      eq(documentosCompra.empresaId, empresaId),
      eq(documentosCompra.estado, "contabilizado"),
      inArray(compraAnticiposAplicaciones[por], ids),
      ...(excluirFacturaId ? [ne(compraAnticiposAplicaciones.facturaId, excluirFacturaId)] : []),
    ));
}

export type SaldoAnticipo = { total: number; pagado: number; aplicado: number; disponible: number };

export async function saldosAnticipos(
  exec: Exec,
  empresaId: string,
  ids: string[],
  excluirFacturaId?: string,
  /** Cuenta solo lo pagado hasta esta fecha contable. */
  pagadoHasta?: string,
): Promise<Map<string, SaldoAnticipo>> {
  const out = new Map<string, SaldoAnticipo>();
  if (ids.length === 0) return out;
  const docs = await exec
    .select({ id: documentosCompra.id, total: documentosCompra.montoTotal })
    .from(documentosCompra)
    .where(and(eq(documentosCompra.empresaId, empresaId), inArray(documentosCompra.id, ids)));
  const pagosAplicados = await exec
    .select({ id: pagosDocumentos.documentoCompraId, monto: pagosDocumentos.montoAplicado })
    .from(pagosDocumentos)
    .innerJoin(pagos, eq(pagos.id, pagosDocumentos.pagoId))
    .where(and(eq(pagos.empresaId, empresaId), eq(pagos.estado, "contabilizado"), inArray(pagosDocumentos.documentoCompraId, ids), ...(pagadoHasta ? [lte(pagos.fechaContabilizacion, pagadoHasta)] : [])));
  const aplicaciones = await aplicacionesVigentes(exec, empresaId, "anticipoId", ids, excluirFacturaId);
  for (const d of docs) {
    const pagado = redondear(pagosAplicados.filter((p) => p.id === d.id).reduce((a, p) => a + Number(p.monto), 0));
    const aplicado = redondear(aplicaciones.filter((p) => p.anticipoId === d.id).reduce((a, p) => a + Number(p.monto), 0));
    out.set(d.id, { total: Number(d.total), pagado, aplicado, disponible: redondear(pagado - aplicado) });
  }
  return out;
}

export type AnticipoDisponible = { id: string; numeroInterno: string | null; fechaEmision: string; disponible: number };

/** Anticipos de un proveedor con saldo para descontar en una factura de la misma moneda. */
export async function listarAnticiposDisponibles(
  empresaId: string,
  terceroId: string,
  monedaId: string,
  excluirFacturaId?: string,
): Promise<AnticipoDisponible[]> {
  const docs = await db
    .select({ id: documentosCompra.id, numeroInterno: documentosCompra.numeroInterno, fechaEmision: documentosCompra.fechaEmision })
    .from(documentosCompra)
    .where(and(
      eq(documentosCompra.empresaId, empresaId),
      eq(documentosCompra.docTipo, "anticipo"),
      eq(documentosCompra.estado, "contabilizado"),
      eq(documentosCompra.terceroId, terceroId),
      eq(documentosCompra.monedaId, monedaId),
    ))
    .orderBy(asc(documentosCompra.fechaEmision), asc(documentosCompra.numeroInterno));
  const saldos = await saldosAnticipos(db, empresaId, docs.map((d) => d.id), excluirFacturaId);
  return docs
    .map((d) => ({ ...d, disponible: saldos.get(d.id)?.disponible ?? 0 }))
    .filter((d) => d.disponible > 0.005);
}

/** Anticipos descontados (o por descontar) en una factura, para mostrarlos en su ficha. */
export async function anticiposDeFactura(empresaId: string, facturaId: string) {
  const filas = await db
    .select({
      anticipoId: compraAnticiposAplicaciones.anticipoId,
      numeroInterno: documentosCompra.numeroInterno,
      monto: compraAnticiposAplicaciones.monto,
    })
    .from(compraAnticiposAplicaciones)
    .innerJoin(documentosCompra, eq(documentosCompra.id, compraAnticiposAplicaciones.anticipoId))
    .where(and(eq(documentosCompra.empresaId, empresaId), eq(compraAnticiposAplicaciones.facturaId, facturaId)));
  return filas.map((f) => ({ ...f, monto: Number(f.monto) }));
}

/** Anticipos pedidos sobre una orden de compra, con lo pagado y descontado de cada uno. */
export async function anticiposDePedido(empresaId: string, pedidoId: string) {
  const docs = await db
    .select({ id: documentosCompra.id, numeroInterno: documentosCompra.numeroInterno, fechaEmision: documentosCompra.fechaEmision, estado: documentosCompra.estado })
    .from(documentosCompra)
    .where(and(eq(documentosCompra.empresaId, empresaId), eq(documentosCompra.pedidoAnticipoId, pedidoId)))
    .orderBy(asc(documentosCompra.fechaEmision), asc(documentosCompra.numeroInterno));
  const saldos = await saldosAnticipos(db, empresaId, docs.map((d) => d.id));
  return docs.map((d) => ({ ...d, ...(saldos.get(d.id) ?? { total: 0, pagado: 0, aplicado: 0, disponible: 0 }) }));
}

/** Facturas contabilizadas en las que se descontó un anticipo. */
export async function facturasDeAnticipo(empresaId: string, anticipoId: string) {
  const filas = await db
    .select({
      facturaId: compraAnticiposAplicaciones.facturaId,
      numeroInterno: documentosCompra.numeroInterno,
      monto: compraAnticiposAplicaciones.monto,
    })
    .from(compraAnticiposAplicaciones)
    .innerJoin(documentosCompra, eq(documentosCompra.id, compraAnticiposAplicaciones.facturaId))
    .where(and(
      eq(documentosCompra.empresaId, empresaId),
      eq(documentosCompra.estado, "contabilizado"),
      eq(compraAnticiposAplicaciones.anticipoId, anticipoId),
    ));
  return filas.map((f) => ({ ...f, monto: Number(f.monto) }));
}

/**
 * Lo descontado en cada factura que no estaba pagado a su fecha, por "anticipo|factura".
 * `sinPagoId` calcula cómo quedaría al anular ese pago.
 */
export async function descubiertoDeAnticipos(exec: Exec, empresaId: string, anticipoIds: string[], sinPagoId?: string): Promise<Map<string, number>> {
  const descubierto = new Map<string, number>();
  if (!anticipoIds.length) return descubierto;
  const fechaDoc = sql<string>`coalesce(${documentosCompra.fechaContabilizacion}, ${documentosCompra.fechaEmision})`;
  const aplicaciones = await exec
    .select({ anticipoId: compraAnticiposAplicaciones.anticipoId, facturaId: compraAnticiposAplicaciones.facturaId, monto: compraAnticiposAplicaciones.monto, fecha: fechaDoc })
    .from(compraAnticiposAplicaciones)
    .innerJoin(documentosCompra, eq(documentosCompra.id, compraAnticiposAplicaciones.facturaId))
    .where(and(eq(documentosCompra.empresaId, empresaId), eq(documentosCompra.estado, "contabilizado"), inArray(compraAnticiposAplicaciones.anticipoId, anticipoIds)));
  const pagados = await exec
    .select({ anticipoId: pagosDocumentos.documentoCompraId, pagoId: pagos.id, monto: pagosDocumentos.montoAplicado, fecha: pagos.fechaContabilizacion })
    .from(pagosDocumentos)
    .innerJoin(pagos, eq(pagos.id, pagosDocumentos.pagoId))
    .where(and(eq(pagos.empresaId, empresaId), eq(pagos.estado, "contabilizado"), inArray(pagosDocumentos.documentoCompraId, anticipoIds)));
  const anticipos = await exec
    .select({ id: documentosCompra.id, fecha: fechaDoc })
    .from(documentosCompra)
    .where(and(eq(documentosCompra.empresaId, empresaId), inArray(documentosCompra.id, anticipoIds)));
  const suma = (filas: { monto: string }[]) => filas.reduce((a, f) => a + Number(f.monto), 0);
  for (const a of anticipos) {
    const suyas = aplicaciones.filter((x) => x.anticipoId === a.id);
    for (const { facturaId, fecha } of suyas) {
      const aplicado = suma(suyas.filter((x) => x.fecha <= fecha));
      // Un anticipo posterior a la factura no la respalda en nada.
      const pagado = a.fecha > fecha ? 0 : suma(pagados.filter((p) => p.anticipoId === a.id && p.pagoId !== sinPagoId && p.fecha <= fecha));
      descubierto.set(`${a.id}|${facturaId}`, Math.max(0, redondear(aplicado - pagado)));
    }
  }
  return descubierto;
}

/** El cambio deja sin respaldo a alguna factura, o a una que ya lo tenía incompleto le falta más. */
export const agravaDescubierto = (antes: Map<string, number>, despues: Map<string, number>) =>
  [...despues].some(([clave, monto]) => monto > (antes.get(clave) ?? 0) + 0.005);
