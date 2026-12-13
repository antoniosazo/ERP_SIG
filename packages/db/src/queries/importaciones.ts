/** Carpetas de importación: agrupan los documentos de un embarque y resumen sus costos. */
import type { CarpetaImportacionInput } from "@erp/shared";
import { and, asc, desc, eq, inArray, isNull, ne, or } from "drizzle-orm";
import { db } from "../client";
import type { Tx } from "../client";
import { asientosLineas, carpetasImportacion, compraDin, documentosCompra, planCuentas, preciosEntrega, preciosEntregaFuentes, preciosEntregaLineas, terceros } from "../schema";
import { bloquearOperaciones } from "./bloqueos";
import { registrarAuditoria, type AuditoriaCtx } from "./auditoria";
import { resolverCuentaGeneral } from "./reglas-determinacion-cuenta";

const redondear = (n: number) => Math.round(n * 100) / 100;

export async function exigirCarpetaAbierta(tx: Tx, empresaId: string, carpetaId: string) {
  const [carpeta] = await tx
    .select()
    .from(carpetasImportacion)
    .where(and(eq(carpetasImportacion.id, carpetaId), eq(carpetasImportacion.empresaId, empresaId)))
    .for("update");
  if (!carpeta) throw new Error("La carpeta de importación no existe en esta empresa.");
  if (carpeta.estado !== "abierta") throw new Error(`La carpeta ${carpeta.codigo} está cerrada: reábrela para cambiarla.`);
  return carpeta;
}

/** Un documento usado en un precio de entrega vigente no se anula ni se mueve sin anular antes el reparto. */
export async function exigirSinPrecioEntrega(tx: Tx, empresaId: string, documentoIds: string[]) {
  const vigente = and(eq(preciosEntrega.empresaId, empresaId), eq(preciosEntrega.estado, "contabilizado"));
  const [comoCosto] = await tx
    .select({ codigo: preciosEntrega.codigo })
    .from(preciosEntregaFuentes)
    .innerJoin(preciosEntrega, eq(preciosEntrega.id, preciosEntregaFuentes.precioEntregaId))
    .where(and(vigente, inArray(preciosEntregaFuentes.documentoId, documentoIds)))
    .limit(1);
  const [comoRecepcion] = await tx
    .select({ codigo: preciosEntrega.codigo })
    .from(preciosEntregaLineas)
    .innerJoin(preciosEntrega, eq(preciosEntrega.id, preciosEntregaLineas.precioEntregaId))
    .where(and(vigente, inArray(preciosEntregaLineas.entradaId, documentoIds)))
    .limit(1);
  const usado = comoCosto ?? comoRecepcion;
  if (usado) throw new Error(`El documento está en el precio de entrega ${usado.codigo}: anula primero ese reparto.`);
}

export async function listarCarpetasImportacion(empresaId: string) {
  return db
    .select()
    .from(carpetasImportacion)
    .where(eq(carpetasImportacion.empresaId, empresaId))
    .orderBy(desc(carpetasImportacion.codigo));
}

export async function crearCarpetaImportacion(empresaId: string, input: CarpetaImportacionInput, ctx: AuditoriaCtx) {
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    const anio = input.fechaApertura.slice(0, 4);
    const prefijo = `IMP-${anio}-`;
    const existentes = await tx
      .select({ codigo: carpetasImportacion.codigo })
      .from(carpetasImportacion)
      .where(eq(carpetasImportacion.empresaId, empresaId));
    const ultimo = existentes
      .filter((c) => c.codigo.startsWith(prefijo))
      .reduce((max, c) => Math.max(max, Number(c.codigo.slice(prefijo.length)) || 0), 0);
    const [carpeta] = await tx
      .insert(carpetasImportacion)
      .values({
        empresaId,
        codigo: `${prefijo}${String(ultimo + 1).padStart(3, "0")}`,
        descripcion: input.descripcion,
        referencia: input.referencia || null,
        fechaApertura: input.fechaApertura,
      })
      .returning();
    if (!carpeta) throw new Error("No se pudo crear la carpeta");
    await registrarAuditoria(tx, { empresaId, ctx, tabla: "carpetas_importacion", registroId: carpeta.id, etiqueta: carpeta.codigo, accion: "crear", despues: carpeta });
    return carpeta;
  });
}

export async function cambiarEstadoCarpeta(empresaId: string, carpetaId: string, estado: "abierta" | "cerrada", ctx: AuditoriaCtx) {
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    const [antes] = await tx
      .select()
      .from(carpetasImportacion)
      .where(and(eq(carpetasImportacion.id, carpetaId), eq(carpetasImportacion.empresaId, empresaId)))
      .for("update");
    if (!antes) throw new Error("La carpeta de importación no existe en esta empresa.");
    const [despues] = await tx
      .update(carpetasImportacion)
      .set({ estado, updatedAt: new Date() })
      .where(eq(carpetasImportacion.id, carpetaId))
      .returning();
    await registrarAuditoria(tx, { empresaId, ctx, tabla: "carpetas_importacion", registroId: carpetaId, etiqueta: antes.codigo, accion: "editar", antes, despues });
  });
}

/**
 * Pone un documento en una carpeta (o lo saca con null). Al agregarlo arrastra los documentos
 * enlazados (orden, entrada, factura, anticipo) que todavía no estén en ninguna.
 */
export async function asignarCarpetaDocumento(empresaId: string, documentoId: string, carpetaId: string | null, ctx: AuditoriaCtx) {
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    const [doc] = await tx
      .select()
      .from(documentosCompra)
      .where(and(eq(documentosCompra.id, documentoId), eq(documentosCompra.empresaId, empresaId)))
      .for("update");
    if (!doc) throw new Error("El documento no existe en esta empresa.");
    if (carpetaId && doc.esApertura) throw new Error("Un saldo inicial no va en una carpeta de importación.");
    if (doc.carpetaId) await exigirCarpetaAbierta(tx, empresaId, doc.carpetaId);
    if (doc.carpetaId && doc.carpetaId !== carpetaId) await exigirSinPrecioEntrega(tx, empresaId, [doc.id]);
    const ids = [doc.id];
    if (carpetaId) {
      await exigirCarpetaAbierta(tx, empresaId, carpetaId);
      const vistos = new Set(ids);
      for (let frontera = ids.slice(); frontera.length; ) {
        const origenes = await tx
          .select({ base: documentosCompra.documentoBaseId, pedido: documentosCompra.pedidoAnticipoId })
          .from(documentosCompra)
          .where(and(eq(documentosCompra.empresaId, empresaId), inArray(documentosCompra.id, frontera)));
        const arriba = origenes.flatMap((o) => [o.base, o.pedido]).filter((x): x is string => !!x);
        const vecinos = await tx
          .select({ id: documentosCompra.id })
          .from(documentosCompra)
          .where(and(
            eq(documentosCompra.empresaId, empresaId),
            isNull(documentosCompra.carpetaId),
            ne(documentosCompra.estado, "anulado"),
            eq(documentosCompra.esApertura, false),
            or(
              inArray(documentosCompra.documentoBaseId, frontera),
              inArray(documentosCompra.pedidoAnticipoId, frontera),
              ...(arriba.length ? [inArray(documentosCompra.id, arriba)] : []),
            ),
          ));
        frontera = vecinos.map((v) => v.id).filter((id) => !vistos.has(id));
        frontera.forEach((id) => vistos.add(id));
        ids.push(...frontera);
      }
    }
    await tx.update(documentosCompra).set({ carpetaId, updatedAt: new Date() }).where(inArray(documentosCompra.id, ids));
    await registrarAuditoria(tx, {
      empresaId, ctx, tabla: "documentos_compra", registroId: doc.id, etiqueta: doc.numeroInterno ?? doc.docTipo,
      accion: "editar", antes: { carpetaId: doc.carpetaId }, despues: { carpetaId, documentos: ids.length },
    });
    return ids.length;
  });
}

const columnasDoc = {
  id: documentosCompra.id,
  docTipo: documentosCompra.docTipo,
  numeroInterno: documentosCompra.numeroInterno,
  folio: documentosCompra.folio,
  fechaEmision: documentosCompra.fechaEmision,
  estado: documentosCompra.estado,
  montoTotal: documentosCompra.montoTotal,
  montoImpuesto: documentosCompra.montoImpuesto,
  monedaId: documentosCompra.monedaId,
  tipoCambio: documentosCompra.tipoCambio,
  asientoId: documentosCompra.asientoId,
  proveedor: terceros.razonSocial,
};

/** Documentos de compra que todavía no están en ninguna carpeta. */
export async function documentosSinCarpeta(empresaId: string) {
  return db
    .select(columnasDoc)
    .from(documentosCompra)
    .innerJoin(terceros, eq(terceros.id, documentosCompra.terceroId))
    .where(and(eq(documentosCompra.empresaId, empresaId), isNull(documentosCompra.carpetaId), ne(documentosCompra.estado, "anulado"), eq(documentosCompra.esApertura, false)))
    .orderBy(desc(documentosCompra.fechaEmision), desc(documentosCompra.numeroInterno))
    .limit(200);
}

/**
 * Carpeta con sus documentos y el resumen en moneda funcional: mercadería recibida, costos
 * acumulados en la cuenta por distribuir (según los asientos) e IVA de importación.
 */
export async function obtenerCarpetaImportacion(empresaId: string, carpetaId: string) {
  const [carpeta] = await db
    .select()
    .from(carpetasImportacion)
    .where(and(eq(carpetasImportacion.id, carpetaId), eq(carpetasImportacion.empresaId, empresaId)));
  if (!carpeta) return null;
  const docs = await db
    .select(columnasDoc)
    .from(documentosCompra)
    .innerJoin(terceros, eq(terceros.id, documentosCompra.terceroId))
    .where(and(eq(documentosCompra.empresaId, empresaId), eq(documentosCompra.carpetaId, carpetaId)))
    .orderBy(asc(documentosCompra.fechaEmision), asc(documentosCompra.numeroInterno));

  const cuentaCostos = await resolverCuentaGeneral(db, empresaId, "compra", "costos_importacion");
  const [cuenta] = cuentaCostos
    ? await db.select({ codigo: planCuentas.codigoCuenta, nombre: planCuentas.nombreCuenta }).from(planCuentas).where(eq(planCuentas.id, cuentaCostos))
    : [];
  const vigentes = docs.filter((d) => d.estado === "contabilizado" || d.estado === "cerrado");
  const asientos = vigentes.map((d) => d.asientoId).filter((x): x is string => !!x);
  const cuentaGrIr = await resolverCuentaGeneral(db, empresaId, "compra", "gr_ir");
  const cuentasResumen = [cuentaCostos, cuentaGrIr].filter((x): x is string => !!x);
  const movimientos = cuentasResumen.length && asientos.length
    ? await db
        .select({ asientoId: asientosLineas.asientoId, cuentaId: asientosLineas.cuentaId, debe: asientosLineas.montoDebeFuncional, haber: asientosLineas.montoHaberFuncional })
        .from(asientosLineas)
        .where(and(inArray(asientosLineas.asientoId, asientos), inArray(asientosLineas.cuentaId, cuentasResumen)))
    : [];
  const lineas = movimientos.filter((l) => l.cuentaId === cuentaCostos);
  const documentos = docs.map((d) => ({
    ...d,
    costo: redondear(lineas.filter((l) => l.asientoId === d.asientoId && vigentes.includes(d)).reduce((a, l) => a + Number(l.debe) - Number(l.haber), 0)),
  }));
  const repartos = await db
    .select({ monto: preciosEntrega.montoTotal })
    .from(preciosEntrega)
    .where(and(eq(preciosEntrega.empresaId, empresaId), eq(preciosEntrega.carpetaId, carpetaId), eq(preciosEntrega.estado, "contabilizado")));
  const distribuido = redondear(repartos.reduce((a, r) => a + Number(r.monto), 0));
  const dins = vigentes.filter((d) => d.docTipo === "din");
  const datosDin = dins.length
    ? await db.select().from(compraDin).where(inArray(compraDin.documentoId, dins.map((d) => d.id)))
    : [];
  // Lo recibido es lo que cada entrada abonó a GR-IR: el valor neto en pesos que se contabilizó.
  const entradas = new Set(vigentes.filter((d) => d.docTipo === "entrada_mercaderia").map((d) => d.asientoId));
  const mercaderia = redondear(
    movimientos.filter((l) => l.cuentaId === cuentaGrIr && entradas.has(l.asientoId)).reduce((a, l) => a + Number(l.haber) - Number(l.debe), 0),
  );
  const costos = redondear(documentos.reduce((a, d) => a + d.costo, 0));
  return {
    carpeta,
    documentos,
    cuentaCostos: cuenta ? `${cuenta.codigo} — ${cuenta.nombre}` : null,
    resumen: {
      mercaderia,
      costos,
      distribuido,
      porDistribuir: redondear(costos - distribuido),
      total: redondear(mercaderia + costos),
      ivaImportacion: redondear(dins.reduce((a, d) => a + Number(d.montoImpuesto), 0)),
      cif: redondear(datosDin.reduce((a, d) => a + Number(d.cif), 0)),
    },
  };
}

export async function obtenerDatosDin(empresaId: string, documentoId: string) {
  const [fila] = await db
    .select({ cifUsd: compraDin.cifUsd, cif: compraDin.cif, derecho: compraDin.derecho, otros: compraDin.otros })
    .from(compraDin)
    .innerJoin(documentosCompra, eq(documentosCompra.id, compraDin.documentoId))
    .where(and(eq(compraDin.documentoId, documentoId), eq(documentosCompra.empresaId, empresaId)));
  return fila ?? null;
}
