/**
 * Entrada y Salida de mercancías por ajuste (OIGN / OIGE de SAP Business One): mueven stock sin un
 * documento de compra o venta y contabilizan el inventario contra la cuenta de cada línea, que
 * propone el concepto. La entrada lleva el costo que se ingresa y cambia el promedio; la salida sale
 * al promedio vigente. No se editan: se anulan con reversa.
 */
import {
  anularAjusteStockSchema,
  ajusteStockSchema,
  conceptoAjusteSchema,
  CONCEPTOS_AJUSTE_INICIALES,
  type AjusteStockClase,
  type AjusteStockInput,
  type AnularAjusteStockInput,
  type ConceptoAjusteInput,
} from "@erp/shared";
import { and, asc, desc, eq, inArray, sql, ne } from "drizzle-orm";
import { db } from "../client";
import type { Tx } from "../client";
import {
  ajustesStock,
  ajustesStockLineas,
  almacenes,
  asientosContables,
  asientosLineas,
  centrosCosto,
  conceptosAjusteStock,
  empresas,
  periodosContables,
  planCuentas,
  productoStock,
  productos,
  productosGrupos,
  stockMovimientos,
} from "../schema";
import { registrarAuditoriaCreacionAsiento, siguienteCorrelativoAsiento } from "./asientos";
import { bloquearEmpresa, resolverAlmacen } from "./almacenes";
import { registrarAuditoria, type AuditoriaCtx } from "./auditoria";
import { bloquearOperaciones } from "./bloqueos";
import { exigirSinConciliar } from "./conciliacion";
import { periodoDe } from "./periodos";
import { resolverCuentaGeneral } from "./reglas-determinacion-cuenta";
import { aplicarEntradaStock, aplicarReversaEntrada, aplicarReversaSalida, aplicarSalidaStock, costoDeEntrada } from "./stock";
import { CLASE_DE_ORDEN } from "./asientos-manuales-reglas";

const NOMBRE: Record<AjusteStockClase, string> = { entrada: "Entrada de mercancías", salida: "Salida de mercancías" };
const PREFIJO: Record<AjusteStockClase, string> = { entrada: "EAJ", salida: "SAJ" };
const BLOQUEA = new Set(["Bloqueado", "Bloqueado excepto ventas"]);
const redondear = (x: number) => Math.round((x + Number.EPSILON) * 10_000) / 10_000;

// ── Conceptos ────────────────────────────────────────────────────────────────

/** Los conceptos con que parte una empresa nueva. */
export async function sembrarConceptosAjuste(tx: Tx, empresaId: string) {
  await tx
    .insert(conceptosAjusteStock)
    .values(CONCEPTOS_AJUSTE_INICIALES.map((c) => ({ empresaId, clase: c.clase, nombre: c.nombre })))
    .onConflictDoNothing();
}

export async function listarConceptosAjuste(empresaId: string, clase?: AjusteStockClase) {
  return db
    .select({
      id: conceptosAjusteStock.id,
      clase: conceptosAjusteStock.clase,
      nombre: conceptosAjusteStock.nombre,
      cuentaId: conceptosAjusteStock.cuentaId,
      activo: conceptosAjusteStock.activo,
      cuentaCodigo: planCuentas.codigoCuenta,
      cuentaNombre: planCuentas.nombreCuenta,
    })
    .from(conceptosAjusteStock)
    .leftJoin(planCuentas, eq(planCuentas.id, conceptosAjusteStock.cuentaId))
    .where(and(eq(conceptosAjusteStock.empresaId, empresaId), clase ? eq(conceptosAjusteStock.clase, clase) : undefined))
    .orderBy(asc(conceptosAjusteStock.clase), asc(conceptosAjusteStock.nombre));
}

async function exigirCuentaDeConcepto(tx: Tx, empresaId: string, cuentaId: string | null | undefined) {
  if (!cuentaId) return;
  const [c] = await tx.select().from(planCuentas).where(and(eq(planCuentas.id, cuentaId), eq(planCuentas.empresaId, empresaId)));
  if (!c) throw new Error("La cuenta no pertenece a esta empresa.");
  if (!c.activa || !c.nivelImputable) throw new Error(`La cuenta ${c.codigoCuenta} está inactiva o no es imputable.`);
  if (c.clase === CLASE_DE_ORDEN) throw new Error(`La cuenta ${c.codigoCuenta} es de orden: un ajuste de stock no la puede usar.`);
}

const nombreRepetido = (error: unknown) =>
  error instanceof Error && `${error.message} ${error.cause instanceof Error ? error.cause.message : ""}`.includes("conceptos_ajuste_stock_nombre_unique");

export async function crearConceptoAjuste(empresaId: string, entrada: ConceptoAjusteInput, ctx: AuditoriaCtx) {
  const input = conceptoAjusteSchema.parse(entrada);
  try {
    return await db.transaction(async (tx) => {
      await exigirCuentaDeConcepto(tx, empresaId, input.cuentaId);
      const [concepto] = await tx
        .insert(conceptosAjusteStock)
        .values({ empresaId, clase: input.clase, nombre: input.nombre, cuentaId: input.cuentaId ?? null, activo: input.activo })
        .returning();
      await registrarAuditoria(tx, { empresaId, ctx, tabla: "conceptos_ajuste_stock", registroId: concepto!.id, etiqueta: concepto!.nombre, accion: "crear", despues: concepto });
      return concepto!;
    });
  } catch (error) {
    if (nombreRepetido(error)) throw new Error("Ya hay un concepto con ese nombre.");
    throw error;
  }
}

/** La clase no cambia: los documentos ya hechos con el concepto son de esa clase. */
export async function editarConceptoAjuste(empresaId: string, id: string, entrada: Omit<ConceptoAjusteInput, "clase">, ctx: AuditoriaCtx) {
  const input = conceptoAjusteSchema.omit({ clase: true }).parse(entrada);
  try {
    return await db.transaction(async (tx) => {
      const propio = and(eq(conceptosAjusteStock.id, id), eq(conceptosAjusteStock.empresaId, empresaId));
      const [antes] = await tx.select().from(conceptosAjusteStock).where(propio).for("update");
      if (!antes) throw new Error("El concepto no existe en esta empresa.");
      await exigirCuentaDeConcepto(tx, empresaId, input.cuentaId);
      const [despues] = await tx
        .update(conceptosAjusteStock)
        .set({ nombre: input.nombre, cuentaId: input.cuentaId ?? null, activo: input.activo, updatedAt: new Date() })
        .where(propio)
        .returning();
      await registrarAuditoria(tx, { empresaId, ctx, tabla: "conceptos_ajuste_stock", registroId: id, etiqueta: despues!.nombre, accion: "editar", antes, despues });
      return despues!;
    });
  } catch (error) {
    if (nombreRepetido(error)) throw new Error("Ya hay un concepto con ese nombre.");
    throw error;
  }
}

// ── Documentos ───────────────────────────────────────────────────────────────

/** Deja el periodo tomado hasta confirmar: bloquear el mes (y luego cerrar el ejercicio) espera. */
export async function exigirPeriodo(tx: Tx, empresaId: string, fecha: string) {
  const encontrado = await periodoDe(empresaId, fecha, tx);
  const [periodo] = encontrado ? await tx.select().from(periodosContables).where(eq(periodosContables.id, encontrado.id)).for("share") : [];
  if (!periodo) throw new Error("No hay un periodo contable para esa fecha. Genera el ejercicio.");
  if (BLOQUEA.has(periodo.estado)) throw new Error(`El periodo ${periodo.anio}-${String(periodo.mes).padStart(2, "0")} está bloqueado.`);
}

/** El Kardex se ordena por fecha: un movimiento anterior a otro dejaría mal sus saldos. */
export async function exigirFechaAlDia(tx: Tx, empresaId: string, productoIds: string[], fecha: string) {
  const [ultimo] = await tx
    .select({ fecha: sql<string | null>`max(${stockMovimientos.fecha})` })
    .from(stockMovimientos)
    .where(and(eq(stockMovimientos.empresaId, empresaId), inArray(stockMovimientos.productoId, productoIds)));
  if (ultimo?.fecha && fecha < ultimo.fecha) {
    throw new Error(`La fecha no puede ser anterior al último movimiento de stock de estos productos (${ultimo.fecha}).`);
  }
}

/** Las cuentas de las líneas: de la empresa, imputables, en pesos y con lo que exigen. */
async function exigirCuentasDeLineas(tx: Tx, empresaId: string, lineas: AjusteStockInput["lineas"]) {
  const ids = [...new Set(lineas.map((l) => l.cuentaId))];
  const cuentas = await tx.select().from(planCuentas).where(and(eq(planCuentas.empresaId, empresaId), inArray(planCuentas.id, ids)));
  const centros = [...new Set(lineas.map((l) => l.centroCostoId).filter((x): x is string => !!x))];
  const centrosValidos = centros.length
    ? await tx.select({ id: centrosCosto.id }).from(centrosCosto).where(and(eq(centrosCosto.empresaId, empresaId), eq(centrosCosto.estado, "Activo"), inArray(centrosCosto.id, centros)))
    : [];
  if (centrosValidos.length !== centros.length) throw new Error("Un centro de costo no pertenece a esta empresa o está inactivo.");
  for (const l of lineas) {
    const c = cuentas.find((x) => x.id === l.cuentaId);
    if (!c) throw new Error("Una cuenta no pertenece a esta empresa.");
    if (!c.activa || !c.nivelImputable) throw new Error(`La cuenta ${c.codigoCuenta} está inactiva o no es imputable.`);
    if (c.clase === CLASE_DE_ORDEN) throw new Error(`La cuenta ${c.codigoCuenta} es de orden: un ajuste de stock no la puede usar.`);
    if (c.requiereAnalisisTerceros) throw new Error(`La cuenta ${c.codigoCuenta} exige un socio de negocio: elige otra para el ajuste.`);
    if (c.modoMoneda === "Extranjera fija") throw new Error(`La cuenta ${c.codigoCuenta} es de moneda extranjera.`);
    if (c.requiereCentroCosto && !l.centroCostoId) throw new Error(`La cuenta ${c.codigoCuenta} exige un centro de costo.`);
  }
}

/** Cuenta de existencias de cada producto (la de su grupo o la general), o por qué no se puede usar. */
export async function cuentasDeExistencias(tx: Tx, empresaId: string, productoIds: string[]) {
  const filas = await tx
    .select({ id: productos.id, codigo: productos.codigo, cuenta: productosGrupos.cuentaInventarioDefaultId })
    .from(productos)
    .innerJoin(productosGrupos, eq(productosGrupos.id, productos.grupoId))
    .where(inArray(productos.id, productoIds));
  const general = await resolverCuentaGeneral(tx, empresaId, "compra", "inventario");
  // La cuenta del grupo o de la determinación no viene validada: aquí se contabiliza en ella.
  const ids = [...new Set(filas.map((f) => f.cuenta ?? general).filter((x): x is string => !!x))];
  const validas = new Set(
    ids.length
      ? (await tx.select({ id: planCuentas.id }).from(planCuentas).where(and(eq(planCuentas.empresaId, empresaId), eq(planCuentas.activa, true), eq(planCuentas.nivelImputable, true), ne(planCuentas.clase, CLASE_DE_ORDEN), inArray(planCuentas.id, ids)))).map((c) => c.id)
      : [],
  );
  return new Map<string, { id: string } | { error: string }>(
    filas.map((f) => {
      const cuenta = f.cuenta ?? general;
      if (!cuenta) return [f.id, { error: `El artículo ${f.codigo}: falta la cuenta de Existencias (grupo de artículos o Determinación de cuentas).` }];
      if (!validas.has(cuenta)) return [f.id, { error: `El artículo ${f.codigo}: su cuenta de Existencias está inactiva, no es imputable, es de orden o no es de esta empresa.` }];
      return [f.id, { id: cuenta }];
    }),
  );
}

async function cuentasDeInventario(tx: Tx, empresaId: string, productoIds: string[]) {
  const mapa = new Map<string, string>();
  for (const [id, cuenta] of await cuentasDeExistencias(tx, empresaId, productoIds)) {
    if ("error" in cuenta) throw new Error(cuenta.error);
    mapa.set(id, cuenta.id);
  }
  return mapa;
}

export async function crearAjusteStock(empresaId: string, entrada: AjusteStockInput, ctx: AuditoriaCtx) {
  const input = ajusteStockSchema.parse(entrada);
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    // Serializa la numeración y los cambios de almacenes de la empresa.
    await bloquearEmpresa(tx, empresaId);
    return registrarAjusteTx(tx, empresaId, input, ctx, "ajuste de inventario");
  });
}

/** Graba y contabiliza un documento ya validado. Quien llama toma antes los bloqueos de la empresa. */
export async function registrarAjusteTx(tx: Tx, empresaId: string, input: AjusteStockInput, ctx: AuditoriaCtx, origenAsiento: "ajuste de inventario" | "apertura") {
  const { clase } = input;
  await exigirPeriodo(tx, empresaId, input.fecha);

  const [concepto] = await tx
    .select()
    .from(conceptosAjusteStock)
    .where(and(eq(conceptosAjusteStock.id, input.conceptoId), eq(conceptosAjusteStock.empresaId, empresaId)));
  if (!concepto || concepto.clase !== clase) throw new Error("El concepto no existe para este tipo de documento.");
  if (!concepto.activo) throw new Error(`El concepto ${concepto.nombre} está inactivo.`);

  const ids = [...new Set(input.lineas.map((l) => l.productoId))].sort();
  const validos = await tx
    .select({ id: productos.id })
    .from(productos)
    .where(and(eq(productos.empresaId, empresaId), eq(productos.esInventario, true), eq(productos.estado, "Activo"), inArray(productos.id, ids)));
  if (validos.length !== ids.length) throw new Error("Solo se ajustan productos de inventario activos de esta empresa.");
  await exigirFechaAlDia(tx, empresaId, ids, input.fecha);
  await exigirCuentasDeLineas(tx, empresaId, input.lineas);
  const inventario = await cuentasDeInventario(tx, empresaId, ids);
  if (input.lineas.some((l) => inventario.get(l.productoId) === l.cuentaId)) {
    throw new Error("La cuenta de una línea no puede ser la de Existencias del producto: el inventario no cambiaría en la contabilidad.");
  }
  const lineas = [];
  const resueltos = new Map<string, Awaited<ReturnType<typeof resolverAlmacen>>>();
  for (const l of input.lineas) {
    const clave = l.almacenId ?? "";
    const almacen = resueltos.get(clave) ?? (await resolverAlmacen(tx, empresaId, l.almacenId));
    resueltos.set(clave, almacen);
    lineas.push({ ...l, almacen });
  }

  const anio = input.fecha.slice(0, 4);
  const prefijo = `${PREFIJO[clase]}-${anio}-`;
  const existentes = await tx.select({ codigo: ajustesStock.codigo }).from(ajustesStock).where(eq(ajustesStock.empresaId, empresaId));
  const ultimo = existentes.filter((a) => a.codigo.startsWith(prefijo)).reduce((a, x) => Math.max(a, Number(x.codigo.slice(prefijo.length)) || 0), 0);
  const codigo = `${prefijo}${String(ultimo + 1).padStart(3, "0")}`;
  const glosa = `${NOMBRE[clase]} ${codigo} — ${concepto.nombre}${input.glosa ? `: ${input.glosa}` : ""}`;

  const [ajuste] = await tx
    .insert(ajustesStock)
    .values({ empresaId, clase, codigo, fecha: input.fecha, conceptoId: concepto.id, glosa: input.glosa || null, montoTotal: "0", usuarioCreacionId: ctx.usuarioId })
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
      origen: origenAsiento,
      estado: "contabilizado",
      documentoOrigenId: ajuste!.id,
      documentoOrigenTabla: "ajustes_stock",
    })
    .returning();

  // Mismo orden de productos siempre, para que dos documentos no se bloqueen entre sí.
  const orden = lineas.map((l, i) => ({ l, i })).sort((a, b) => a.l.productoId.localeCompare(b.l.productoId) || a.i - b.i);
  const guardadas: (typeof ajustesStockLineas.$inferInsert)[] = [];
  for (const { l, i } of orden) {
    const origen = { fecha: input.fecha, origenTabla: "ajustes_stock", origenId: ajuste!.id, asientoId: asiento!.id, glosa };
    let costoUnitario: number;
    let costoTotal: number;
    let movimientoId: string;
    if (clase === "entrada") {
      costoUnitario = l.costoUnitario!;
      costoTotal = costoDeEntrada(l.cantidad, costoUnitario);
      ({ movimientoId } = await aplicarEntradaStock(tx, empresaId, l.productoId, { cantidad: l.cantidad, costoUnitario, almacenId: l.almacen.id, ...origen }));
    } else {
      const r = await aplicarSalidaStock(tx, empresaId, l.productoId, { cantidad: l.cantidad, almacenId: l.almacen.id, ...origen });
      ({ costoUnitario, costoTotal, movimientoId } = r);
    }
    if (clase === "entrada" && costoTotal <= 0) throw new Error("Una línea no alcanza a valer $0,0001: revisa la cantidad y el costo.");
    guardadas.push({
      ajusteId: ajuste!.id,
      numeroLinea: i,
      productoId: l.productoId,
      almacenId: l.almacen.id,
      cantidad: l.cantidad.toString(),
      costoUnitario: costoUnitario.toString(),
      costoTotal: costoTotal.toString(),
      cuentaId: l.cuentaId,
      centroCostoId: l.centroCostoId ?? null,
      movimientoId,
    });
  }
  guardadas.sort((a, b) => a.numeroLinea - b.numeroLinea);
  await tx.insert(ajustesStockLineas).values(guardadas);

  // Inventario por cuenta de existencias; la contrapartida por cuenta y centro de costo.
  const existencias = new Map<string, number>();
  const contrapartidas = new Map<string, { cuentaId: string; centroCostoId: string | null; monto: number }>();
  for (const g of guardadas) {
    const monto = Number(g.costoTotal);
    const cuentaInv = inventario.get(g.productoId)!;
    existencias.set(cuentaInv, redondear((existencias.get(cuentaInv) ?? 0) + monto));
    const clave = `${g.cuentaId}|${g.centroCostoId ?? ""}`;
    const c = contrapartidas.get(clave) ?? { cuentaId: g.cuentaId, centroCostoId: g.centroCostoId ?? null, monto: 0 };
    c.monto = redondear(c.monto + monto);
    contrapartidas.set(clave, c);
  }
  const total = redondear([...existencias.values()].reduce((a, x) => a + x, 0));
  const [empresa] = await tx.select({ moneda: empresas.monedaFuncionalId }).from(empresas).where(eq(empresas.id, empresaId));
  const linea = (cuentaId: string, centroCostoId: string | null, monto: number, alDebe: boolean) => ({
    asientoId: asiento!.id,
    cuentaId,
    centroCostoId,
    glosa,
    montoDebeOrigen: (alDebe ? monto : 0).toString(),
    montoHaberOrigen: (alDebe ? 0 : monto).toString(),
    monedaOrigenId: empresa!.moneda,
    tipoCambioAplicado: "1",
    montoDebeFuncional: (alDebe ? monto : 0).toString(),
    montoHaberFuncional: (alDebe ? 0 : monto).toString(),
  });
  const entra = clase === "entrada";
  if (total > 0) {
    await tx.insert(asientosLineas).values([
      ...[...existencias].filter(([, monto]) => monto > 0).map(([cuentaId, monto]) => linea(cuentaId, null, monto, entra)),
      ...[...contrapartidas.values()].filter((c) => c.monto > 0).map((c) => linea(c.cuentaId, c.centroCostoId, c.monto, !entra)),
    ]);
    await registrarAuditoriaCreacionAsiento(tx, empresaId, asiento!.id, ctx);
  } else {
    // Salida de mercadería sin costo: se mueve el stock, pero no hay nada que contabilizar.
    await tx.update(stockMovimientos).set({ asientoId: null }).where(eq(stockMovimientos.asientoId, asiento!.id));
    await tx.delete(asientosContables).where(eq(asientosContables.id, asiento!.id));
  }

  const [final] = await tx
    .update(ajustesStock)
    .set({ montoTotal: total.toString(), asientoId: total > 0 ? asiento!.id : null })
    .where(eq(ajustesStock.id, ajuste!.id))
    .returning();
  await registrarAuditoria(tx, { empresaId, ctx, tabla: "ajustes_stock", registroId: ajuste!.id, etiqueta: codigo, accion: "crear", despues: final });
  return final!;
}

/**
 * Deshace el documento con una reversa: el stock vuelve y el asiento se invierte. Una entrada no se
 * anula si su mercadería ya se movió después.
 */
export async function anularAjusteStock(empresaId: string, id: string, clase: AjusteStockClase, entrada: AnularAjusteStockInput, ctx: AuditoriaCtx) {
  const { motivo, fechaReversa } = anularAjusteStockSchema.parse(entrada);
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    await bloquearEmpresa(tx, empresaId);
    await exigirPeriodo(tx, empresaId, fechaReversa);
    const propio = and(eq(ajustesStock.id, id), eq(ajustesStock.empresaId, empresaId));
    const [antes] = await tx.select().from(ajustesStock).where(propio).for("update");
    // Quien puede anular entradas no anula salidas por esta vía, ni al revés.
    if (!antes || antes.clase !== clase) throw new Error("El documento no existe en esta empresa.");
    if (antes.estado === "anulado") throw new Error("El documento ya está anulado.");
    if (fechaReversa < antes.fecha) throw new Error("La fecha de reversa no puede ser anterior a la del documento.");
    const lineas = await tx.select().from(ajustesStockLineas).where(eq(ajustesStockLineas.ajusteId, id)).orderBy(desc(ajustesStockLineas.numeroLinea));
    const ids = [...new Set(lineas.map((l) => l.productoId))].sort();
    await exigirFechaAlDia(tx, empresaId, ids, fechaReversa);
    if (antes.asientoId) await exigirSinConciliar(tx, antes.asientoId);

    const glosa = `Anulación ${NOMBRE[antes.clase].toLowerCase()} ${antes.codigo}`;
    let reversaId: string | undefined;
    if (antes.asientoId) {
      const [reversa] = await tx
        .insert(asientosContables)
        .values({
          empresaId,
          usuarioId: ctx.usuarioId,
          correlativo: await siguienteCorrelativoAsiento(tx, empresaId, Number(fechaReversa.slice(0, 4))),
          fecha: fechaReversa,
          glosa,
          tipo: "ajuste",
          origen: "ajuste de inventario",
          estado: "contabilizado",
          documentoOrigenId: id,
          documentoOrigenTabla: "ajustes_stock",
        })
        .returning();
      reversaId = reversa!.id;
      const originales = await tx.select().from(asientosLineas).where(eq(asientosLineas.asientoId, antes.asientoId));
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
    }

    // De la última línea a la primera: cada reversa deshace lo que su línea hizo.
    for (const l of lineas) {
      if (!l.movimientoId) throw new Error("Falta el movimiento de stock de una línea.");
      if (antes.clase === "entrada") await aplicarReversaEntrada(tx, empresaId, l.movimientoId, fechaReversa, reversaId);
      else await aplicarReversaSalida(tx, empresaId, l.movimientoId, fechaReversa, reversaId);
    }

    const [despues] = await tx
      .update(ajustesStock)
      .set({ estado: "anulado", fechaReversa, motivoAnulacion: motivo, asientoReversaId: reversaId ?? null, updatedAt: new Date() })
      .where(propio)
      .returning();
    await registrarAuditoria(tx, { empresaId, ctx: { ...ctx, motivo }, tabla: "ajustes_stock", registroId: id, etiqueta: antes.codigo, accion: "cambio_estado", antes, despues });
    return despues!;
  });
}

/** Productos de inventario activos con su costo promedio, para las líneas de los documentos. */
export async function listarProductosParaAjuste(empresaId: string) {
  const filas = await db
    .select({ id: productos.id, codigo: productos.codigo, nombre: productos.nombre, costoPromedio: productoStock.costoPromedio })
    .from(productos)
    .leftJoin(productoStock, and(eq(productoStock.productoId, productos.id), eq(productoStock.empresaId, empresaId)))
    .where(and(eq(productos.empresaId, empresaId), eq(productos.esInventario, true), eq(productos.estado, "Activo")))
    .orderBy(asc(productos.codigo));
  return filas.map((f) => ({ ...f, costoPromedio: Number(f.costoPromedio ?? 0) }));
}

/** Documentos de una clase con sus líneas, más recientes primero. */
export async function listarAjustesStock(empresaId: string, clase: AjusteStockClase) {
  const cabeceras = await db
    .select({ ajuste: ajustesStock, concepto: conceptosAjusteStock.nombre, origen: asientosContables.origen })
    .from(ajustesStock)
    .innerJoin(conceptosAjusteStock, eq(conceptosAjusteStock.id, ajustesStock.conceptoId))
    .leftJoin(asientosContables, eq(asientosContables.id, ajustesStock.asientoId))
    .where(and(eq(ajustesStock.empresaId, empresaId), eq(ajustesStock.clase, clase)))
    .orderBy(desc(ajustesStock.fecha), desc(ajustesStock.codigo));
  if (!cabeceras.length) return [];
  const lineas = await db
    .select({
      ajusteId: ajustesStockLineas.ajusteId,
      numeroLinea: ajustesStockLineas.numeroLinea,
      cantidad: ajustesStockLineas.cantidad,
      costoUnitario: ajustesStockLineas.costoUnitario,
      costoTotal: ajustesStockLineas.costoTotal,
      productoCodigo: productos.codigo,
      productoNombre: productos.nombre,
      almacen: almacenes.codigo,
      cuentaCodigo: planCuentas.codigoCuenta,
      cuentaNombre: planCuentas.nombreCuenta,
    })
    .from(ajustesStockLineas)
    .innerJoin(productos, eq(productos.id, ajustesStockLineas.productoId))
    .innerJoin(almacenes, eq(almacenes.id, ajustesStockLineas.almacenId))
    .innerJoin(planCuentas, eq(planCuentas.id, ajustesStockLineas.cuentaId))
    .where(inArray(ajustesStockLineas.ajusteId, cabeceras.map((c) => c.ajuste.id)))
    .orderBy(asc(ajustesStockLineas.numeroLinea));
  return cabeceras.map((c) => ({ ...c.ajuste, concepto: c.concepto, esApertura: c.origen === "apertura", lineas: lineas.filter((l) => l.ajusteId === c.ajuste.id) }));
}
