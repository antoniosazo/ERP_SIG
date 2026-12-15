import { and, eq, lt, lte, gte, or, sql } from "drizzle-orm";
import { db } from "../client";
import { asientosContables, asientosLineas, planCuentas } from "../schema";
import { noEsCierre } from "./cierre-ejercicio";
import { delLibro, type LibroInforme } from "./libro-informe";
import { RUIDO, decimalesDeEmpresa, redondearSaldo, sinRuido } from "./moneda-extranjera";
import { listarPlanCuentasDeEmpresa } from "./plan-cuentas";

const CLASES_BALANCE = ["Activo", "Pasivo", "Patrimonio"];
const CLASES_RESULTADO = ["Ingresos", "Costos y Gastos"];
const porCodigo = (a: string, b: string) => a.localeCompare(b, "es", { numeric: true });
const inicioDeAnio = (fecha: string) => `${fecha.slice(0, 4)}-01-01`;

// ── Balance de 8 columnas ───────────────────────────────────────────────────

export type FilaBalance = {
  /** `null` en la línea calculada de resultados anteriores, que no es una cuenta del plan. */
  cuentaId: string | null;
  codigo: string;
  nombre: string;
  clase: string;
  debe: number;
  haber: number;
  deudor: number;
  acreedor: number;
  activo: number;
  pasivo: number;
  perdida: number;
  ganancia: number;
};

export type TotalesBalance = Omit<FilaBalance, "cuentaId" | "codigo" | "nombre" | "clase">;

const columnasVacias = (): TotalesBalance => ({
  debe: 0,
  haber: 0,
  deudor: 0,
  acreedor: 0,
  activo: 0,
  pasivo: 0,
  perdida: 0,
  ganancia: 0,
});

/**
 * Balance de 8 columnas (sumas, saldos, inventario, resultados) al `hasta`. Las cuentas de
 * balance acumulan desde el inicio; las de resultado, el ejercicio (año). Solo asientos
 * contabilizados y moneda funcional. Las cuentas de orden solo figuran en sumas y saldos.
 * El cierre del año de `hasta` no se considera (muestra el resultado antes de cerrar); los de
 * años anteriores sí, para que ese resultado quede en el patrimonio. El resultado de años
 * anteriores que no se han cerrado va en una línea aparte, para que el balance cuadre.
 */
export async function balanceOchoColumnas(empresaId: string, hasta: string, libro: LibroInforme = "Tributario") {
  // Lo anterior a este año en las cuentas de resultado no va en la cuenta: se suma aparte.
  const anterior = sql`(${planCuentas.clase} in ('Ingresos', 'Costos y Gastos') and ${asientosContables.fecha} < ${inicioDeAnio(hasta)})`;
  // Una sola consulta: un cierre confirmado a la mitad no puede quedar contado a medias.
  const rows = await db
    .select({
      cuentaId: planCuentas.id,
      codigo: planCuentas.codigoCuenta,
      nombre: planCuentas.nombreCuenta,
      clase: planCuentas.clase,
      debe: sql<string>`coalesce(sum(${asientosLineas.montoDebeFuncional}) filter (where not ${anterior}), 0)`,
      haber: sql<string>`coalesce(sum(${asientosLineas.montoHaberFuncional}) filter (where not ${anterior}), 0)`,
      lineas: sql<number>`(count(*) filter (where not ${anterior}))::int`,
      netoAnterior: sql<string>`coalesce(sum(${asientosLineas.montoDebeFuncional} - ${asientosLineas.montoHaberFuncional}) filter (where ${anterior}), 0)`,
    })
    .from(asientosLineas)
    .innerJoin(asientosContables, eq(asientosContables.id, asientosLineas.asientoId))
    .innerJoin(planCuentas, eq(planCuentas.id, asientosLineas.cuentaId))
    .where(
      and(
        eq(asientosContables.empresaId, empresaId),
        eq(asientosContables.estado, "contabilizado"),
        delLibro(libro),
        lte(asientosContables.fecha, hasta),
        // Los cierres de años anteriores entran: así un año cerrado suma cero en lo anterior.
        or(noEsCierre, lt(asientosContables.fecha, inicioDeAnio(hasta))),
      ),
    )
    .groupBy(planCuentas.id, planCuentas.codigoCuenta, planCuentas.nombreCuenta, planCuentas.clase)
    .orderBy(planCuentas.codigoCuenta);

  const sinCerrar = rows.reduce((total, r) => sinRuido(total + Number(r.netoAnterior)), 0);
  const filas: { cuentaId: string | null; codigo: string; nombre: string; clase: string; debe: string | number; haber: string | number }[] = rows
    .filter((r) => r.lineas > 0)
    .sort((a, b) => porCodigo(a.codigo, b.codigo));
  if (Math.abs(sinCerrar) >= RUIDO) {
    filas.push({
      cuentaId: null,
      codigo: "",
      nombre: "Resultado de ejercicios anteriores sin cerrar",
      clase: "Patrimonio",
      debe: Math.max(sinCerrar, 0),
      haber: Math.max(-sinCerrar, 0),
    });
  }

  const calculadas: FilaBalance[] = filas.map((r) => {
    const debe = Number(r.debe);
    const haber = Number(r.haber);
    const neto = sinRuido(debe - haber);
    const deudor = neto > 0 ? neto : 0;
    const acreedor = neto < 0 ? -neto : 0;
    const esBalance = CLASES_BALANCE.includes(r.clase);
    const esResultado = CLASES_RESULTADO.includes(r.clase);
    return {
      cuentaId: r.cuentaId,
      codigo: r.codigo,
      nombre: r.nombre,
      clase: r.clase,
      debe,
      haber,
      deudor,
      acreedor,
      activo: esBalance ? deudor : 0,
      pasivo: esBalance ? acreedor : 0,
      perdida: esResultado ? deudor : 0,
      ganancia: esResultado ? acreedor : 0,
    };
  });

  const exactos = columnasVacias();
  const columnas = Object.keys(exactos) as (keyof TotalesBalance)[];
  for (const f of calculadas) {
    for (const k of columnas) exactos[k] = sinRuido(exactos[k] + f[k]);
  }
  // El resultado del ejercicio cuadra ambos bloques: una utilidad se suma a pérdida (resultados) y a pasivo (inventario).
  const resultado = sinRuido(exactos.ganancia - exactos.perdida);
  const sumados = { ...exactos };
  if (resultado >= 0) {
    sumados.perdida = sinRuido(exactos.perdida + resultado);
    sumados.pasivo = sinRuido(exactos.pasivo + resultado);
  } else {
    sumados.ganancia = sinRuido(exactos.ganancia - resultado);
    sumados.activo = sinRuido(exactos.activo - resultado);
  }

  const cuadra = {
    sumas: Math.abs(exactos.debe - exactos.haber) < 0.01,
    saldos: Math.abs(exactos.deudor - exactos.acreedor) < 0.01,
    inventario: Math.abs(sumados.activo - sumados.pasivo) < 0.01,
    resultados: Math.abs(sumados.perdida - sumados.ganancia) < 0.01,
  };
  const { funcional: decimales } = await decimalesDeEmpresa(db, empresaId);
  const redondo = <T extends TotalesBalance>(f: T): T => {
    const salida = { ...f };
    for (const k of columnas) (salida as TotalesBalance)[k] = redondearSaldo(f[k], decimales);
    return salida;
  };
  return {
    filas: calculadas.map(redondo),
    totales: redondo(exactos),
    resultadoEjercicio: redondearSaldo(resultado, decimales),
    conResultado: redondo(sumados),
    cuadra,
  };
}

// ── Estado de resultados ────────────────────────────────────────────────────

export type FilaResultado = {
  cuentaId: string;
  codigo: string;
  nombre: string;
  nivel: number;
  esTitulo: boolean;
  monto: number;
};

/**
 * Estado de resultados del período `desde`..`hasta`: ingresos (haber − debe) y costos y
 * gastos (debe − haber) en árbol, con los títulos acumulando a sus hijas. Solo asientos
 * contabilizados y moneda funcional.
 */
export async function estadoResultados(empresaId: string, desde: string, hasta: string, libro: LibroInforme = "Tributario") {
  const plan = await listarPlanCuentasDeEmpresa(empresaId);
  const rows = await db
    .select({
      cuentaId: asientosLineas.cuentaId,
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
        gte(asientosContables.fecha, desde),
        lte(asientosContables.fecha, hasta),
        delLibro(libro),
        noEsCierre,
        sql`${planCuentas.clase} in ('Ingresos', 'Costos y Gastos')`,
      ),
    )
    .groupBy(asientosLineas.cuentaId);
  const propio = new Map(rows.map((r) => [r.cuentaId, { debe: Number(r.debe), haber: Number(r.haber) }]));

  const hijos = new Map<string | null, typeof plan>();
  for (const c of [...plan].sort((a, b) => porCodigo(a.codigoCuenta, b.codigoCuenta))) {
    hijos.set(c.cuentaPadreId, [...(hijos.get(c.cuentaPadreId) ?? []), c]);
  }

  const { funcional: decimales } = await decimalesDeEmpresa(db, empresaId);
  const construir = (clase: "Ingresos" | "Costos y Gastos") => {
    const signo = clase === "Ingresos" ? -1 : 1; // monto positivo del lado natural de la sección
    const filas: FilaResultado[] = [];
    const visitar = (c: (typeof plan)[number], nivel: number): number => {
      const p = propio.get(c.id);
      let monto = p ? signo * (p.debe - p.haber) : 0;
      const hijas = hijos.get(c.id) ?? [];
      const posicion = filas.length;
      filas.push({ cuentaId: c.id, codigo: c.codigoCuenta, nombre: c.nombreCuenta, nivel, esTitulo: hijas.length > 0, monto: 0 });
      for (const h of hijas) monto += visitar(h, nivel + 1);
      filas[posicion]!.monto = redondearSaldo(monto, decimales);
      return monto;
    };
    let total = 0;
    for (const raiz of (hijos.get(null) ?? []).filter((c) => c.clase === clase)) total += visitar(raiz, 0);
    // Solo lo que tiene movimiento (o cuelga de algo que lo tiene).
    return { filas: filas.filter((f) => f.monto !== 0), total: redondearSaldo(total, decimales), exacto: sinRuido(total) };
  };

  const ingresos = construir("Ingresos");
  const gastos = construir("Costos y Gastos");
  return {
    ingresos: { filas: ingresos.filas, total: ingresos.total },
    gastos: { filas: gastos.filas, total: gastos.total },
    resultado: redondearSaldo(ingresos.exacto - gastos.exacto, decimales),
  };
}
