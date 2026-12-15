/**
 * Precios de entrega: reparten los costos de una carpeta de importación (DIN, flete, agente) en la
 * mercadería recibida. Lo que sigue en stock sube el costo promedio; la parte que ya salió va a
 * costo de venta. Todo en moneda funcional.
 */
import { precioEntregaSchema, type PrecioEntregaInput } from "@erp/shared";
import { and, asc, desc, eq, gt, inArray, ne, or, sql } from "drizzle-orm";
import { db } from "../client";
import type { Tx } from "../client";
import {
  asientosContables,
  asientosLineas,
  documentosCompra,
  documentosCompraLineas,
  empresas,
  monedas,
  planCuentas,
  preciosEntrega,
  preciosEntregaFuentes,
  preciosEntregaLineas,
  productoStock,
  productos,
  productosGrupos,
  stockMovimientos,
} from "../schema";
import { bloquearOperaciones } from "./bloqueos";
import { registrarAuditoriaCreacionAsiento, siguienteCorrelativoAsiento } from "./asientos";
import { registrarAuditoria, type AuditoriaCtx } from "./auditoria";
import { exigirCarpetaAbierta } from "./importaciones";
import { exigirSinConciliar } from "./conciliacion";
import { periodoDe } from "./periodos";
import { resolverCuentaGeneral } from "./reglas-determinacion-cuenta";
import { aplicarAjusteValorStock, exigirAnulacionAlDia, movimientoQueImpideAnular, movimientoVigente } from "./stock";
import { CLASE_DE_ORDEN } from "./asientos-manuales-reglas";

type Exec = Pick<typeof db, "select"> | Tx;

const BLOQUEA = new Set(["Bloqueado", "Bloqueado excepto ventas"]);
const RECIBIDA = ["contabilizado", "cerrado"] as const;

async function decimalesDe(exec: Exec, empresaId: string) {
  const [fila] = await exec
    .select({ id: empresas.monedaFuncionalId, decimales: monedas.decimales })
    .from(empresas)
    .innerJoin(monedas, eq(monedas.id, empresas.monedaFuncionalId))
    .where(eq(empresas.id, empresaId));
  if (!fila) throw new Error("La empresa no existe.");
  return { monedaId: fila.id, decimales: fila.decimales };
}

const redondearA = (n: number, decimales: number) => Math.round((n + Number.EPSILON) * 10 ** decimales) / 10 ** decimales;

/**
 * Redondea un reparto en unidades mínimas de la moneda: cada parte se trunca y las unidades que
 * faltan van a las de mayor resto. Así ninguna parte queda con el signo contrario al total.
 */
function redondearCuotas(cuotas: number[], total: number, decimales: number): number[] {
  const factor = 10 ** decimales;
  const signo = total < 0 ? -1 : 1;
  const unidades = cuotas.map((c) => signo * c * factor);
  const partes = unidades.map((u) => Math.floor(u + 1e-7));
  const orden = unidades
    .map((u, i) => ({ i, resto: u - partes[i]! }))
    .sort((a, b) => (Math.abs(a.resto - b.resto) > 1e-7 ? b.resto - a.resto : a.i - b.i));
  const faltan = Math.round(signo * total * factor) - partes.reduce((a, b) => a + b, 0);
  for (const { i } of orden.slice(0, Math.max(0, faltan))) partes[i]! += 1;
  return partes.map((p) => (p === 0 ? 0 : (signo * p) / factor));
}

/** Reparte un monto según los pesos, ya redondeado. */
export function repartirPorMayorResto(monto: number, pesos: number[], decimales: number): number[] {
  const suma = pesos.reduce((a, b) => a + b, 0);
  return redondearCuotas(pesos.map((p) => (suma > 0 ? (monto * p) / suma : 0)), monto, decimales);
}

/** Costo de cada documento de la carpeta que todavía no se ha repartido. */
export async function costosPorDistribuir(exec: Exec, empresaId: string, carpetaId: string) {
  const cuentaCostos = await resolverCuentaGeneral(exec, empresaId, "compra", "costos_importacion");
  if (!cuentaCostos) return [];
  const docs = await exec
    .select({
      id: documentosCompra.id,
      numeroInterno: documentosCompra.numeroInterno,
      docTipo: documentosCompra.docTipo,
      asientoId: documentosCompra.asientoId,
      fechaContabilizacion: documentosCompra.fechaContabilizacion,
      fechaEmision: documentosCompra.fechaEmision,
      documentoBaseId: documentosCompra.documentoBaseId,
    })
    .from(documentosCompra)
    .where(and(
      eq(documentosCompra.empresaId, empresaId),
      eq(documentosCompra.carpetaId, carpetaId),
      inArray(documentosCompra.estado, [...RECIBIDA]),
    ))
    .orderBy(asc(documentosCompra.fechaEmision), asc(documentosCompra.numeroInterno));
  const asientos = docs.map((d) => d.asientoId).filter((x): x is string => !!x);
  if (!asientos.length) return [];
  const lineas = await exec
    .select({ asientoId: asientosLineas.asientoId, debe: asientosLineas.montoDebeFuncional, haber: asientosLineas.montoHaberFuncional })
    .from(asientosLineas)
    .where(and(inArray(asientosLineas.asientoId, asientos), eq(asientosLineas.cuentaId, cuentaCostos)));
  const tomado = await exec
    .select({ documentoId: preciosEntregaFuentes.documentoId, monto: preciosEntregaFuentes.monto })
    .from(preciosEntregaFuentes)
    .innerJoin(preciosEntrega, eq(preciosEntrega.id, preciosEntregaFuentes.precioEntregaId))
    .where(and(eq(preciosEntrega.empresaId, empresaId), eq(preciosEntrega.estado, "contabilizado"), inArray(preciosEntregaFuentes.documentoId, docs.map((d) => d.id))));
  return docs
    .map((d) => {
      const costo = lineas.filter((l) => l.asientoId === d.asientoId).reduce((a, l) => a + Number(l.debe) - Number(l.haber), 0);
      const repartido = tomado.filter((t) => t.documentoId === d.id).reduce((a, t) => a + Number(t.monto), 0);
      return { id: d.id, numeroInterno: d.numeroInterno, docTipo: d.docTipo, baseId: d.documentoBaseId, fecha: d.fechaContabilizacion ?? d.fechaEmision, pendiente: redondearA(costo - repartido, 4) };
    })
    .filter((d) => Math.abs(d.pendiente) > 0.005);
}

/** Mercadería recibida en la carpeta, según lo que entró al inventario. */
export async function recepcionesDeCarpeta(exec: Exec, empresaId: string, carpetaId: string) {
  const entradas = await exec
    .select({ id: documentosCompra.id, numeroInterno: documentosCompra.numeroInterno })
    .from(documentosCompra)
    .where(and(
      eq(documentosCompra.empresaId, empresaId),
      eq(documentosCompra.carpetaId, carpetaId),
      eq(documentosCompra.docTipo, "entrada_mercaderia"),
      inArray(documentosCompra.estado, [...RECIBIDA]),
    ))
    .orderBy(asc(documentosCompra.fechaEmision), asc(documentosCompra.numeroInterno));
  if (!entradas.length) return [];
  const ids = entradas.map((e) => e.id);
  const movimientos = await exec
    .select({
      entradaId: stockMovimientos.origenId,
      productoId: stockMovimientos.productoId,
      cantidad: stockMovimientos.cantidad,
      costoTotal: stockMovimientos.costoTotal,
      codigo: productos.codigo,
      nombre: productos.nombre,
      peso: productos.peso,
      volumen: productos.volumen,
      cuentaCosto: productosGrupos.cuentaCostoVentaDefaultId,
    })
    .from(stockMovimientos)
    .innerJoin(productos, eq(productos.id, stockMovimientos.productoId))
    .innerJoin(productosGrupos, eq(productosGrupos.id, productos.grupoId))
    .where(and(
      eq(stockMovimientos.empresaId, empresaId),
      eq(stockMovimientos.origenTabla, "documentos_compra"),
      eq(stockMovimientos.tipo, "entrada"),
      inArray(stockMovimientos.origenId, ids),
    ));
  const lineasDoc = await exec
    .select({ entradaId: documentosCompraLineas.documentoCompraId, productoId: documentosCompraLineas.productoId, cuentaId: documentosCompraLineas.cuentaImputacionId })
    .from(documentosCompraLineas)
    .where(inArray(documentosCompraLineas.documentoCompraId, ids));
  const agrupadas = new Map<string, (typeof movimientos)[number] & { entrada: string; cuentaExistencias: string; cant: number; valor: number }>();
  for (const e of entradas) {
    for (const m of movimientos.filter((m) => m.entradaId === e.id)) {
      const clave = `${e.id}|${m.productoId}`;
      const cuenta = lineasDoc.find((l) => l.entradaId === e.id && l.productoId === m.productoId)?.cuentaId;
      if (!cuenta) continue;
      const g = agrupadas.get(clave) ?? { ...m, entrada: e.numeroInterno ?? "", cuentaExistencias: cuenta, cant: 0, valor: 0 };
      g.cant += Number(m.cantidad);
      g.valor += Number(m.costoTotal);
      agrupadas.set(clave, g);
    }
  }
  return [...agrupadas.values()];
}

/** Calcula el reparto sin guardar nada. Dentro de una transacción bloquea los saldos de stock. */
async function calcular(exec: Exec, empresaId: string, input: PrecioEntregaInput, bloquear: boolean) {
  const { decimales, monedaId } = await decimalesDe(exec, empresaId);
  const pendientes = await costosPorDistribuir(exec, empresaId, input.carpetaId);
  const elegidos = [...new Set(input.documentoIds)];
  const fuentes = elegidos.map((id) => {
    const f = pendientes.find((p) => p.id === id);
    if (!f) throw new Error("Un costo elegido ya se repartió o no pertenece a esta carpeta.");
    return f;
  });
  const total = redondearA(fuentes.reduce((a, f) => a + f.pendiente, 0), decimales);
  if (!total) throw new Error("Los costos elegidos se compensan entre sí: no queda nada que repartir.");
  const ultimoCosto = fuentes.map((f) => f.fecha).sort().at(-1)!;
  if (input.fecha < ultimoCosto) throw new Error(`La fecha no puede ser anterior a los costos que reparte (${ultimoCosto}).`);
  const recepciones = await recepcionesDeCarpeta(exec, empresaId, input.carpetaId);
  if (!recepciones.length) throw new Error("La carpeta no tiene entradas de mercadería contabilizadas a las que repartir el costo.");

  const bases = recepciones.map((r) => {
    if (input.criterio === "valor") return r.valor;
    if (input.criterio === "cantidad") return r.cant;
    const unitario = Number(input.criterio === "peso" ? r.peso : r.volumen);
    if (!(unitario > 0)) throw new Error(`Falta el ${input.criterio} del producto ${r.codigo}: complétalo en su ficha.`);
    return r.cant * unitario;
  });
  const sumaBases = bases.reduce((a, b) => a + b, 0);
  if (!(sumaBases > 0)) throw new Error("La mercadería recibida no tiene base para repartir con ese criterio.");

  const idsProducto = [...new Set(recepciones.map((r) => r.productoId))];
  // El kardex se ordena por fecha: un reparto anterior a otro movimiento dejaría mal sus saldos.
  const [ultimo] = await exec
    .select({ fecha: sql<string | null>`max(${stockMovimientos.fecha})` })
    .from(stockMovimientos)
    .where(and(eq(stockMovimientos.empresaId, empresaId), inArray(stockMovimientos.productoId, idsProducto), movimientoVigente));
  if (ultimo?.fecha && input.fecha < ultimo.fecha) {
    throw new Error(`La fecha no puede ser anterior al último movimiento de stock de estos productos (${ultimo.fecha}).`);
  }
  const consulta = exec
    .select({ productoId: productoStock.productoId, cantidad: productoStock.cantidad, costoPromedio: productoStock.costoPromedio })
    .from(productoStock)
    .where(and(eq(productoStock.empresaId, empresaId), inArray(productoStock.productoId, idsProducto)));
  const stock = bloquear ? await consulta.orderBy(asc(productoStock.productoId)).for("update") : await consulta;

  const asignados = recepciones.map(() => 0);
  const repartir = (monto: number, pesos: number[]) => {
    const suma = pesos.reduce((a, b) => a + b, 0);
    pesos.forEach((peso, i) => {
      asignados[i]! += (monto * peso) / suma;
    });
  };
  // La rebaja de un costo ya repartido vuelve a las mismas recepciones, en la misma proporción.
  let general = 0;
  for (const f of fuentes) {
    const originales = f.pendiente < 0 && f.baseId
      ? await exec
          .select({
            entradaId: preciosEntregaLineas.entradaId, productoId: preciosEntregaLineas.productoId, criterio: preciosEntrega.criterio,
            cantidad: preciosEntregaLineas.cantidad, valor: preciosEntregaLineas.valor, peso: productos.peso, volumen: productos.volumen,
          })
          .from(preciosEntregaLineas)
          .innerJoin(productos, eq(productos.id, preciosEntregaLineas.productoId))
          .innerJoin(preciosEntrega, eq(preciosEntrega.id, preciosEntregaLineas.precioEntregaId))
          .innerJoin(preciosEntregaFuentes, eq(preciosEntregaFuentes.precioEntregaId, preciosEntrega.id))
          .where(and(eq(preciosEntrega.empresaId, empresaId), eq(preciosEntrega.estado, "contabilizado"), eq(preciosEntregaFuentes.documentoId, f.baseId)))
      : [];
    const pesos = recepciones.map((r) =>
      originales
        .filter((o) => o.entradaId === r.entradaId && o.productoId === r.productoId)
        .reduce((a, o) => a + (o.criterio === "valor" ? Number(o.valor) : o.criterio === "cantidad" ? Number(o.cantidad) : Number(o.cantidad) * Number(o.criterio === "peso" ? o.peso : o.volumen)), 0));
    if (pesos.some((p) => p)) repartir(f.pendiente, pesos);
    else general += f.pendiente;
  }
  if (general) repartir(general, bases);
  const redondeados = redondearCuotas(asignados, total, decimales);
  const lineas = recepciones.map((r, i) => {
    const asignado = redondeados[i]!;
    // Con costo promedio no hay lotes: lo recibido que ya no está en stock se considera vendido.
    const recibido = recepciones.filter((x) => x.productoId === r.productoId).reduce((a, x) => a + x.cant, 0);
    const saldo = Number(stock.find((s) => s.productoId === r.productoId)?.cantidad ?? 0);
    const enStock = Math.max(0, Math.min(1, saldo / recibido));
    const aExistencias = redondearA(asignado * enStock, decimales);
    return {
      entradaId: r.entradaId!,
      entrada: r.entrada,
      productoId: r.productoId,
      codigo: r.codigo,
      nombre: r.nombre,
      cantidad: r.cant,
      valor: redondearA(r.valor, decimales),
      asignado,
      aExistencias,
      aCostoVenta: redondearA(asignado - aExistencias, decimales),
      /** Costo unitario puesto en bodega de esta recepción. */
      costoUnitario: redondearA((r.valor + asignado) / r.cant, 4),
      cuentaExistencias: r.cuentaExistencias,
      cuentaCosto: r.cuentaCosto,
    };
  });
  return { total, fuentes, lineas, monedaId };
}

export async function vistaPreviaPrecioEntrega(empresaId: string, entrada: PrecioEntregaInput) {
  const { total, lineas } = await calcular(db, empresaId, precioEntregaSchema.parse(entrada), false);
  return {
    total,
    lineas: lineas.map(({ cuentaExistencias: _e, cuentaCosto: _c, ...l }) => l),
  };
}
export type VistaPreviaPrecioEntrega = Awaited<ReturnType<typeof vistaPreviaPrecioEntrega>>;

async function exigirPeriodo(empresaId: string, fecha: string) {
  const periodo = await periodoDe(empresaId, fecha);
  if (!periodo) throw new Error("No hay un periodo contable para esa fecha. Genera el ejercicio.");
  if (BLOQUEA.has(periodo.estado)) throw new Error(`El periodo ${periodo.anio}-${String(periodo.mes).padStart(2, "0")} está bloqueado para compras.`);
}

export async function crearPrecioEntrega(empresaId: string, entrada: PrecioEntregaInput, ctx: AuditoriaCtx) {
  const input = precioEntregaSchema.parse(entrada);
  await exigirPeriodo(empresaId, input.fecha);
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    // El bloqueo de la carpeta impide que dos repartos tomen el mismo costo.
    const carpeta = await exigirCarpetaAbierta(tx, empresaId, input.carpetaId);
    const { total, fuentes, lineas, monedaId } = await calcular(tx, empresaId, input, true);

    const cuentaCostos = (await resolverCuentaGeneral(tx, empresaId, "compra", "costos_importacion"))!;
    const cuentaCostoGeneral = await resolverCuentaGeneral(tx, empresaId, "venta", "costo_venta");
    const cargos = new Map<string, number>();
    const cargar = (cuentaId: string, monto: number) => cargos.set(cuentaId, (cargos.get(cuentaId) ?? 0) + monto);
    for (const l of lineas) {
      if (l.aExistencias) cargar(l.cuentaExistencias, l.aExistencias);
      if (l.aCostoVenta) {
        const cuenta = l.cuentaCosto ?? cuentaCostoGeneral;
        if (!cuenta) throw new Error(`El artículo ${l.codigo}: falta la cuenta de Costo de venta (Determinación de cuentas).`);
        cargar(cuenta, l.aCostoVenta);
      }
    }
    const ids = [...cargos.keys(), cuentaCostos];
    const cuentas = await tx.select().from(planCuentas).where(and(eq(planCuentas.empresaId, empresaId), inArray(planCuentas.id, ids)));
    for (const id of ids) {
      const c = cuentas.find((x) => x.id === id);
      if (!c) throw new Error("Una cuenta del asiento no pertenece a esta empresa.");
      if (!c.activa || !c.nivelImputable) throw new Error(`La cuenta ${c.codigoCuenta} está inactiva o no es imputable.`);
      if (c.clase === CLASE_DE_ORDEN) throw new Error(`La cuenta ${c.codigoCuenta} es de orden: no puede recibir costos.`);
    }

    const anio = input.fecha.slice(0, 4);
    const prefijo = `PEN-${anio}-`;
    const existentes = await tx.select({ codigo: preciosEntrega.codigo }).from(preciosEntrega).where(eq(preciosEntrega.empresaId, empresaId));
    const ultimo = existentes.filter((p) => p.codigo.startsWith(prefijo)).reduce((a, p) => Math.max(a, Number(p.codigo.slice(prefijo.length)) || 0), 0);
    const codigo = `${prefijo}${String(ultimo + 1).padStart(3, "0")}`;
    const [pe] = await tx
      .insert(preciosEntrega)
      .values({ empresaId, carpetaId: input.carpetaId, codigo, fecha: input.fecha, criterio: input.criterio, montoTotal: total.toString(), usuarioCreacionId: ctx.usuarioId })
      .returning();
    if (!pe) throw new Error("No se pudo crear el precio de entrega");

    const glosa = `Precio de entrega ${codigo} — ${carpeta.codigo}`;
    const [asiento] = await tx
      .insert(asientosContables)
      .values({
        empresaId,
        usuarioId: ctx.usuarioId,
        correlativo: await siguienteCorrelativoAsiento(tx, empresaId, Number(anio)),
        fecha: input.fecha,
        glosa,
        tipo: "traspaso",
        origen: "precio de entrega",
        estado: "contabilizado",
        documentoOrigenId: pe.id,
        documentoOrigenTabla: "precios_entrega",
      })
      .returning();
    if (!asiento) throw new Error("No se pudo crear el asiento");
    const linea = (cuentaId: string, debe: number, haber: number) => ({
      asientoId: asiento.id,
      cuentaId,
      glosa,
      montoDebeOrigen: debe.toString(),
      montoHaberOrigen: haber.toString(),
      monedaOrigenId: monedaId,
      tipoCambioAplicado: "1",
      montoDebeFuncional: debe.toString(),
      montoHaberFuncional: haber.toString(),
    });
    await tx.insert(asientosLineas).values([
      // Un monto negativo (rebaja de costo) se asienta al lado contrario.
      ...[...cargos].map(([cuentaId, monto]) => linea(cuentaId, redondearA(Math.max(monto, 0), 4), redondearA(Math.max(-monto, 0), 4))),
      linea(cuentaCostos, Math.max(-total, 0), Math.max(total, 0)),
    ]);
    await registrarAuditoriaCreacionAsiento(tx, empresaId, asiento.id, ctx);

    await tx.insert(preciosEntregaFuentes).values(fuentes.map((f) => ({ precioEntregaId: pe.id, documentoId: f.id, monto: f.pendiente.toString() })));
    await tx.insert(preciosEntregaLineas).values(
      lineas.map((l) => ({
        precioEntregaId: pe.id,
        entradaId: l.entradaId,
        productoId: l.productoId,
        cantidad: l.cantidad.toString(),
        valor: l.valor.toString(),
        asignado: l.asignado.toString(),
        aExistencias: l.aExistencias.toString(),
        aCostoVenta: l.aCostoVenta.toString(),
      })),
    );
    for (const productoId of new Set(lineas.map((l) => l.productoId))) {
      const monto = redondearA(lineas.filter((l) => l.productoId === productoId).reduce((a, l) => a + l.aExistencias, 0), 4);
      if (monto) {
        await aplicarAjusteValorStock(tx, empresaId, productoId, { monto, fecha: input.fecha, origenTabla: "precios_entrega", origenId: pe.id, asientoId: asiento.id, glosa });
      }
    }
    const [final] = await tx.update(preciosEntrega).set({ asientoId: asiento.id }).where(eq(preciosEntrega.id, pe.id)).returning();
    await registrarAuditoria(tx, { empresaId, ctx, tabla: "precios_entrega", registroId: pe.id, etiqueta: codigo, accion: "crear", despues: final });
    return final!;
  });
}

export async function anularPrecioEntrega(empresaId: string, id: string, fechaReversa: string, ctx: AuditoriaCtx) {
  await exigirPeriodo(empresaId, fechaReversa);
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    const [pe] = await tx.select().from(preciosEntrega).where(and(eq(preciosEntrega.id, id), eq(preciosEntrega.empresaId, empresaId))).for("update");
    if (!pe) throw new Error("El precio de entrega no existe en esta empresa.");
    if (pe.estado === "anulado") throw new Error("El precio de entrega ya está anulado.");
    await exigirCarpetaAbierta(tx, empresaId, pe.carpetaId);
    if (fechaReversa < pe.fecha) throw new Error("La fecha de reversa no puede ser anterior a la contabilización.");

    const ajustes = await tx
      .select()
      .from(stockMovimientos)
      .where(and(eq(stockMovimientos.empresaId, empresaId), eq(stockMovimientos.origenTabla, "precios_entrega"), eq(stockMovimientos.origenId, id)));
    for (const a of ajustes) {
      const posteriores = await tx
        .select({ id: stockMovimientos.id })
        .from(stockMovimientos)
        .where(and(
          eq(stockMovimientos.empresaId, empresaId),
          eq(stockMovimientos.productoId, a.productoId),
          // La comparación se hace en la base para no perder los microsegundos.
          gt(stockMovimientos.createdAt, sql`(select m.created_at from stock_movimientos m where m.id = ${a.id})`),
          or(sql`${stockMovimientos.origenId} is null`, ne(stockMovimientos.origenId, id)),
          movimientoQueImpideAnular,
        ))
        .limit(1);
      if (posteriores.length) {
        throw new Error("No se puede anular: hay movimientos de stock posteriores al reparto. Anúlalos primero o corrige con un asiento.");
      }
      await exigirAnulacionAlDia(tx, empresaId, a, fechaReversa);
    }

    await exigirSinConciliar(tx, pe.asientoId!);
    const originales = await tx.select().from(asientosLineas).where(eq(asientosLineas.asientoId, pe.asientoId!));
    const glosa = `Reversa: Precio de entrega ${pe.codigo}`;
    const [reversa] = await tx
      .insert(asientosContables)
      .values({
        empresaId,
        usuarioId: ctx.usuarioId,
        correlativo: await siguienteCorrelativoAsiento(tx, empresaId, Number(fechaReversa.slice(0, 4))),
        fecha: fechaReversa,
        glosa,
        tipo: "ajuste",
        origen: "anulación compra",
        estado: "contabilizado",
        documentoOrigenId: pe.id,
        documentoOrigenTabla: "precios_entrega",
      })
      .returning();
    if (!reversa) throw new Error("No se pudo crear el asiento de reversa");
    await tx.insert(asientosLineas).values(originales.map((l) => ({
      asientoId: reversa.id,
      cuentaId: l.cuentaId,
      centroCostoId: l.centroCostoId,
      glosa,
      montoDebeOrigen: l.montoHaberOrigen,
      montoHaberOrigen: l.montoDebeOrigen,
      monedaOrigenId: l.monedaOrigenId,
      tipoCambioAplicado: l.tipoCambioAplicado,
      montoDebeFuncional: l.montoHaberFuncional,
      montoHaberFuncional: l.montoDebeFuncional,
    })));
    await registrarAuditoriaCreacionAsiento(tx, empresaId, reversa.id, ctx);
    for (const a of ajustes) {
      await aplicarAjusteValorStock(tx, empresaId, a.productoId, { monto: -Number(a.costoTotal), fecha: fechaReversa, origenTabla: "precios_entrega", origenId: pe.id, asientoId: reversa.id, glosa });
    }
    await tx.update(preciosEntrega).set({ estado: "anulado", asientoReversaId: reversa.id, updatedAt: new Date() }).where(eq(preciosEntrega.id, id));
    await registrarAuditoria(tx, { empresaId, ctx, tabla: "precios_entrega", registroId: id, etiqueta: pe.codigo, accion: "cambio_estado", antes: { estado: pe.estado }, despues: { estado: "anulado" } });
  });
}

/** Repartos de una carpeta con el detalle por producto. */
export async function listarPreciosEntrega(empresaId: string, carpetaId: string) {
  const cabeceras = await db
    .select()
    .from(preciosEntrega)
    .where(and(eq(preciosEntrega.empresaId, empresaId), eq(preciosEntrega.carpetaId, carpetaId)))
    .orderBy(desc(preciosEntrega.codigo));
  const lineas = cabeceras.length
    ? await db
        .select({
          precioEntregaId: preciosEntregaLineas.precioEntregaId,
          codigo: productos.codigo,
          nombre: productos.nombre,
          entrada: documentosCompra.numeroInterno,
          cantidad: preciosEntregaLineas.cantidad,
          valor: preciosEntregaLineas.valor,
          asignado: preciosEntregaLineas.asignado,
          aExistencias: preciosEntregaLineas.aExistencias,
          aCostoVenta: preciosEntregaLineas.aCostoVenta,
        })
        .from(preciosEntregaLineas)
        .innerJoin(productos, eq(productos.id, preciosEntregaLineas.productoId))
        .innerJoin(documentosCompra, eq(documentosCompra.id, preciosEntregaLineas.entradaId))
        .where(inArray(preciosEntregaLineas.precioEntregaId, cabeceras.map((c) => c.id)))
    : [];
  return cabeceras.map((c) => ({ ...c, lineas: lineas.filter((l) => l.precioEntregaId === c.id) }));
}
