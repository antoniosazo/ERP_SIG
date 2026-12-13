/**
 * Traslados entre almacenes. No mueven el total de la empresa ni el costo promedio, así que no
 * generan asiento: solo cambian en qué almacén está la mercadería.
 */
import { anularTrasladoSchema, trasladoSchema, type AnularTrasladoInput, type TrasladoInput } from "@erp/shared";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "../client";
import type { Tx } from "../client";
import { productos, stockMovimientos, trasladosStock, trasladosStockLineas } from "../schema";
import { bloquearOperaciones } from "./bloqueos";
import { bloquearEmpresa, resolverAlmacen } from "./almacenes";
import { registrarAuditoria, type AuditoriaCtx } from "./auditoria";
import { periodoDe } from "./periodos";
import { aplicarTrasladoStock } from "./stock";

const BLOQUEA = new Set(["Bloqueado", "Bloqueado excepto ventas"]);

async function exigirPeriodo(empresaId: string, fecha: string) {
  const periodo = await periodoDe(empresaId, fecha);
  if (!periodo) throw new Error("No hay un periodo contable para esa fecha. Genera el ejercicio.");
  if (BLOQUEA.has(periodo.estado)) throw new Error(`El periodo ${periodo.anio}-${String(periodo.mes).padStart(2, "0")} está bloqueado.`);
}

/** El Kardex se ordena por fecha: un traslado anterior a otro movimiento dejaría mal sus saldos. */
async function exigirFechaAlDia(tx: Tx, empresaId: string, productoIds: string[], fecha: string) {
  const [ultimo] = await tx
    .select({ fecha: sql<string | null>`max(${stockMovimientos.fecha})` })
    .from(stockMovimientos)
    .where(and(eq(stockMovimientos.empresaId, empresaId), inArray(stockMovimientos.productoId, productoIds)));
  if (ultimo?.fecha && fecha < ultimo.fecha) {
    throw new Error(`La fecha no puede ser anterior al último movimiento de stock de estos productos (${ultimo.fecha}).`);
  }
}

export async function crearTraslado(empresaId: string, entrada: TrasladoInput, ctx: AuditoriaCtx) {
  const input = trasladoSchema.parse(entrada);
  await exigirPeriodo(empresaId, input.fecha);
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    // Serializa la numeración y los cambios de almacenes de la empresa.
    await bloquearEmpresa(tx, empresaId);
    const origen = await resolverAlmacen(tx, empresaId, input.almacenOrigenId);
    const destino = await resolverAlmacen(tx, empresaId, input.almacenDestinoId);

    const cantidades = new Map<string, number>();
    for (const l of input.lineas) cantidades.set(l.productoId, (cantidades.get(l.productoId) ?? 0) + l.cantidad);
    // Mismo orden siempre, para que dos traslados no se bloqueen entre sí.
    const ids = [...cantidades.keys()].sort();
    const validos = await tx
      .select({ id: productos.id })
      .from(productos)
      .where(and(eq(productos.empresaId, empresaId), eq(productos.esInventario, true), inArray(productos.id, ids)));
    if (validos.length !== ids.length) throw new Error("Solo se trasladan productos de inventario de esta empresa.");
    await exigirFechaAlDia(tx, empresaId, ids, input.fecha);

    const prefijo = `TRA-${input.fecha.slice(0, 4)}-`;
    const existentes = await tx.select({ codigo: trasladosStock.codigo }).from(trasladosStock).where(eq(trasladosStock.empresaId, empresaId));
    const ultimo = existentes.filter((t) => t.codigo.startsWith(prefijo)).reduce((a, t) => Math.max(a, Number(t.codigo.slice(prefijo.length)) || 0), 0);
    const codigo = `${prefijo}${String(ultimo + 1).padStart(3, "0")}`;
    const [traslado] = await tx
      .insert(trasladosStock)
      .values({
        empresaId,
        codigo,
        fecha: input.fecha,
        almacenOrigenId: origen.id,
        almacenDestinoId: destino.id,
        folioGuia: input.folioGuia || null,
        glosa: input.glosa || null,
        usuarioCreacionId: ctx.usuarioId,
      })
      .returning();
    if (!traslado) throw new Error("No se pudo crear el traslado");
    await tx
      .insert(trasladosStockLineas)
      .values([...cantidades].map(([productoId, cantidad], i) => ({ trasladoId: traslado.id, numeroLinea: i, productoId, cantidad: cantidad.toString() })));

    const glosa = `Traslado ${codigo} — ${origen.codigo} → ${destino.codigo}`;
    for (const productoId of ids) {
      await aplicarTrasladoStock(tx, empresaId, productoId, {
        cantidad: cantidades.get(productoId)!,
        origenAlmacenId: origen.id,
        destinoAlmacenId: destino.id,
        fecha: input.fecha,
        origenTabla: "traslados_stock",
        origenId: traslado.id,
        glosa,
      });
    }
    await registrarAuditoria(tx, { empresaId, ctx, tabla: "traslados_stock", registroId: traslado.id, etiqueta: codigo, accion: "crear", despues: traslado });
    return traslado;
  });
}

/** Devuelve la mercadería al origen. Falla si en el destino ya no está. */
export async function anularTraslado(empresaId: string, id: string, entrada: AnularTrasladoInput, ctx: AuditoriaCtx) {
  const { motivo, fechaReversa } = anularTrasladoSchema.parse(entrada);
  await exigirPeriodo(empresaId, fechaReversa);
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    await bloquearEmpresa(tx, empresaId);
    const propio = and(eq(trasladosStock.id, id), eq(trasladosStock.empresaId, empresaId));
    const [antes] = await tx.select().from(trasladosStock).where(propio).for("update");
    if (!antes) throw new Error("El traslado no existe en esta empresa.");
    if (antes.estado === "anulado") throw new Error("El traslado ya está anulado.");
    if (fechaReversa < antes.fecha) throw new Error("La fecha de reversa no puede ser anterior a la del traslado.");
    const origen = await resolverAlmacen(tx, empresaId, antes.almacenOrigenId);
    const destino = await resolverAlmacen(tx, empresaId, antes.almacenDestinoId);
    const lineas = await tx.select().from(trasladosStockLineas).where(eq(trasladosStockLineas.trasladoId, id));
    const ids = lineas.map((l) => l.productoId).sort();
    await exigirFechaAlDia(tx, empresaId, ids, fechaReversa);

    const glosa = `Anulación traslado ${antes.codigo} — ${destino.codigo} → ${origen.codigo}`;
    for (const productoId of ids) {
      await aplicarTrasladoStock(tx, empresaId, productoId, {
        cantidad: Number(lineas.find((l) => l.productoId === productoId)!.cantidad),
        origenAlmacenId: destino.id,
        destinoAlmacenId: origen.id,
        fecha: fechaReversa,
        origenTabla: "traslados_stock",
        origenId: id,
        glosa,
      });
    }
    const [traslado] = await tx
      .update(trasladosStock)
      .set({ estado: "anulado", fechaReversa, motivoAnulacion: motivo, updatedAt: new Date() })
      .where(propio)
      .returning();
    await registrarAuditoria(tx, { empresaId, ctx: { ...ctx, motivo }, tabla: "traslados_stock", registroId: id, etiqueta: antes.codigo, accion: "cambio_estado", antes, despues: traslado });
    return traslado!;
  });
}

/** Traslados de la empresa con sus líneas, más recientes primero. */
export async function listarTraslados(empresaId: string) {
  const traslados = await db.select().from(trasladosStock).where(eq(trasladosStock.empresaId, empresaId)).orderBy(desc(trasladosStock.fecha), desc(trasladosStock.createdAt));
  if (!traslados.length) return [];
  const lineas = await db
    .select({
      trasladoId: trasladosStockLineas.trasladoId,
      productoId: trasladosStockLineas.productoId,
      cantidad: trasladosStockLineas.cantidad,
      codigo: productos.codigo,
      nombre: productos.nombre,
    })
    .from(trasladosStockLineas)
    .innerJoin(productos, eq(productos.id, trasladosStockLineas.productoId))
    .where(inArray(trasladosStockLineas.trasladoId, traslados.map((t) => t.id)))
    .orderBy(asc(trasladosStockLineas.numeroLinea));
  return traslados.map((t) => ({ ...t, lineas: lineas.filter((l) => l.trasladoId === t.id) }));
}
