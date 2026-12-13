/**
 * Conciliación bancaria (cuentas en moneda funcional): calza los movimientos de las cartolas con
 * las líneas contables de la cuenta del banco. No contabiliza nada.
 */
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { db } from "../client";
import type { Tx } from "../client";
import {
  asientosContables,
  asientosLineas,
  cartolas,
  cartolasMovimientos,
  cheques,
  conciliaciones,
  conciliacionesCartola,
  conciliacionesContables,
  cuentasBancarias,
  empresas,
  pagos,
  pagosMedios,
} from "../schema";
import { registrarAuditoria, type AuditoriaCtx } from "./auditoria";
import { bloquearOperaciones } from "./bloqueos";

type Exec = Pick<typeof db, "select"> | Tx;

// La misma precisión que las columnas de montos, para que el informe cuadre al decimal.
const redondear = (n: number) => Math.round(n * 10_000) / 10_000;
// En diezmilésimas enteras: así el orden de los sumandos no cambia el total.
const sumar = (xs: { monto: number }[]) => xs.reduce((a, x) => a + Math.round(x.monto * 10_000), 0) / 10_000;
/** Días de diferencia que admite una sugerencia automática. */
const DIAS_SUGERENCIA = 5;

export type MovimientoBanco = {
  id: string;
  cartolaId: string;
  fecha: string;
  descripcion: string;
  nroDocumento: string | null;
  monto: number;
  /** Con valor: ya está calzado, pero con algo posterior a la fecha de corte (en tránsito). */
  conciliacionId: string | null;
};

export type LineaLibro = {
  id: string;
  asientoId: string;
  fecha: string;
  correlativo: number | null;
  glosa: string;
  /** Debe − haber: positivo es dinero que entra al banco. */
  monto: number;
  /** N° de pago, comprobante o cheque, para reconocer el movimiento. */
  referencias: string[];
  /** Agrupa un asiento con sus reversas. */
  origenId: string;
  esReversaManual: boolean;
  conciliacionId: string | null;
};

export type Sugerencia = {
  movimientoIds: string[];
  lineaIds: string[];
  motivo: "monto y fecha" | "referencia" | "anulación";
};

export type GrupoConciliado = { id: string; movimientos: MovimientoBanco[]; lineas: LineaLibro[] };

export type DatosConciliacion = {
  hasta: string;
  /** Solo se concilia lo posterior a esta fecha (la del saldo inicial de la cuenta). */
  desde: string | null;
  movimientos: MovimientoBanco[];
  lineas: LineaLibro[];
  sugerencias: Sugerencia[];
  conciliados: GrupoConciliado[];
  resumen: {
    saldoInicial: number;
    /** Saldo inicial más los movimientos de las cartolas hasta la fecha. */
    saldoBanco: number;
    /** Saldo de la cuenta contable del banco a la fecha. */
    saldoLibros: number;
    /** Saldo en libros a la fecha inicial menos el saldo inicial de la cuenta bancaria. */
    diferenciaApertura: number;
    pendienteLibros: number;
    pendienteCartola: number;
    /** El saldo final de la última cartola importada no coincide con el calculado. */
    avisoCartola: { fecha: string; declarado: number; calculado: number } | null;
  };
};

async function exigirCuentaConciliable(exec: Exec, empresaId: string, cuentaBancariaId: string) {
  const [cuenta] = await exec
    .select()
    .from(cuentasBancarias)
    .where(and(eq(cuentasBancarias.id, cuentaBancariaId), eq(cuentasBancarias.empresaId, empresaId)));
  if (!cuenta) throw new Error("La cuenta bancaria no pertenece a esta empresa");
  const [empresa] = await exec.select({ monedaId: empresas.monedaFuncionalId }).from(empresas).where(eq(empresas.id, empresaId));
  if (cuenta.monedaId !== empresa?.monedaId) {
    throw new Error("Por ahora solo se concilian cuentas en la moneda funcional de la empresa.");
  }
  const otras = await exec
    .select({ numero: cuentasBancarias.numeroCuenta })
    .from(cuentasBancarias)
    .where(and(
      eq(cuentasBancarias.empresaId, empresaId),
      eq(cuentasBancarias.cuentaContableId, cuenta.cuentaContableId),
      ne(cuentasBancarias.id, cuenta.id),
    ));
  if (otras.length) {
    throw new Error(
      `La cuenta ${otras.map((o) => o.numero).join(", ")} usa la misma cuenta contable: para conciliar, cada cuenta bancaria necesita la suya.`,
    );
  }
  return cuenta;
}

type Cuenta = Awaited<ReturnType<typeof exigirCuentaConciliable>>;

/** Condiciones de las líneas contables que pueden calzar con el banco. */
const condicionLineas = (empresaId: string, cuenta: Cuenta) =>
  and(
    eq(asientosContables.empresaId, empresaId),
    eq(asientosContables.estado, "contabilizado"),
    ne(asientosContables.libro, "IFRS"),
    eq(asientosLineas.cuentaId, cuenta.cuentaContableId),
    ...(cuenta.fechaSaldoInicial ? [sql`${asientosContables.fecha} > ${cuenta.fechaSaldoInicial}`] : []),
  );

async function leerLineas(exec: Exec, empresaId: string, cuenta: Cuenta): Promise<LineaLibro[]> {
  const filas = await exec
    .select({
      id: asientosLineas.id,
      asientoId: asientosContables.id,
      fecha: asientosContables.fecha,
      correlativo: asientosContables.correlativo,
      glosaAsiento: asientosContables.glosa,
      glosa: asientosLineas.glosa,
      debe: asientosLineas.montoDebeFuncional,
      haber: asientosLineas.montoHaberFuncional,
      origenTabla: asientosContables.documentoOrigenTabla,
      origenId: asientosContables.documentoOrigenId,
    })
    .from(asientosLineas)
    .innerJoin(asientosContables, eq(asientosContables.id, asientosLineas.asientoId))
    .where(condicionLineas(empresaId, cuenta))
    .orderBy(asc(asientosContables.fecha), asc(asientosContables.correlativo), asc(asientosLineas.id));

  const idsPagos = [...new Set(filas.filter((f) => f.origenTabla === "pagos" && f.origenId).map((f) => f.origenId!))];
  const referencias = new Map<string, string[]>();
  const agregar = (id: string, ref: string | null) => {
    if (ref) referencias.set(id, [...(referencias.get(id) ?? []), ref]);
  };
  if (idsPagos.length) {
    const cabeceras = await exec
      .select({ id: pagos.id, numero: pagos.numeroInterno, referencia: pagos.referencia })
      .from(pagos)
      .where(inArray(pagos.id, idsPagos));
    for (const p of cabeceras) {
      agregar(p.id, p.numero);
      agregar(p.id, p.referencia);
    }
    const medios = await exec
      .select({ id: pagosMedios.pagoId, referencia: pagosMedios.referencia, cheque: pagosMedios.chequeNumero })
      .from(pagosMedios)
      .where(inArray(pagosMedios.pagoId, idsPagos));
    for (const med of medios) {
      agregar(med.id, med.referencia);
      agregar(med.id, med.cheque);
    }
    const emitidos = await exec.select({ id: cheques.pagoId, numero: cheques.numero }).from(cheques).where(inArray(cheques.pagoId, idsPagos));
    for (const c of emitidos) agregar(c.id, c.numero);
  }

  return filas.map((f) => ({
    id: f.id,
    asientoId: f.asientoId,
    fecha: f.fecha,
    correlativo: f.correlativo,
    glosa: f.glosa && f.glosa !== f.glosaAsiento ? `${f.glosaAsiento} · ${f.glosa}` : f.glosaAsiento,
    monto: redondear(Number(f.debe) - Number(f.haber)),
    referencias: [...new Set(referencias.get(f.origenId ?? "") ?? [])],
    origenId: f.origenId ?? f.asientoId,
    // La reversa de un asiento manual apunta al asiento original.
    esReversaManual: f.origenTabla === "asientos_contables",
    conciliacionId: null,
  }));
}

async function leerMovimientos(exec: Exec, cuenta: Cuenta): Promise<MovimientoBanco[]> {
  const filas = await exec
    .select()
    .from(cartolasMovimientos)
    .where(and(
      eq(cartolasMovimientos.cuentaBancariaId, cuenta.id),
      ...(cuenta.fechaSaldoInicial ? [sql`${cartolasMovimientos.fecha} > ${cuenta.fechaSaldoInicial}`] : []),
    ))
    .orderBy(asc(cartolasMovimientos.fecha), asc(cartolasMovimientos.createdAt), asc(cartolasMovimientos.id));
  return filas.map((f) => ({
    id: f.id,
    cartolaId: f.cartolaId,
    fecha: f.fecha,
    descripcion: f.descripcion,
    nroDocumento: f.nroDocumento,
    monto: Number(f.monto),
    conciliacionId: null,
  }));
}

const dias = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;
const limpiar = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/^0+/, "");

/** Propone solo lo que no admite duda; la persona siempre confirma. */
function sugerir(movimientos: MovimientoBanco[], lineas: LineaLibro[]): Sugerencia[] {
  const sugerencias: Sugerencia[] = [];
  // Primero las anulaciones: un asiento y su reversa se calzan entre sí, no con el banco.
  const porOrigen = new Map<string, LineaLibro[]>();
  for (const l of lineas) porOrigen.set(l.origenId, [...(porOrigen.get(l.origenId) ?? []), l]);
  const anuladas = new Set<string>();
  for (const grupo of porOrigen.values()) {
    // Una anulación son dos asientos o más que se compensan. Si uno solo ya suma cero, son
    // entradas y salidas reales que hay que buscar en la cartola, salvo que conste su reversa.
    const porAsiento = new Map<string, LineaLibro[]>();
    for (const l of grupo) porAsiento.set(l.asientoId, [...(porAsiento.get(l.asientoId) ?? []), l]);
    const reversado = grupo.some((l) => l.esReversaManual);
    if (porAsiento.size > 1 && sumar(grupo) === 0 && (reversado || [...porAsiento.values()].every((ls) => sumar(ls) !== 0))) {
      sugerencias.push({ movimientoIds: [], lineaIds: grupo.map((l) => l.id), motivo: "anulación" });
      for (const l of grupo) anuladas.add(l.id);
    }
  }

  const libres = lineas.filter((l) => !anuladas.has(l.id));
  const candidatas = new Map<string, { lineas: LineaLibro[]; porReferencia: boolean }>();
  for (const mov of movimientos) {
    const iguales = libres.filter((l) => l.monto === mov.monto && dias(l.fecha, mov.fecha) <= DIAS_SUGERENCIA);
    const documento = mov.nroDocumento ? limpiar(mov.nroDocumento) : "";
    const conReferencia = documento ? iguales.filter((l) => l.referencias.some((r) => limpiar(r) === documento)) : [];
    candidatas.set(mov.id, conReferencia.length ? { lineas: conReferencia, porReferencia: true } : { lineas: iguales, porReferencia: false });
  }
  const pretendientes = new Map<string, number>();
  for (const c of candidatas.values()) for (const l of c.lineas) pretendientes.set(l.id, (pretendientes.get(l.id) ?? 0) + 1);
  for (const [movimientoId, c] of candidatas) {
    if (c.lineas.length !== 1 || pretendientes.get(c.lineas[0]!.id) !== 1) continue;
    sugerencias.push({ movimientoIds: [movimientoId], lineaIds: [c.lineas[0]!.id], motivo: c.porReferencia ? "referencia" : "monto y fecha" });
  }
  return sugerencias;
}

export async function datosConciliacion(empresaId: string, cuentaBancariaId: string, hasta: string): Promise<DatosConciliacion> {
  // Una sola instantánea: un calce hecho a la vez no puede descuadrar el informe.
  return db.transaction(async (tx) => {
    const cuenta = await exigirCuentaConciliable(tx, empresaId, cuentaBancariaId);
    if (cuenta.fechaSaldoInicial && hasta < cuenta.fechaSaldoInicial) {
      const inicio = cuenta.fechaSaldoInicial.split("-").reverse().join("-");
      throw new Error(`La fecha de corte no puede ser anterior al saldo inicial de la cuenta (${inicio}).`);
    }
    const todosMovimientos = await leerMovimientos(tx, cuenta);
    const todasLineas = await leerLineas(tx, empresaId, cuenta);
    const enCartola = await tx
      .select({ grupo: conciliacionesCartola.conciliacionId, id: conciliacionesCartola.movimientoId })
      .from(conciliacionesCartola)
      .innerJoin(conciliaciones, eq(conciliaciones.id, conciliacionesCartola.conciliacionId))
      .where(eq(conciliaciones.cuentaBancariaId, cuenta.id));
    const enLibros = await tx
      .select({ grupo: conciliacionesContables.conciliacionId, id: conciliacionesContables.asientoLineaId })
      .from(conciliacionesContables)
      .innerJoin(conciliaciones, eq(conciliaciones.id, conciliacionesContables.conciliacionId))
      .where(eq(conciliaciones.cuentaBancariaId, cuenta.id));
    const grupoDeMovimiento = new Map(enCartola.map((x) => [x.id, x.grupo]));
    const grupoDeLinea = new Map(enLibros.map((x) => [x.id, x.grupo]));
    for (const x of todosMovimientos) x.conciliacionId = grupoDeMovimiento.get(x.id) ?? null;
    for (const x of todasLineas) x.conciliacionId = grupoDeLinea.get(x.id) ?? null;

    // Un grupo está conciliado a la fecha solo si todo lo que contiene ya había ocurrido.
    const abiertos = new Set<string>();
    for (const x of [...todosMovimientos, ...todasLineas]) if (x.conciliacionId && x.fecha > hasta) abiertos.add(x.conciliacionId);
    const movimientosALaFecha = todosMovimientos.filter((x) => x.fecha <= hasta);
    const lineasALaFecha = todasLineas.filter((x) => x.fecha <= hasta);
    const pendiente = (x: { conciliacionId: string | null }) => !x.conciliacionId || abiertos.has(x.conciliacionId);
    const movimientos = movimientosALaFecha.filter(pendiente);
    const lineas = lineasALaFecha.filter(pendiente);

    const grupos = new Map<string, GrupoConciliado>();
    const grupo = (id: string) => {
      if (!grupos.has(id)) grupos.set(id, { id, movimientos: [], lineas: [] });
      return grupos.get(id)!;
    };
    for (const x of movimientosALaFecha) if (!pendiente(x)) grupo(x.conciliacionId!).movimientos.push(x);
    for (const x of lineasALaFecha) if (!pendiente(x)) grupo(x.conciliacionId!).lineas.push(x);
    const fechaDe = (g: GrupoConciliado) => [...g.movimientos, ...g.lineas].map((x) => x.fecha).sort().at(-1)!;

    const libros = async (limite: string) => {
      const [fila] = await tx
        .select({ saldo: sql<string>`coalesce(sum(${asientosLineas.montoDebeFuncional} - ${asientosLineas.montoHaberFuncional}), 0)` })
        .from(asientosLineas)
        .innerJoin(asientosContables, eq(asientosContables.id, asientosLineas.asientoId))
        .where(and(
          eq(asientosContables.empresaId, empresaId),
          eq(asientosContables.estado, "contabilizado"),
          ne(asientosContables.libro, "IFRS"),
          eq(asientosLineas.cuentaId, cuenta.cuentaContableId),
          sql`${asientosContables.fecha} <= ${limite}`,
        ));
      return redondear(Number(fila?.saldo ?? 0));
    };
    const saldoInicial = Number(cuenta.saldoInicialConciliado);
    const apertura = cuenta.fechaSaldoInicial ? await libros(cuenta.fechaSaldoInicial) : 0;

    const [ultima] = (await tx
      .select({ fechaHasta: cartolas.fechaHasta, saldoFinal: cartolas.saldoFinal })
      .from(cartolas)
      .where(and(
        eq(cartolas.cuentaBancariaId, cuenta.id),
        eq(cartolas.origen, "Archivo"),
        eq(cartolas.estado, "Importada"),
        sql`${cartolas.fechaHasta} <= ${hasta}`,
      ))
      .orderBy(sql`${cartolas.fechaHasta} desc`)
      .limit(1));
    let avisoCartola: DatosConciliacion["resumen"]["avisoCartola"] = null;
    if (ultima && (!cuenta.fechaSaldoInicial || ultima.fechaHasta > cuenta.fechaSaldoInicial)) {
      const calculado = redondear(saldoInicial + sumar(todosMovimientos.filter((x) => x.fecha <= ultima.fechaHasta)));
      const declarado = Number(ultima.saldoFinal);
      if (Math.abs(calculado - declarado) > 0.005) avisoCartola = { fecha: ultima.fechaHasta, declarado, calculado };
    }

    return {
      hasta,
      desde: cuenta.fechaSaldoInicial,
      movimientos,
      lineas,
      sugerencias: sugerir(movimientos.filter((x) => !x.conciliacionId), lineas.filter((x) => !x.conciliacionId)),
      conciliados: [...grupos.values()].sort((a, b) => fechaDe(b).localeCompare(fechaDe(a))),
      resumen: {
        saldoInicial,
        saldoBanco: redondear(saldoInicial + sumar(movimientosALaFecha)),
        saldoLibros: await libros(hasta),
        diferenciaApertura: redondear(apertura - saldoInicial),
        pendienteLibros: sumar(lineas),
        pendienteCartola: sumar(movimientos),
        avisoCartola,
      },
    };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

export type CalceInput = { movimientoIds: string[]; lineaIds: string[] };

/** Crea un grupo; requiere una transacción que ya tomó el candado de la empresa. */
export async function conciliarTx(
  tx: Tx,
  empresaId: string,
  cuentaBancariaId: string,
  calce: CalceInput,
  ctx: AuditoriaCtx,
) {
  const cuenta = await exigirCuentaConciliable(tx, empresaId, cuentaBancariaId);
  const movimientoIds = [...new Set(calce.movimientoIds)];
  const lineaIds = [...new Set(calce.lineaIds)];

  const movimientos = (await leerMovimientos(tx, cuenta)).filter((x) => movimientoIds.includes(x.id));
  const lineas = (await leerLineas(tx, empresaId, cuenta)).filter((x) => lineaIds.includes(x.id));
  if (movimientos.length !== movimientoIds.length || lineas.length !== lineaIds.length) {
    throw new Error("Una de las partidas no está disponible para esta cuenta.");
  }
  const usadas = [
    ...(movimientoIds.length ? await tx.select({ id: conciliacionesCartola.id }).from(conciliacionesCartola).where(inArray(conciliacionesCartola.movimientoId, movimientoIds)) : []),
    ...(lineaIds.length ? await tx.select({ id: conciliacionesContables.id }).from(conciliacionesContables).where(inArray(conciliacionesContables.asientoLineaId, lineaIds)) : []),
  ];
  if (usadas.length) throw new Error("Una de las partidas ya está conciliada. Actualiza la pantalla.");
  if (sumar(movimientos) !== sumar(lineas)) {
    throw new Error(
      `No se puede conciliar: la cartola no suma lo mismo que los libros (${sumar(movimientos).toLocaleString("es-CL")} contra ${sumar(lineas).toLocaleString("es-CL")}).`,
    );
  }

  if (movimientoIds.length + lineaIds.length < 2) throw new Error("Elige al menos dos partidas para conciliar.");

  const [grupo] = await tx
    .insert(conciliaciones)
    .values({ empresaId, cuentaBancariaId, usuarioId: ctx?.usuarioId ?? null })
    .returning();
  if (movimientoIds.length) {
    await tx.insert(conciliacionesCartola).values(movimientoIds.map((movimientoId) => ({ conciliacionId: grupo!.id, movimientoId })));
  }
  if (lineaIds.length) {
    await tx.insert(conciliacionesContables).values(lineaIds.map((asientoLineaId) => ({ conciliacionId: grupo!.id, asientoLineaId })));
  }
  if (ctx) {
    await registrarAuditoria(tx, {
      empresaId,
      ctx,
      tabla: "conciliaciones",
      registroId: grupo!.id,
      etiqueta: `Cuenta ${cuenta.numeroCuenta}`,
      accion: "crear",
      despues: { movimientos: movimientoIds.length, lineas: lineaIds.length, monto: sumar(lineas) },
    });
  }
  return grupo!;
}

/** Concilia uno o varios grupos de una vez: o quedan todos o ninguno. */
export async function conciliar(empresaId: string, cuentaBancariaId: string, calces: CalceInput[], ctx: AuditoriaCtx) {
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    for (const calce of calces) await conciliarTx(tx, empresaId, cuentaBancariaId, calce, ctx);
  });
}

export async function deshacerConciliacion(empresaId: string, conciliacionId: string, ctx: AuditoriaCtx) {
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    const [grupo] = await tx
      .select()
      .from(conciliaciones)
      .where(and(eq(conciliaciones.id, conciliacionId), eq(conciliaciones.empresaId, empresaId)));
    if (!grupo) throw new Error("La conciliación no existe. Actualiza la pantalla.");
    await tx.delete(conciliaciones).where(eq(conciliaciones.id, grupo.id));
    if (ctx) {
      await registrarAuditoria(tx, {
        empresaId,
        ctx,
        tabla: "conciliaciones",
        registroId: grupo.id,
        etiqueta: "Conciliación bancaria",
        accion: "eliminar",
        antes: grupo,
      });
    }
  });
}

/** Lo que ya pasó por el banco y está conciliado no se puede revertir sin deshacer el calce. */
export async function exigirSinConciliar(tx: Tx, asientoId: string) {
  const [fila] = await tx
    .select({ id: conciliacionesContables.id })
    .from(conciliacionesContables)
    .innerJoin(asientosLineas, eq(asientosLineas.id, conciliacionesContables.asientoLineaId))
    .where(eq(asientosLineas.asientoId, asientoId))
    .limit(1);
  if (fila) {
    throw new Error("Este movimiento está conciliado con la cartola del banco: deshaz la conciliación en Tesorería antes de anularlo o cambiarlo.");
  }
}

/** Cuántas conciliaciones tiene la cuenta bancaria (para proteger sus datos base). */
export async function tieneConciliaciones(exec: Exec, cuentaBancariaId: string) {
  const [fila] = await exec
    .select({ id: conciliaciones.id })
    .from(conciliaciones)
    .where(eq(conciliaciones.cuentaBancariaId, cuentaBancariaId))
    .limit(1);
  return !!fila;
}

/** Movimiento pendiente que se va a registrar como pago o cobro (null si no corresponde). */
export async function obtenerMovimientoPorRegistrar(empresaId: string, movimientoId: string) {
  const [fila] = await db
    .select({ movimiento: cartolasMovimientos, cuentaContableId: cuentasBancarias.cuentaContableId })
    .from(cartolasMovimientos)
    .innerJoin(cuentasBancarias, eq(cuentasBancarias.id, cartolasMovimientos.cuentaBancariaId))
    .where(and(eq(cartolasMovimientos.id, movimientoId), eq(cuentasBancarias.empresaId, empresaId)));
  if (!fila) return null;
  const [conciliado] = await db
    .select({ id: conciliacionesCartola.id })
    .from(conciliacionesCartola)
    .where(eq(conciliacionesCartola.movimientoId, movimientoId));
  if (conciliado) return null;
  const { movimiento: m } = fila;
  return {
    id: m.id,
    cuentaBancariaId: m.cuentaBancariaId,
    cuentaContableId: fila.cuentaContableId,
    fecha: m.fecha,
    descripcion: m.descripcion,
    nroDocumento: m.nroDocumento,
    monto: Number(m.monto),
  };
}
