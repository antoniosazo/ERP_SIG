/**
 * Revalorización de inventario por cambio de precio (como ORMV de SAP Business One): el stock que hay
 * pasa a valer el costo unitario nuevo y la diferencia se contabiliza contra la cuenta de aumento o de
 * reducción del grupo de artículos. No se edita: se anula con reversa mientras nada se haya movido.
 */
import {
  anularAjusteStockSchema,
  revalorizacionSchema,
  type AnularAjusteStockInput,
  type RevalorizacionInput,
} from "@erp/shared";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "../client";
import type { Tx } from "../client";
import {
  asientosContables,
  asientosLineas,
  centrosCosto,
  empresas,
  planCuentas,
  productoStock,
  productos,
  productosGrupos,
  revalorizacionesStock,
  revalorizacionesStockLineas,
  stockMovimientos,
} from "../schema";
import { exigirFechaAlDia, exigirPeriodo } from "./ajustes-stock";
import { bloquearEmpresa } from "./almacenes";
import { registrarAuditoriaCreacionAsiento, siguienteCorrelativoAsiento } from "./asientos";
import { registrarAuditoria, type AuditoriaCtx } from "./auditoria";
import { bloquearOperaciones } from "./bloqueos";
import { exigirSinConciliar } from "./conciliacion";
import { resolverCuentaGeneral } from "./reglas-determinacion-cuenta";
import { aplicarCambioPrecioStock, aplicarReversaCambioPrecio, movimientoQueImpideAnular } from "./stock";
import { CLASE_DE_ORDEN } from "./asientos-manuales-reglas";

const redondear = (x: number) => Math.round((x + Number.EPSILON) * 10_000) / 10_000;

/** Las cuentas y el centro de costo que pide cada producto, desde su grupo. */
async function datosDeGrupo(tx: Tx, empresaId: string, productoIds: string[]) {
  const filas = await tx
    .select({
      id: productos.id,
      codigo: productos.codigo,
      grupo: productosGrupos.nombre,
      existencias: productosGrupos.cuentaInventarioDefaultId,
      aumento: productosGrupos.cuentaAumentoLibroMayorDefaultId,
      reduccion: productosGrupos.cuentaReduccionLibroMayorDefaultId,
      centroCostoId: productosGrupos.centroCostoDefaultId,
    })
    .from(productos)
    .innerJoin(productosGrupos, eq(productosGrupos.id, productos.grupoId))
    .where(and(eq(productos.empresaId, empresaId), eq(productos.esInventario, true), eq(productos.estado, "Activo"), inArray(productos.id, productoIds)));
  if (filas.length !== productoIds.length) throw new Error("Solo se revalorizan productos de inventario activos de esta empresa.");
  const general = await resolverCuentaGeneral(tx, empresaId, "compra", "inventario");
  const cuentas = await tx.select().from(planCuentas).where(eq(planCuentas.empresaId, empresaId));
  const centros = new Set((await tx.select({ id: centrosCosto.id }).from(centrosCosto).where(and(eq(centrosCosto.empresaId, empresaId), eq(centrosCosto.estado, "Activo")))).map((c) => c.id));

  /** Las cuentas del grupo se guardan sin validar: aquí se contabiliza en ellas. */
  const valida = (cuentaId: string | null, nombre: string, producto: (typeof filas)[number]) => {
    if (!cuentaId) throw new Error(`El artículo ${producto.codigo}: falta la cuenta de ${nombre} en el grupo de artículos ${producto.grupo}.`);
    const c = cuentas.find((x) => x.id === cuentaId);
    if (!c || !c.activa || !c.nivelImputable || c.clase === CLASE_DE_ORDEN || c.requiereAnalisisTerceros || c.modoMoneda === "Extranjera fija") {
      throw new Error(`El artículo ${producto.codigo}: la cuenta de ${nombre} del grupo ${producto.grupo} no sirve (debe ser de esta empresa, activa, imputable, que no sea de orden, en pesos y sin socio de negocio).`);
    }
    return c;
  };

  return (productoId: string, sube: boolean) => {
    const p = filas.find((f) => f.id === productoId)!;
    const existencias = valida(p.existencias ?? general, "Existencias", p);
    const contra = valida(sube ? p.aumento : p.reduccion, sube ? "aumento del libro mayor" : "reducción del libro mayor", p);
    if (contra.id === existencias.id) {
      throw new Error(`El artículo ${p.codigo}: la cuenta de ${sube ? "aumento" : "reducción"} no puede ser la de Existencias.`);
    }
    const centroCostoId = p.centroCostoId && centros.has(p.centroCostoId) ? p.centroCostoId : null;
    if (contra.requiereCentroCosto && !centroCostoId) {
      throw new Error(`La cuenta ${contra.codigoCuenta} exige un centro de costo activo: ponlo en el grupo de artículos ${p.grupo}.`);
    }
    return { existencias: existencias.id, contra: contra.id, centroCostoId };
  };
}

export async function crearRevalorizacion(empresaId: string, entrada: RevalorizacionInput, ctx: AuditoriaCtx) {
  const input = revalorizacionSchema.parse(entrada);
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    // Serializa la numeración.
    await bloquearEmpresa(tx, empresaId);
    await exigirPeriodo(tx, empresaId, input.fecha);

    const ids = input.lineas.map((l) => l.productoId).sort();
    const cuentasDe = await datosDeGrupo(tx, empresaId, ids);
    await exigirFechaAlDia(tx, empresaId, ids, input.fecha);

    const anio = input.fecha.slice(0, 4);
    const prefijo = `REV-${anio}-`;
    const existentes = await tx.select({ codigo: revalorizacionesStock.codigo }).from(revalorizacionesStock).where(eq(revalorizacionesStock.empresaId, empresaId));
    const ultimo = existentes.filter((a) => a.codigo.startsWith(prefijo)).reduce((a, x) => Math.max(a, Number(x.codigo.slice(prefijo.length)) || 0), 0);
    const codigo = `${prefijo}${String(ultimo + 1).padStart(3, "0")}`;
    const glosa = `Revalorización de inventario ${codigo}${input.glosa ? `: ${input.glosa}` : ""}`;

    const [documento] = await tx
      .insert(revalorizacionesStock)
      .values({ empresaId, codigo, fecha: input.fecha, glosa: input.glosa || null, montoTotal: "0", usuarioCreacionId: ctx.usuarioId })
      .returning();
    const [asiento] = await tx
      .insert(asientosContables)
      .values({
        empresaId,
        usuarioId: ctx.usuarioId,
        correlativo: await siguienteCorrelativoAsiento(tx, empresaId, Number(anio)),
        fecha: input.fecha,
        glosa,
        tipo: "ajuste",
        origen: "revalorización de inventario",
        estado: "contabilizado",
        documentoOrigenId: documento!.id,
        documentoOrigenTabla: "revalorizaciones_stock",
      })
      .returning();

    // Mismo orden de productos siempre, para que dos documentos no se bloqueen entre sí.
    const orden = input.lineas.map((l, i) => ({ l, i })).sort((a, b) => a.l.productoId.localeCompare(b.l.productoId));
    const guardadas: (typeof revalorizacionesStockLineas.$inferInsert)[] = [];
    /** Debe y haber por cuenta y centro de costo. */
    const asientoPor = new Map<string, { cuentaId: string; centroCostoId: string | null; debe: number; haber: number }>();
    const sumar = (cuentaId: string, centroCostoId: string | null, lado: "debe" | "haber", monto: number) => {
      const clave = `${lado}|${cuentaId}|${centroCostoId ?? ""}`;
      const fila = asientoPor.get(clave) ?? { cuentaId, centroCostoId, debe: 0, haber: 0 };
      fila[lado] = redondear(fila[lado] + monto);
      asientoPor.set(clave, fila);
    };
    let total = 0;
    for (const { l, i } of orden) {
      const r = await aplicarCambioPrecioStock(tx, empresaId, l.productoId, {
        costoNuevo: l.costoNuevo,
        fecha: input.fecha,
        origenTabla: "revalorizaciones_stock",
        origenId: documento!.id,
        asientoId: asiento!.id,
        glosa,
      });
      const sube = r.monto > 0;
      const cuentas = cuentasDe(l.productoId, sube);
      sumar(sube ? cuentas.existencias : cuentas.contra, sube ? null : cuentas.centroCostoId, "debe", Math.abs(r.monto));
      sumar(sube ? cuentas.contra : cuentas.existencias, sube ? cuentas.centroCostoId : null, "haber", Math.abs(r.monto));
      total = redondear(total + r.monto);
      guardadas.push({
        revalorizacionId: documento!.id,
        numeroLinea: i,
        productoId: l.productoId,
        cantidad: r.cantidad.toString(),
        costoAnterior: r.costoAnterior.toString(),
        costoNuevo: l.costoNuevo.toString(),
        monto: r.monto.toString(),
        cuentaId: cuentas.contra,
        movimientoId: r.movimientoId,
      });
    }
    await tx.insert(revalorizacionesStockLineas).values(guardadas);

    const [empresa] = await tx.select({ moneda: empresas.monedaFuncionalId }).from(empresas).where(eq(empresas.id, empresaId));
    await tx.insert(asientosLineas).values([...asientoPor.values()].map((l) => ({
      asientoId: asiento!.id,
      cuentaId: l.cuentaId,
      centroCostoId: l.centroCostoId,
      glosa,
      montoDebeOrigen: l.debe.toString(),
      montoHaberOrigen: l.haber.toString(),
      monedaOrigenId: empresa!.moneda,
      tipoCambioAplicado: "1",
      montoDebeFuncional: l.debe.toString(),
      montoHaberFuncional: l.haber.toString(),
    })));
    await registrarAuditoriaCreacionAsiento(tx, empresaId, asiento!.id, ctx);

    const [final] = await tx
      .update(revalorizacionesStock)
      .set({ montoTotal: total.toString(), asientoId: asiento!.id })
      .where(eq(revalorizacionesStock.id, documento!.id))
      .returning();
    await registrarAuditoria(tx, { empresaId, ctx, tabla: "revalorizaciones_stock", registroId: documento!.id, etiqueta: codigo, accion: "crear", despues: final });
    return final!;
  });
}

export async function anularRevalorizacion(empresaId: string, id: string, entrada: AnularAjusteStockInput, ctx: AuditoriaCtx) {
  const { motivo, fechaReversa } = anularAjusteStockSchema.parse(entrada);
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    await bloquearEmpresa(tx, empresaId);
    await exigirPeriodo(tx, empresaId, fechaReversa);
    const propio = and(eq(revalorizacionesStock.id, id), eq(revalorizacionesStock.empresaId, empresaId));
    const [antes] = await tx.select().from(revalorizacionesStock).where(propio).for("update");
    if (!antes) throw new Error("La revalorización no existe en esta empresa.");
    if (antes.estado === "anulado") throw new Error("La revalorización ya está anulada.");
    if (fechaReversa < antes.fecha) throw new Error("La fecha de reversa no puede ser anterior a la del documento.");
    const lineas = await tx.select().from(revalorizacionesStockLineas).where(eq(revalorizacionesStockLineas.revalorizacionId, id)).orderBy(asc(revalorizacionesStockLineas.productoId));
    await exigirFechaAlDia(tx, empresaId, lineas.map((l) => l.productoId), fechaReversa);
    for (const l of lineas) {
      const [posterior] = await tx
        .select({ id: stockMovimientos.id })
        .from(stockMovimientos)
        .where(and(
          eq(stockMovimientos.empresaId, empresaId),
          eq(stockMovimientos.productoId, l.productoId),
          // La comparación se hace en la base para no perder los microsegundos.
          sql`${stockMovimientos.createdAt} > (select m.created_at from ${stockMovimientos} m where m.id = ${l.movimientoId})`,
          movimientoQueImpideAnular,
        ))
        .limit(1);
      if (posterior) throw new Error("No se puede anular: un artículo tiene movimientos de stock posteriores.");
    }
    if (antes.asientoId) await exigirSinConciliar(tx, antes.asientoId);

    const glosa = `Anulación revalorización de inventario ${antes.codigo}`;
    const [reversa] = await tx
      .insert(asientosContables)
      .values({
        empresaId,
        usuarioId: ctx.usuarioId,
        correlativo: await siguienteCorrelativoAsiento(tx, empresaId, Number(fechaReversa.slice(0, 4))),
        fecha: fechaReversa,
        glosa,
        tipo: "ajuste",
        origen: "revalorización de inventario",
        estado: "contabilizado",
        documentoOrigenId: id,
        documentoOrigenTabla: "revalorizaciones_stock",
      })
      .returning();
    const originales = antes.asientoId ? await tx.select().from(asientosLineas).where(eq(asientosLineas.asientoId, antes.asientoId)) : [];
    if (!originales.length) throw new Error("No se encontró el asiento de la revalorización.");
    await tx.insert(asientosLineas).values(originales.map((l) => ({
      asientoId: reversa!.id,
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
    await registrarAuditoriaCreacionAsiento(tx, empresaId, reversa!.id, ctx);

    for (const l of lineas) {
      await aplicarReversaCambioPrecio(
        tx,
        empresaId,
        { productoId: l.productoId, cantidad: Number(l.cantidad), costoAnterior: Number(l.costoAnterior), costoNuevo: Number(l.costoNuevo), monto: Number(l.monto) },
        { fecha: fechaReversa, origenTabla: "revalorizaciones_stock", origenId: id, asientoId: reversa!.id, glosa },
      );
    }

    const [despues] = await tx
      .update(revalorizacionesStock)
      .set({ estado: "anulado", fechaReversa, motivoAnulacion: motivo, asientoReversaId: reversa!.id, updatedAt: new Date() })
      .where(propio)
      .returning();
    await registrarAuditoria(tx, { empresaId, ctx: { ...ctx, motivo }, tabla: "revalorizaciones_stock", registroId: id, etiqueta: antes.codigo, accion: "cambio_estado", antes, despues });
    return despues!;
  });
}

/** Productos con stock, su costo actual y las cuentas que usaría cada sentido. */
export async function listarProductosParaRevalorizar(empresaId: string) {
  const [filas, cuentas] = await Promise.all([
    db
      .select({
        id: productos.id,
        codigo: productos.codigo,
        nombre: productos.nombre,
        cantidad: productoStock.cantidad,
        costoPromedio: productoStock.costoPromedio,
        aumento: productosGrupos.cuentaAumentoLibroMayorDefaultId,
        reduccion: productosGrupos.cuentaReduccionLibroMayorDefaultId,
      })
      .from(productos)
      .innerJoin(productosGrupos, eq(productosGrupos.id, productos.grupoId))
      .innerJoin(productoStock, and(eq(productoStock.productoId, productos.id), eq(productoStock.empresaId, empresaId)))
      .where(and(eq(productos.empresaId, empresaId), eq(productos.esInventario, true), eq(productos.estado, "Activo"), sql`${productoStock.cantidad} > 0`))
      .orderBy(asc(productos.codigo)),
    db.select({ id: planCuentas.id, codigo: planCuentas.codigoCuenta, nombre: planCuentas.nombreCuenta }).from(planCuentas).where(eq(planCuentas.empresaId, empresaId)),
  ]);
  const nombre = (id: string | null) => {
    const c = cuentas.find((x) => x.id === id);
    return c ? `${c.codigo} ${c.nombre}` : null;
  };
  return filas.map((f) => ({ ...f, cantidad: Number(f.cantidad), costoPromedio: Number(f.costoPromedio), aumento: nombre(f.aumento), reduccion: nombre(f.reduccion) }));
}

/** Revalorizaciones con sus líneas, más recientes primero. */
export async function listarRevalorizaciones(empresaId: string) {
  const cabeceras = await db
    .select()
    .from(revalorizacionesStock)
    .where(eq(revalorizacionesStock.empresaId, empresaId))
    .orderBy(desc(revalorizacionesStock.fecha), desc(revalorizacionesStock.codigo));
  if (!cabeceras.length) return [];
  const lineas = await db
    .select({
      revalorizacionId: revalorizacionesStockLineas.revalorizacionId,
      numeroLinea: revalorizacionesStockLineas.numeroLinea,
      cantidad: revalorizacionesStockLineas.cantidad,
      costoAnterior: revalorizacionesStockLineas.costoAnterior,
      costoNuevo: revalorizacionesStockLineas.costoNuevo,
      monto: revalorizacionesStockLineas.monto,
      productoCodigo: productos.codigo,
      productoNombre: productos.nombre,
      cuentaCodigo: planCuentas.codigoCuenta,
      cuentaNombre: planCuentas.nombreCuenta,
    })
    .from(revalorizacionesStockLineas)
    .innerJoin(productos, eq(productos.id, revalorizacionesStockLineas.productoId))
    .innerJoin(planCuentas, eq(planCuentas.id, revalorizacionesStockLineas.cuentaId))
    .where(inArray(revalorizacionesStockLineas.revalorizacionId, cabeceras.map((c) => c.id)))
    .orderBy(asc(revalorizacionesStockLineas.numeroLinea));
  return cabeceras.map((c) => ({ ...c, lineas: lineas.filter((l) => l.revalorizacionId === c.id) }));
}
