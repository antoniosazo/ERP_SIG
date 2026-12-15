import { hoyEnChile } from "@erp/shared";
import type { CerrarEjercicioInput, LibroContable } from "@erp/shared";
import { and, desc, eq, gt, gte, lte, sql } from "drizzle-orm";
import { db } from "../client";
import type { Tx } from "../client";
import { asientosContables, asientosLineas, cierresEjercicio, empresas, periodosContables, planCuentas } from "../schema";
import { registrarAuditoria, type AuditoriaCtx } from "./auditoria";
import { registrarAuditoriaCreacionAsiento, siguienteCorrelativoAsiento } from "./asientos";
import { obtenerAsientoCompraContabilizado } from "./documentos-compra";
import { bloquearOperaciones } from "./bloqueos";
import { RUIDO, sinRuido } from "./moneda-extranjera";
import { exigirSinConciliar } from "./conciliacion";
import { listarPeriodos } from "./periodos";
import { listarPlanCuentasDeEmpresa } from "./plan-cuentas";

const TABLA_CIERRES = "cierres_ejercicio";
/**
 * Deja fuera el asiento de cierre (y su reversa al reabrir), que deja en cero las cuentas de
 * resultado. Para toda suma que quiera mostrar el resultado de un año.
 */
export const noEsCierre = sql`${asientosContables.documentoOrigenTabla} is distinct from ${TABLA_CIERRES}`;

const CLASES_RESULTADO = ["Ingresos", "Costos y Gastos"] as const;

export type LineaCierre = {
  cuentaId: string;
  codigo: string;
  nombre: string;
  clase: "Ingresos" | "Costos y Gastos";
  /** Saldo del año que la línea de cierre deja en cero (positivo = lo que tenía la cuenta). */
  saldo: number;
  /** Libro de los asientos que suman ese saldo: cada libro se cierra con su propio asiento. */
  libro: LibroContable;
};

export type EstadoCierreEjercicio = {
  anio: number;
  /** Null si nunca se cerró; si no, el último intento (puede estar anulado). */
  cierre: {
    id: string;
    estado: "contabilizado" | "anulado";
    cuentaResultadoId: string;
    montoResultado: number;
    asientoId: string | null;
    fechaReapertura: string | null;
    motivoReapertura: string | null;
  } | null;
  /** Motivos por los que no se puede cerrar ahora mismo (vacío = se puede). */
  bloqueos: string[];
  /** Una por cuenta y libro. */
  lineas: LineaCierre[];
  /** Los totales son los del libro tributario (con lo que vale para ambos). */
  totalIngresos: number;
  totalGastos: number;
  resultado: number;
  resultadoIfrs: number;
};

/** En este orden se crean los asientos de cierre: el primero queda anotado en el cierre. */
const LIBROS_CIERRE: LibroContable[] = ["Ambos", "Tributario", "IFRS"];
const sumar = (lineas: LineaCierre[], clase: LineaCierre["clase"], libro: "Tributario" | "IFRS") =>
  sinRuido(lineas.filter((l) => l.clase === clase && (l.libro === libro || l.libro === "Ambos")).reduce((a, l) => a + l.saldo, 0));

/**
 * Calcula (sin escribir nada) qué pasaría al cerrar `anio`: las líneas que zanjarían cada
 * cuenta de Ingresos/Costos y Gastos, el resultado, y por qué no se podría cerrar hoy
 * (períodos abiertos, año anterior sin cerrar, año ya cerrado). Misma lectura que usa
 * `cerrarEjercicio` para validar, así la UI puede mostrar el motivo antes de intentarlo.
 */
export async function estadoCierreEjercicio(
  empresaId: string,
  anio: number,
  exec: Pick<typeof db, "select"> | Tx = db,
  /** Solo para pruebas: la fecha de hoy. */
  hoy = hoyEnChile(),
): Promise<EstadoCierreEjercicio> {
  const bloqueos: string[] = [];
  const periodos = await listarPeriodos(empresaId, exec);
  const delAnio = periodos.filter((p) => p.anio === anio);
  if (delAnio.length < 12) {
    bloqueos.push(`Faltan períodos de ${anio}: genera el ejercicio completo antes de cerrarlo.`);
  } else {
    const abiertos = delAnio.filter((p) => p.estado !== "Bloqueado").map((p) => String(p.mes).padStart(2, "0"));
    if (abiertos.length) bloqueos.push(`Hay meses sin bloquear en ${anio}: ${abiertos.join(", ")}.`);
  }

  const anioAnteriorTienePeriodos = periodos.some((p) => p.anio === anio - 1);
  const [cierreAnterior] = anioAnteriorTienePeriodos
    ? await exec
        .select({ estado: cierresEjercicio.estado })
        .from(cierresEjercicio)
        .where(and(eq(cierresEjercicio.empresaId, empresaId), eq(cierresEjercicio.anio, anio - 1)))
    : [];
  if (anioAnteriorTienePeriodos && cierreAnterior?.estado !== "contabilizado") {
    bloqueos.push(`Cierra primero el ejercicio ${anio - 1} (los cierres son secuenciales).`);
  }

  const [cierreRow] = await exec
    .select()
    .from(cierresEjercicio)
    .where(and(eq(cierresEjercicio.empresaId, empresaId), eq(cierresEjercicio.anio, anio)));
  if (cierreRow?.estado === "contabilizado") {
    bloqueos.push(`El ejercicio ${anio} ya está cerrado. Reábrelo si necesitas corregirlo.`);
  } else if (hoy <= `${anio}-12-31`) {
    // Bloquear los 12 meses no basta: todavía se pueden dar de baja y registrar movimientos de otro mes.
    bloqueos.push(`El ejercicio ${anio} aún no termina: se puede cerrar desde el 1 de enero de ${anio + 1}.`);
  }

  const plan = await listarPlanCuentasDeEmpresa(empresaId, exec);
  const porId = new Map(plan.map((c) => [c.id, c]));
  const rows = await exec
    .select({
      cuentaId: asientosLineas.cuentaId,
      libro: asientosContables.libro,
      debe: sql<string>`coalesce(sum(${asientosLineas.montoDebeFuncional}), 0)`,
      haber: sql<string>`coalesce(sum(${asientosLineas.montoHaberFuncional}), 0)`,
    })
    .from(asientosLineas)
    .innerJoin(asientosContables, eq(asientosContables.id, asientosLineas.asientoId))
    .innerJoin(planCuentas, eq(planCuentas.id, asientosLineas.cuentaId))
    .where(
      and(
        eq(asientosContables.empresaId, empresaId),
        eq(asientosContables.estado, "contabilizado"),
        gte(asientosContables.fecha, `${anio}-01-01`),
        lte(asientosContables.fecha, `${anio}-12-31`),
        // Cerrado, se sigue mostrando lo que se traspasó; abierto, cierre y reversa se anulan igual.
        noEsCierre,
        sql`${planCuentas.clase} in ('Ingresos', 'Costos y Gastos')`,
      ),
    )
    .groupBy(asientosLineas.cuentaId, asientosContables.libro);

  const lineas: LineaCierre[] = [];
  for (const r of rows) {
    const c = porId.get(r.cuentaId);
    if (!c) continue;
    const clase = c.clase as "Ingresos" | "Costos y Gastos";
    // El cierre deja la cuenta en cero con todo lo que guarda, incluidas las fracciones antiguas.
    const saldo = sinRuido(clase === "Ingresos" ? Number(r.haber) - Number(r.debe) : Number(r.debe) - Number(r.haber));
    if (Math.abs(saldo) < RUIDO) continue;
    lineas.push({ cuentaId: c.id, codigo: c.codigoCuenta, nombre: c.nombreCuenta, clase, saldo, libro: r.libro });
  }
  lineas.sort((a, b) => a.codigo.localeCompare(b.codigo, "es", { numeric: true }) || LIBROS_CIERRE.indexOf(a.libro) - LIBROS_CIERRE.indexOf(b.libro));

  const totalIngresos = sumar(lineas, "Ingresos", "Tributario");
  const totalGastos = sumar(lineas, "Costos y Gastos", "Tributario");

  return {
    anio,
    cierre: cierreRow
      ? {
          id: cierreRow.id,
          estado: cierreRow.estado,
          cuentaResultadoId: cierreRow.cuentaResultadoId,
          montoResultado: Number(cierreRow.montoResultado),
          asientoId: cierreRow.asientoId,
          fechaReapertura: cierreRow.fechaReapertura,
          motivoReapertura: cierreRow.motivoReapertura,
        }
      : null,
    bloqueos,
    lineas,
    totalIngresos,
    totalGastos,
    resultado: sinRuido(totalIngresos - totalGastos),
    resultadoIfrs: sinRuido(sumar(lineas, "Ingresos", "IFRS") - sumar(lineas, "Costos y Gastos", "IFRS")),
  };
}

/**
 * Años cerrados cuando el cierre era un solo asiento para los dos libros, y que tienen montos
 * propios de un libro: por libro no cuadran hasta reabrirlos y volver a cerrarlos.
 */
export async function ejerciciosSinSepararPorLibro(empresaId: string): Promise<number[]> {
  const { rows } = await db.execute(sql`
    select c.anio from cierres_ejercicio c left join asientos_contables a on a.id = c.asiento_id
    where c.empresa_id = ${empresaId} and c.estado = 'contabilizado' and a.documento_origen_id is null
      -- Lo que un libro tiene y no se anula dentro de él mismo.
      and exists (select 1 from asientos_contables x
        join asientos_lineas l on l.asiento_id = x.id join plan_cuentas p on p.id = l.cuenta_id
        where x.empresa_id = c.empresa_id and x.anio = c.anio and x.estado = 'contabilizado' and x.libro <> 'Ambos'
          and x.documento_origen_tabla is distinct from 'cierres_ejercicio'
          and p.clase in ('Ingresos', 'Costos y Gastos')
        group by l.cuenta_id, x.libro
        having sum(l.monto_debe_funcional - l.monto_haber_funcional) <> 0)
    order by c.anio desc`);
  return rows.map((r) => Number(r.anio));
}

/** El asiento que deja en cero lo que un libro tiene en las cuentas de resultado. */
async function contabilizarCierre(tx: Tx, empresaId: string, input: CerrarEjercicioInput, libro: LibroContable, lineas: LineaCierre[], cierreId: string, ctx: AuditoriaCtx) {
  const resultado = sinRuido(lineas.reduce((a, l) => a + (l.clase === "Ingresos" ? l.saldo : -l.saldo), 0));
  const correlativo = await siguienteCorrelativoAsiento(tx, empresaId, input.anio);
  const fecha = `${input.anio}-12-31`;
  const [asiento] = await tx
    .insert(asientosContables)
    .values({
      empresaId,
      usuarioId: ctx.usuarioId,
      correlativo,
      fecha,
      glosa: `Cierre del ejercicio ${input.anio}${libro === "Ambos" ? "" : ` — libro ${libro}`}`,
      tipo: "ajuste",
      origen: "cierre de ejercicio",
      libro,
      estado: "contabilizado",
      documentoOrigenTabla: TABLA_CIERRES,
      documentoOrigenId: cierreId,
    })
    .returning();
  if (!asiento) throw new Error("No se pudo crear el asiento de cierre");

  // Ingreso (crédito) se lleva a 0 debitándolo; Gasto (débito), acreditándolo. Una cuenta con el
  // saldo al revés (p. ej. devoluciones en ingresos) va por el otro lado, nunca en negativo.
  const lineasAsiento = lineas.map((l) => {
    const alDebe = (l.clase === "Ingresos") === l.saldo > 0;
    const monto = Math.abs(l.saldo).toString();
    return {
      asientoId: asiento.id,
      cuentaId: l.cuentaId,
      terceroId: null,
      glosa: `Cierre ${input.anio} — ${l.nombre}`,
      montoDebeOrigen: alDebe ? monto : "0",
      montoHaberOrigen: alDebe ? "0" : monto,
      monedaOrigenId: null as never,
      tipoCambioAplicado: "1",
      montoDebeFuncional: alDebe ? monto : "0",
      montoHaberFuncional: alDebe ? "0" : monto,
      documentoReferenciaId: asiento.id,
    };
  });
  // Los saldos de resultado se cierran en la moneda funcional, aunque vengan de documentos en otra.
  const [empresa] = await tx.select({ funcionalId: empresas.monedaFuncionalId }).from(empresas).where(eq(empresas.id, empresaId));
  const monedaFuncionalId = empresa!.funcionalId!;
  for (const l of lineasAsiento) l.monedaOrigenId = monedaFuncionalId as never;

  lineasAsiento.push({
    asientoId: asiento.id,
    cuentaId: input.cuentaResultadoId,
    terceroId: null,
    glosa: `Cierre ${input.anio} — ${resultado >= 0 ? "utilidad" : "pérdida"} del ejercicio`,
    montoDebeOrigen: (resultado < 0 ? -resultado : 0).toString(),
    montoHaberOrigen: (resultado >= 0 ? resultado : 0).toString(),
    monedaOrigenId: monedaFuncionalId as never,
    tipoCambioAplicado: "1",
    montoDebeFuncional: (resultado < 0 ? -resultado : 0).toString(),
    montoHaberFuncional: (resultado >= 0 ? resultado : 0).toString(),
    documentoReferenciaId: asiento.id,
  });
  const descuadre = sinRuido(lineasAsiento.reduce((a, l) => a + Number(l.montoDebeFuncional) - Number(l.montoHaberFuncional), 0));
  if (descuadre !== 0) throw new Error(`El asiento de cierre no cuadra (diferencia ${descuadre}).`);
  await tx.insert(asientosLineas).values(lineasAsiento);
  await registrarAuditoriaCreacionAsiento(tx, empresaId, asiento.id, ctx);
  return { id: asiento.id, correlativo };
}

export async function cerrarEjercicio(empresaId: string, input: CerrarEjercicioInput, ctx: AuditoriaCtx, opciones: { hoy?: string } = {}) {
  return db.transaction(async (tx) => {
    // Espera a las operaciones en curso y a quien esté cambiando un período: lo que se suma no cambia.
    await bloquearOperaciones(tx, empresaId);
    // El número del asiento se toma antes que el bloqueo del cierre, en el mismo orden que quien
    // registra (número y después asiento): al revés se esperarían uno al otro.
    await siguienteCorrelativoAsiento(tx, empresaId, input.anio);
    // Espera a los asientos del año que se están registrando y detiene a los que vengan.
    await tx.execute(sql`select pg_advisory_xact_lock(bloqueo_cierre(${empresaId}::uuid, ${input.anio}::int))`);
    const estado = await estadoCierreEjercicio(empresaId, input.anio, tx, opciones.hoy);
    if (estado.bloqueos.length) throw new Error(estado.bloqueos[0]);
    const resultado = estado.resultado;

    const [cuenta] = await tx
      .select()
      .from(planCuentas)
      .where(and(eq(planCuentas.id, input.cuentaResultadoId), eq(planCuentas.empresaId, empresaId)));
    if (!cuenta) throw new Error("La cuenta de resultado no pertenece a esta empresa");
    if (!cuenta.nivelImputable || !cuenta.activa) throw new Error(`La cuenta ${cuenta.codigoCuenta} no está disponible`);
    if (cuenta.clase !== "Patrimonio") throw new Error(`La cuenta ${cuenta.codigoCuenta} debe ser de Patrimonio`);

    const [existente] = await tx
      .select()
      .from(cierresEjercicio)
      .where(and(eq(cierresEjercicio.empresaId, empresaId), eq(cierresEjercicio.anio, input.anio)));
    const valores = {
      cuentaResultadoId: input.cuentaResultadoId,
      montoResultado: resultado.toString(),
      estado: "contabilizado" as const,
      asientoId: null,
      asientoReversaId: null,
      fechaReapertura: null,
      motivoReapertura: null,
      usuarioId: ctx?.usuarioId ?? null,
      updatedAt: new Date(),
    };
    let [cierre] = existente
      ? await tx.update(cierresEjercicio).set(valores).where(eq(cierresEjercicio.id, existente.id)).returning()
      : await tx.insert(cierresEjercicio).values({ empresaId, anio: input.anio, ...valores }).returning();
    if (!cierre) throw new Error("No se pudo registrar el cierre");

    // Un asiento por cada libro con saldos; un año sin saldos se cierra sin asiento.
    const asientos: { id: string; correlativo: number }[] = [];
    for (const libro of LIBROS_CIERRE) {
      const delLibro = estado.lineas.filter((l) => l.libro === libro);
      if (delLibro.length) asientos.push(await contabilizarCierre(tx, empresaId, input, libro, delLibro, cierre.id, ctx));
    }
    const principal = asientos[0] ?? null;
    if (principal) {
      [cierre] = await tx.update(cierresEjercicio).set({ asientoId: principal.id }).where(eq(cierresEjercicio.id, cierre.id)).returning();
    }

    if (ctx) {
      await registrarAuditoria(tx, {
        empresaId,
        ctx,
        tabla: "cierres_ejercicio",
        registroId: cierre!.id,
        etiqueta: `Cierre del ejercicio ${input.anio}`,
        accion: existente ? "editar" : "crear",
        despues: { anio: input.anio, resultado, cuenta: cuenta.codigoCuenta, asiento: principal?.correlativo ?? null, lineas: estado.lineas.length },
      });
    }
    return { cierre: cierre!, correlativoAsiento: principal?.correlativo ?? null, resultado };
  });
}

/**
 * Los asientos que se crearon juntos al cerrar (o al reabrir): el anotado en el cierre y los que
 * le siguen en numeración sin saltos (se crean en una sola transacción). Los de otros intentos
 * quedan separados por la reversa o el cierre intermedio. Un cierre hecho cuando había un solo
 * asiento no los enlazaba: queda solo ese.
 */
async function asientosDelCierre(exec: Pick<typeof db, "select"> | Tx, primeroId: string) {
  const [primero] = await exec.select().from(asientosContables).where(eq(asientosContables.id, primeroId));
  if (!primero) return [];
  // El anotado entra siempre; los enlazados se le suman.
  if (!primero.documentoOrigenId) return [primero];
  const resto = await exec
    .select()
    .from(asientosContables)
    .where(
      and(
        eq(asientosContables.empresaId, primero.empresaId),
        eq(asientosContables.documentoOrigenTabla, TABLA_CIERRES),
        eq(asientosContables.documentoOrigenId, primero.documentoOrigenId),
        eq(asientosContables.origen, primero.origen!),
        eq(asientosContables.anio, primero.anio),
        gt(asientosContables.correlativo, primero.correlativo!),
      ),
    )
    .orderBy(asientosContables.correlativo);
  return [primero, ...resto.filter((a, i) => a.correlativo === primero.correlativo! + i + 1)];
}

async function reversarCierre(tx: Tx, empresaId: string, anio: number, cab: typeof asientosContables.$inferSelect, cierreId: string, motivo: string, ctx: AuditoriaCtx) {
  await exigirSinConciliar(tx, cab.id);

  const original = await tx.select().from(asientosLineas).where(eq(asientosLineas.asientoId, cab.id));
  const correlativo = await siguienteCorrelativoAsiento(tx, empresaId, anio);
  const [reversa] = await tx
    .insert(asientosContables)
    .values({
      empresaId,
      usuarioId: ctx.usuarioId,
      correlativo,
      fecha: `${anio}-12-31`,
      glosa: `Reversa: ${cab.glosa}`,
      tipo: "ajuste",
      origen: "reapertura de ejercicio",
      // La reversa va al mismo libro que lo que reversa.
      libro: cab.libro,
      estado: "contabilizado",
      documentoOrigenTabla: TABLA_CIERRES,
      documentoOrigenId: cierreId,
    })
    .returning();
  if (!reversa) throw new Error("No se pudo crear el asiento de reversa");
  await tx.insert(asientosLineas).values(
    original.map((l) => ({
      asientoId: reversa.id,
      cuentaId: l.cuentaId,
      centroCostoId: l.centroCostoId,
      terceroId: l.terceroId,
      glosa: `Reversa: ${l.glosa ?? ""}`.trim(),
      montoDebeOrigen: l.montoHaberOrigen,
      montoHaberOrigen: l.montoDebeOrigen,
      monedaOrigenId: l.monedaOrigenId,
      tipoCambioAplicado: l.tipoCambioAplicado,
      montoDebeFuncional: l.montoHaberFuncional,
      montoHaberFuncional: l.montoDebeFuncional,
      documentoReferenciaId: reversa.id,
    })),
  );
  await registrarAuditoriaCreacionAsiento(tx, empresaId, reversa.id, { ...ctx, motivo });
  return { id: reversa.id, correlativo };
}

export async function reabrirEjercicio(empresaId: string, anio: number, motivo: string, ctx: AuditoriaCtx) {
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    const [cierre] = await tx
      .select()
      .from(cierresEjercicio)
      .where(and(eq(cierresEjercicio.empresaId, empresaId), eq(cierresEjercicio.anio, anio)))
      .for("update");
    if (!cierre || cierre.estado !== "contabilizado") throw new Error(`El ejercicio ${anio} no está cerrado`);

    // Los cierres son secuenciales: no se reabre un año con otro posterior cerrado, aunque entre
    // ambos falte alguno.
    const [posterior] = await tx
      .select({ anio: cierresEjercicio.anio })
      .from(cierresEjercicio)
      .where(and(eq(cierresEjercicio.empresaId, empresaId), gt(cierresEjercicio.anio, anio), eq(cierresEjercicio.estado, "contabilizado")))
      .orderBy(desc(cierresEjercicio.anio))
      .limit(1);
    if (posterior) throw new Error(`Reabre primero el ejercicio ${posterior.anio} (los cierres son secuenciales).`);

    // Sin asiento de cierre no hay nada que reversar.
    const reversas: { id: string; correlativo: number }[] = [];
    for (const asiento of cierre.asientoId ? await asientosDelCierre(tx, cierre.asientoId) : []) {
      reversas.push(await reversarCierre(tx, empresaId, anio, asiento, cierre.id, motivo, ctx));
    }
    const reversa = reversas[0] ?? null;

    const [act] = await tx
      .update(cierresEjercicio)
      .set({
        estado: "anulado",
        asientoReversaId: reversa?.id ?? null,
        fechaReapertura: hoyEnChile(),
        motivoReapertura: motivo,
        updatedAt: new Date(),
      })
      .where(eq(cierresEjercicio.id, cierre.id))
      .returning();
    if (ctx) {
      await registrarAuditoria(tx, {
        empresaId,
        ctx: { ...ctx, motivo },
        tabla: "cierres_ejercicio",
        registroId: cierre.id,
        etiqueta: `Cierre del ejercicio ${anio}`,
        accion: "cambio_estado",
        antes: { estado: "contabilizado" },
        despues: { estado: "anulado", reversa: reversa?.correlativo ?? null },
      });
    }
    return act!;
  });
}

export async function obtenerCierreConAsiento(empresaId: string, anio: number) {
  const estado = await estadoCierreEjercicio(empresaId, anio);
  const cargar = async (primeroId: string | null | undefined) => {
    const filas = primeroId ? await asientosDelCierre(db, primeroId) : [];
    const asientos = await Promise.all(filas.map(async (a) => {
      const detalle = await obtenerAsientoCompraContabilizado(a.id, empresaId);
      return detalle && { ...detalle, libro: a.libro };
    }));
    return asientos.filter((a) => a !== null);
  };
  const [anulado] =
    estado.cierre?.estado === "anulado"
      ? await db
          .select({ asientoReversaId: cierresEjercicio.asientoReversaId })
          .from(cierresEjercicio)
          .where(and(eq(cierresEjercicio.empresaId, empresaId), eq(cierresEjercicio.anio, anio)))
      : [];
  return { ...estado, asientos: await cargar(estado.cierre?.asientoId), reversas: await cargar(anulado?.asientoReversaId) };
}
