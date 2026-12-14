/**
 * Inventario inicial desde Excel: una fila por producto y almacén, con su cantidad y costo. Se
 * registra como Entradas de mercancías con el concepto «Inventario inicial», contra la cuenta puente
 * de apertura, así el Kardex, el costo promedio y la anulación funcionan como en cualquier entrada.
 */
import { aperturaSchema, filasCargaSchema, textoLlano as llano, type AperturaCarga, type FilaCarga } from "@erp/shared";
import { and, eq, gte, ne, sql } from "drizzle-orm";
import { db, type Tx } from "../client";
import {
  ajustesStock,
  ajustesStockLineas,
  almacenes,
  asientosContables,
  conceptosAjusteStock,
  empresas,
  monedas,
  productos,
  stockMovimientos,
} from "../schema";
import { cuentasDeExistencias, exigirPeriodo, registrarAjusteTx, sembrarConceptosAjuste } from "./ajustes-stock";
import { bloquearEmpresa, cantidadConSigno } from "./almacenes";
import type { AuditoriaCtx } from "./auditoria";
import { bloquearOperaciones } from "./bloqueos";
import { revisar, unaVez } from "./carga-inicial";
import { exigirCuentaPuente, exigirFechaUnica, fijarCuentaPuente, type ResultadoSaldos } from "./carga-saldos";
import { costoDeEntrada, movimientoQueImpideAnular } from "./stock";

/** Las líneas de cada documento, igual que el tope de una entrada registrada a mano. */
const LINEAS_POR_DOCUMENTO = 200;

type Linea = { productoId: string; almacenId: string; cantidad: number; costoUnitario: number };

const conDecimales = (n: number, decimales: number) => Math.abs(Math.round(n * 10 ** decimales) / 10 ** decimales - n) < 1e-9;

/** El código tal como está escrito; sin distinguir tildes ni mayúsculas solo si no hay dudas. */
function porCodigoEscrito<T extends { codigo: string }>(lista: T[], escrito: string, que: string): T | undefined {
  const exacto = lista.find((x) => x.codigo === escrito);
  if (exacto) return exacto;
  const parecidos = lista.filter((x) => llano(x.codigo) === llano(escrito));
  if (parecidos.length > 1) throw new Error(`Hay más de un ${que} parecido a «${escrito}»: escríbelo exactamente`);
  return parecidos[0];
}

/** Grupos de hasta 200 líneas sin separar los almacenes de un producto: así cada entrada se anula sola. */
function enDocumentos(lineas: Linea[]): Linea[][] {
  const porProducto = new Map<string, Linea[]>();
  for (const l of lineas) porProducto.set(l.productoId, [...(porProducto.get(l.productoId) ?? []), l]);
  const documentos: Linea[][] = [[]];
  for (const grupo of porProducto.values()) {
    for (let i = 0; i < grupo.length; i += LINEAS_POR_DOCUMENTO) {
      const tramo = grupo.slice(i, i + LINEAS_POR_DOCUMENTO);
      if (documentos.at(-1)!.length + tramo.length > LINEAS_POR_DOCUMENTO) documentos.push([]);
      documentos.at(-1)!.push(...tramo);
    }
  }
  return documentos;
}

async function preparar(tx: Tx, empresaId: string, filas: FilaCarga[], apertura: AperturaCarga) {
  const [empresa] = await tx
    .select({ moneda: monedas.codigo })
    .from(empresas)
    .innerJoin(monedas, eq(monedas.id, empresas.monedaFuncionalId))
    .where(eq(empresas.id, empresaId));
  if (!empresa) throw new Error("La empresa no tiene una moneda funcional configurada.");
  const articulos = await tx.select().from(productos).where(eq(productos.empresaId, empresaId));
  const bodegas = await tx.select().from(almacenes).where(eq(almacenes.empresaId, empresaId));
  const principal = bodegas.find((a) => a.esPrincipal);
  const cuentas = await cuentasDeExistencias(tx, empresaId, articulos.filter((p) => p.esInventario).map((p) => p.id));

  // Cuentas que el balance de apertura vigente ya contabilizó: cargar inventario en ellas lo duplicaría.
  const enBalance = new Set(
    ((await tx.execute(sql`select distinct l.cuenta_id as cuenta from asientos_lineas l join asientos_contables a on a.id = l.asiento_id
      where a.empresa_id = ${empresaId} and a.origen = 'apertura' and a.documento_origen_tabla is null and a.estado = 'contabilizado'
        and not exists (select 1 from asientos_contables r where r.documento_origen_tabla = 'asientos_contables' and r.documento_origen_id = a.id)`)).rows as { cuenta: string }[])
      .map((f) => f.cuenta),
  );
  const llave = (productoId: string, almacenId: string) => `${productoId}|${almacenId}`;
  // Lo que hay hoy en cada almacén: las anulaciones y los traslados ya netean en la suma.
  const conStock = new Set(
    (
      await tx
        .select({ productoId: stockMovimientos.productoId, almacenId: stockMovimientos.almacenId })
        .from(stockMovimientos)
        .where(eq(stockMovimientos.empresaId, empresaId))
        .groupBy(stockMovimientos.productoId, stockMovimientos.almacenId)
        .having(sql`abs(sum(${cantidadConSigno})) >= 0.000001`)
    ).map((m) => llave(m.productoId, m.almacenId ?? principal?.id ?? "")),
  );
  // Salidas vigentes desde la apertura: se valorizaron sin este inventario y quedarían mal costeadas.
  const conSalidas = new Set(
    (
      await tx
        .selectDistinct({ productoId: stockMovimientos.productoId })
        .from(stockMovimientos)
        .where(
          and(
            eq(stockMovimientos.empresaId, empresaId),
            gte(stockMovimientos.fecha, apertura.fechaApertura),
            ne(stockMovimientos.tipo, "entrada"),
            movimientoQueImpideAnular,
            sql`not exists (select 1 from documentos_venta d where d.id = ${stockMovimientos.origenId} and d.estado = 'anulado')`,
            sql`not exists (select 1 from documentos_compra d where d.id = ${stockMovimientos.origenId} and d.estado = 'anulado')`,
          ),
        )
    ).map((m) => m.productoId),
  );
  const cargados = new Set(
    (
      await tx
        .select({ productoId: ajustesStockLineas.productoId, almacenId: ajustesStockLineas.almacenId })
        .from(ajustesStockLineas)
        .innerJoin(ajustesStock, eq(ajustesStock.id, ajustesStockLineas.ajusteId))
        .innerJoin(asientosContables, eq(asientosContables.id, ajustesStock.asientoId))
        .where(and(eq(ajustesStock.empresaId, empresaId), ne(ajustesStock.estado, "anulado"), eq(asientosContables.origen, "apertura")))
    ).map((l) => llave(l.productoId, l.almacenId)),
  );
  // La última fecha de Kardex de cada producto, con las reversas: esas también mueven stock ese día.
  const ultimas = new Map(
    (
      await tx
        .select({ productoId: stockMovimientos.productoId, fecha: sql<string>`max(${stockMovimientos.fecha})` })
        .from(stockMovimientos)
        .where(eq(stockMovimientos.empresaId, empresaId))
        .groupBy(stockMovimientos.productoId)
    ).map((u) => [u.productoId, u.fecha]),
  );

  const concepto = await buscarConcepto(tx, empresaId);
  if (concepto && !concepto.activo) throw new Error(`El concepto ${concepto.nombre} está inactivo: actívalo en los conceptos de inventario.`);
  const vistas = new Map<string, number>();
  const nuevas: Linea[] = [];
  let total = 0;
  const revision = revisar(filas, ({ fila }, v) => {
    const codigo = v("codigo");
    if (!codigo) throw new Error("Falta el código del producto");
    const producto = porCodigoEscrito(articulos, codigo, "producto");
    if (!producto) throw new Error(`No existe el producto «${codigo}»: cárgalo primero en Productos y servicios`);
    if (!producto.esInventario) throw new Error(`El producto ${producto.codigo} no lleva inventario`);
    if (producto.estado !== "Activo") throw new Error(`El producto ${producto.codigo} está inactivo`);
    const existencias = cuentas.get(producto.id);
    if (existencias && "id" in existencias && enBalance.has(existencias.id)) {
      throw new Error(`El balance de apertura ya registró saldo en la cuenta de Existencias de ${producto.codigo}: anula ese asiento, carga el inventario y vuelve a cargar el balance`);
    }
    const bodega = v("almacen") ? porCodigoEscrito(bodegas, v("almacen"), "almacén") : principal;
    if (!bodega) throw new Error(v("almacen") ? `No existe el almacén «${v("almacen")}»` : "La empresa no tiene un almacén principal");
    if (bodega.estado !== "Activo") throw new Error(`El almacén ${bodega.codigo} está inactivo`);

    const cantidad = Number(v("cantidad") || 0);
    if (!(cantidad > 0) || !(cantidad < 1e12)) throw new Error("Cantidad: debe ser mayor que cero");
    if (!conDecimales(cantidad, 6)) throw new Error("Cantidad: admite hasta 6 decimales");
    const costoUnitario = Number(v("costoUnitario") || 0);
    if (!(costoUnitario > 0)) throw new Error("Costo unitario: debe ser mayor que cero");
    if (!conDecimales(costoUnitario, 4)) throw new Error("Costo unitario: admite hasta 4 decimales");
    const valor = costoDeEntrada(cantidad, costoUnitario);
    // Sobre este monto, sumar con decimales deja de ser exacto.
    if (!(valor > 0) || !(valor < 1e11)) throw new Error("La fila vale cero o es demasiado grande: revisa la cantidad y el costo");

    const clave = llave(producto.id, bodega.id);
    unaVez(vistas, clave, fila, `El producto ${producto.codigo} en el almacén ${bodega.codigo}`);
    if (cargados.has(clave)) return `El producto ${producto.codigo} ya tiene inventario inicial en ${bodega.codigo}`;
    // Antes de omitir por stock: una compra posterior no puede dejar fuera el inventario sin avisar.
    const ultima = ultimas.get(producto.id);
    if (ultima && ultima > apertura.fechaApertura) {
      throw new Error(`El producto ${producto.codigo} tiene movimientos del ${ultima}, posteriores a la apertura: el inventario se carga antes de operar`);
    }
    if (conSalidas.has(producto.id)) {
      throw new Error(`El producto ${producto.codigo} ya tiene salidas desde la fecha de apertura: anúlalas para cargar su inventario`);
    }
    if (conStock.has(clave)) return `El producto ${producto.codigo} ya tiene movimientos de stock en ${bodega.codigo}: no se carga`;
    const cuenta = cuentas.get(producto.id);
    if (!cuenta || "error" in cuenta) throw new Error(cuenta && "error" in cuenta ? cuenta.error : `El producto ${producto.codigo} no tiene grupo`);
    if (cuenta.id === apertura.cuentaAperturaId) throw new Error(`La cuenta puente es la de Existencias del producto ${producto.codigo}: elige otra`);
    nuevas.push({ productoId: producto.id, almacenId: bodega.id, cantidad, costoUnitario });
    total += valor;
    if (total >= 1e11) throw new Error("El valor acumulado del archivo es demasiado grande: revisa cantidades y costos");
  });
  return { revision, nuevas, totales: nuevas.length ? [{ moneda: empresa.moneda, monto: Math.round(total * 10_000) / 10_000 }] : [] };
}

const buscarConcepto = async (tx: Tx, empresaId: string) =>
  (await tx.select().from(conceptosAjusteStock).where(and(eq(conceptosAjusteStock.empresaId, empresaId), eq(conceptosAjusteStock.clase, "entrada")))).find(
    (c) => llano(c.nombre) === llano("Inventario inicial"),
  );

/** El concepto con que quedan las entradas; se crea si la empresa no lo tiene. */
async function conceptoInicial(tx: Tx, empresaId: string) {
  const concepto = await buscarConcepto(tx, empresaId);
  if (concepto) return concepto;
  await sembrarConceptosAjuste(tx, empresaId);
  return (await buscarConcepto(tx, empresaId))!;
}

/** Revisa el inventario inicial y, con `confirmar` y sin errores, lo registra todo junto. */
export async function cargarInventario(
  empresaId: string,
  filas: FilaCarga[],
  apertura: AperturaCarga,
  confirmar: boolean,
  ctx: AuditoriaCtx,
  puedeCambiarPuente = false,
): Promise<ResultadoSaldos> {
  const datos = filasCargaSchema.parse(filas);
  const opciones = aperturaSchema.parse(apertura);
  return db.transaction(async (tx) => {
    // Revisar no frena la operación de la empresa; grabar sí toma su turno como cualquier documento.
    if (confirmar) await bloquearOperaciones(tx, empresaId);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`carga:${empresaId.toLowerCase()}`}, 0))`);
    if (confirmar) await bloquearEmpresa(tx, empresaId);
    await exigirPeriodo(tx, empresaId, opciones.fechaApertura);
    await exigirFechaUnica(tx, empresaId, opciones.fechaApertura);
    await exigirCuentaPuente(tx, empresaId, opciones.cuentaAperturaId, puedeCambiarPuente);
    const plan = await preparar(tx, empresaId, datos, opciones);
    const grabado = confirmar && plan.revision.errores.length === 0 && plan.nuevas.length > 0;
    if (grabado) {
      const concepto = await conceptoInicial(tx, empresaId);
      for (const documento of enDocumentos(plan.nuevas)) {
        const lineas = documento.map((l) => ({ ...l, cuentaId: opciones.cuentaAperturaId }));
        await registrarAjusteTx(tx, empresaId, { clase: "entrada", fecha: opciones.fechaApertura, conceptoId: concepto.id, glosa: "Carga inicial", lineas }, ctx, "apertura");
      }
      await fijarCuentaPuente(tx, empresaId, opciones.cuentaAperturaId, puedeCambiarPuente);
    }
    return { total: datos.length, ...plan.revision, nuevas: plan.nuevas.length, totales: plan.totales, grabado };
  });
}
