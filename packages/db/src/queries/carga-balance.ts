/**
 * Balance de apertura desde Excel: los saldos de todas las cuentas a la fecha de apertura. Lo que
 * ya entró con sus documentos (clientes, proveedores, existencias) no se contabiliza de nuevo: se
 * compara. El resto va en un asiento contra la cuenta puente, que así termina en cero.
 */
import {
  aperturaSchema,
  filasCargaSchema,
  RUT_GENERICO_EXTRANJERO,
  formatearRut,
  normalizarRut,
  textoLlano as llano,
  type AperturaCarga,
  type FilaCarga,
} from "@erp/shared";
import { and, eq, inArray, lte, sql } from "drizzle-orm";
import { db, type Tx } from "../client";
import {
  activosFijosClasesCuentas,
  asientosContables,
  asientosLineas,
  centrosCosto,
  cuentasBancarias,
  empresas,
  monedas,
  planCuentas,
  productos,
  productosGrupos,
  reglasDeterminacionCuenta,
  terceros,
} from "../schema";
import { cuentasDeExistencias } from "./ajustes-stock";
import { registrarAuditoriaCreacionAsiento, siguienteCorrelativoAsiento } from "./asientos";
import { validarPeriodo } from "./asientos-manuales";
import type { AuditoriaCtx } from "./auditoria";
import { bloquearOperaciones } from "./bloqueos";
import { delLibro } from "./libro-informe";
import { revisar, sinCeros, unaVez, type AvisoCarga, type ResultadoCarga } from "./carga-inicial";
import { GLOSA_PUENTE, exigirCuentaPuente, exigirFechaUnica, fijarCuentaPuente } from "./carga-saldos";
import { redondearA } from "./moneda-extranjera";
import { exigirOrdenCuadrada } from "./asientos-manuales-reglas";

export type Cuadre = { cuenta: string; nombre: string; balance: number; cargado: number };
export type ResultadoBalance = ResultadoCarga & {
  totales: { moneda: string; monto: number }[];
  /** Cuentas que ya entraron con sus documentos: lo que dice el balance frente a lo cargado. */
  cuadre: Cuadre[];
  /** Saldo (debe − haber) que quedaría en la cuenta puente. */
  puente: number;
  avisos: string[];
};

type Linea = {
  cuentaId: string;
  terceroId: string | null;
  centroCostoId: string | null;
  debe: number;
  haber: number;
  monedaId: string;
  origen: number;
  tipoCambio: number;
};

/** Cuentas cuyo detalle lleva un módulo que no se entera de un saldo puesto por asiento. */
const ROLES_CON_DETALLE: Record<string, string> = {
  anticipo_proveedor: "el módulo de anticipos",
  gr_ir: "la pantalla de recepciones sin facturar",
  costos_importacion: "las carpetas de importación",
  activo_fijo: "el registro de activo fijo",
  depreciacion_acumulada: "el registro de activo fijo",
};

/** Lo que las cargas de documentos e inventario dejaron en cada cuenta (debe − haber). */
async function cargadoPorCuenta(tx: Tx, empresaId: string, cuentaPuente: string) {
  const filas = (await tx.execute(sql`select l.cuenta_id as cuenta, sum(l.monto_debe_funcional - l.monto_haber_funcional) as saldo
    from asientos_lineas l join asientos_contables a on a.id = l.asiento_id
    where a.empresa_id = ${empresaId} and a.origen = 'apertura' and a.estado = 'contabilizado' and l.cuenta_id <> ${cuentaPuente}
      and (
        (a.documento_origen_tabla = 'documentos_venta' and not exists (select 1 from documentos_venta d where d.asiento_id = a.id and d.estado = 'anulado'))
        or (a.documento_origen_tabla = 'documentos_compra' and not exists (select 1 from documentos_compra d where d.asiento_id = a.id and d.estado = 'anulado'))
        or (a.documento_origen_tabla = 'ajustes_stock' and not exists (select 1 from ajustes_stock s where s.asiento_id = a.id and s.estado = 'anulado'))
      )
    group by l.cuenta_id`)).rows as { cuenta: string; saldo: string }[];
  return new Map(filas.map((f) => [f.cuenta, Number(f.saldo)]));
}

async function exigirSinBalance(tx: Tx, empresaId: string) {
  const [anterior] = (await tx.execute(sql`select a.correlativo from asientos_contables a
    where a.empresa_id = ${empresaId} and a.origen = 'apertura' and a.documento_origen_tabla is null and a.estado = 'contabilizado'
      and not exists (select 1 from asientos_contables r where r.documento_origen_tabla = 'asientos_contables' and r.documento_origen_id = a.id)
    limit 1`)).rows as { correlativo: number }[];
  if (anterior) throw new Error(`Ya hay un balance de apertura (asiento N° ${anterior.correlativo}): anúlalo desde Asientos para cargar otro`);
}

async function preparar(tx: Tx, empresaId: string, filas: FilaCarga[], apertura: AperturaCarga) {
  const [empresa] = await tx.select({ funcionalId: empresas.monedaFuncionalId }).from(empresas).where(eq(empresas.id, empresaId));
  const divisas = await tx.select().from(monedas).where(eq(monedas.empresaId, empresaId));
  const funcional = divisas.find((m) => m.id === empresa?.funcionalId);
  if (!funcional) throw new Error("La empresa no tiene una moneda funcional configurada.");
  const redondo = (n: number) => redondearA(n, funcional.decimales);
  const tolerancia = 10 ** -funcional.decimales;

  const plan = await tx.select().from(planCuentas).where(eq(planCuentas.empresaId, empresaId));
  const porCodigo = new Map(plan.map((c) => [c.codigoCuenta, c]));
  const porId = new Map(plan.map((c) => [c.id, c]));
  const todos = await tx.select().from(terceros).where(eq(terceros.empresaId, empresaId));
  const socios = new Map(todos.filter((t) => t.rut !== RUT_GENERICO_EXTRANJERO).map((t) => [sinCeros(t.rut), t]));
  const extranjeros = todos.filter((t) => t.rut === RUT_GENERICO_EXTRANJERO);
  const centros = new Map((await tx.select().from(centrosCosto).where(eq(centrosCosto.empresaId, empresaId))).map((c) => [llano(c.codigo), c]));
  const bancos = new Map(
    (await tx.select().from(cuentasBancarias).where(eq(cuentasBancarias.empresaId, empresaId))).map((b) => [b.cuentaContableId, b]),
  );
  const inventariables = (await tx.select({ id: productos.id }).from(productos).where(and(eq(productos.empresaId, empresaId), eq(productos.esInventario, true)))).map((p) => p.id);
  const existencias = new Set(
    inventariables.length ? [...(await cuentasDeExistencias(tx, empresaId, inventariables)).values()].flatMap((c) => ("id" in c ? [c.id] : [])) : [],
  );
  const cargado = await cargadoPorCuenta(tx, empresaId, apertura.cuentaAperturaId);

  const vistas = new Map<string, number>();
  const nuevas: Linea[] = [];
  /** Saldo del archivo en las cuentas que se comparan en vez de contabilizarse. */
  const comparadas = new Map<string, number>();
  let deudor = 0;
  let acreedor = 0;
  const esComparada = (c: (typeof plan)[number]) => c.tipoCuenta === "Cliente" || c.tipoCuenta === "Proveedor" || existencias.has(c.id) || cargado.has(c.id);

  const revision = revisar(filas, ({ fila }, v) => {
    const codigo = v("codigo");
    if (!codigo) throw new Error("Falta el código de la cuenta");
    const cuenta = porCodigo.get(codigo);
    if (!cuenta) throw new Error(`No existe la cuenta ${codigo} en el plan de cuentas`);
    const debe = Number(v("saldoDeudor") || 0);
    const haber = Number(v("saldoAcreedor") || 0);
    if (debe < 0 || haber < 0) throw new Error("Un saldo no puede ser negativo: ponlo en la otra columna");
    if (debe && haber) throw new Error("Llena el saldo deudor o el acreedor, no los dos");
    if (!debe && !haber) return `La cuenta ${codigo} viene sin saldo`;
    // Los balances exportados suelen traer los totales de los títulos: sus hijas ya los suman.
    if (!cuenta.nivelImputable) return `La cuenta ${codigo} es de título: no lleva saldo propio`;
    if (redondo(debe) !== debe || redondo(haber) !== haber) throw new Error(`Saldo: ${funcional.codigo} admite ${funcional.decimales} decimales`);
    if (debe + haber >= 1e11) throw new Error("El saldo es demasiado grande");
    if (cuenta.id === apertura.cuentaAperturaId) throw new Error("La cuenta puente no va en el balance: su saldo lo calcula la carga");
    if (!cuenta.activa) throw new Error(`La cuenta ${codigo} está inactiva`);

    if (esComparada(cuenta)) {
      unaVez(vistas, `${cuenta.id}|${v("rut")}|${v("centroCosto")}`, fila, `La cuenta ${codigo}`);
      if (!cargado.has(cuenta.id)) {
        throw new Error(
          existencias.has(cuenta.id)
            ? `La cuenta ${codigo} es de Existencias y no se ha cargado inventario: cárgalo primero en Inventario inicial`
            : `La cuenta ${codigo} es de ${cuenta.tipoCuenta === "Cliente" ? "clientes" : "proveedores"} y no tiene documentos cargados: cárgalos primero en Facturas por ${cuenta.tipoCuenta === "Cliente" ? "cobrar" : "pagar"} (los anticipos van en su propia cuenta)`,
        );
      }
      comparadas.set(cuenta.id, redondearA((comparadas.get(cuenta.id) ?? 0) + debe - haber, 4));
      deudor += debe;
      acreedor += haber;
      return `La cuenta ${codigo} ya entró con sus documentos: solo se compara`;
    }

    const esResultado = cuenta.clase === "Ingresos" || cuenta.clase === "Costos y Gastos";
    if (esResultado && apertura.fechaApertura.endsWith("-01-01")) {
      throw new Error(`La cuenta ${codigo} es de resultado: al 1 de enero su saldo ya está en el patrimonio`);
    }

    let terceroId: string | null = null;
    if (cuenta.requiereAnalisisTerceros) {
      const rut = sinCeros(normalizarRut(v("rut")));
      if (!rut) throw new Error(`La cuenta ${codigo} exige RUT: una fila por socio`);
      // Los extranjeros comparten RUT y este archivo no trae otra cosa para distinguirlos.
      if (rut === RUT_GENERICO_EXTRANJERO && extranjeros.length > 1) {
        throw new Error("Hay varios socios extranjeros con ese RUT: registra ese saldo con un asiento manual contra la cuenta puente");
      }
      const socio = rut === RUT_GENERICO_EXTRANJERO ? extranjeros[0] : socios.get(rut);
      if (!socio) throw new Error(`No existe el socio ${formatearRut(normalizarRut(v("rut")))}: cárgalo primero`);
      if (!socio.activo) throw new Error(`El socio ${socio.razonSocial} está inactivo`);
      terceroId = socio.id;
    }
    let centroCostoId: string | null = null;
    if (v("centroCosto")) {
      const centro = centros.get(llano(v("centroCosto")));
      if (!centro || centro.estado !== "Activo") throw new Error(`Centro de costo: «${v("centroCosto")}» no existe o está inactivo`);
      centroCostoId = centro.id;
    } else if (cuenta.requiereCentroCosto) {
      throw new Error(`La cuenta ${codigo} exige centro de costo`);
    }

    // Una cuenta en moneda extranjera (o la de un banco en divisa) necesita también su saldo en ella.
    const fija = cuenta.modoMoneda === "Extranjera fija" ? cuenta.monedaFijaId : (bancos.get(cuenta.id)?.monedaId ?? null);
    const divisa = fija && fija !== funcional.id ? divisas.find((m) => m.id === fija) : undefined;
    if (fija && fija !== funcional.id && !divisa) throw new Error(`La cuenta ${codigo} está en una moneda que la empresa no tiene`);
    const enDivisa = Number(v("saldoMoneda") || 0);
    let linea = { monedaId: funcional.id, origen: debe || haber, tipoCambio: 1 };
    if (divisa) {
      if (!(enDivisa > 0)) throw new Error(`La cuenta ${codigo} es en ${divisa.codigo}: indica el saldo en esa moneda`);
      if (redondearA(enDivisa, divisa.decimales) !== enDivisa) throw new Error(`Saldo en moneda: ${divisa.codigo} admite ${divisa.decimales} decimales`);
      const tipoCambio = redondearA((debe || haber) / enDivisa, 6);
      if (!(tipoCambio > 0) || !(tipoCambio < 1e12)) throw new Error("Saldo en moneda: no calza con el saldo en la moneda de la empresa");
      linea = { monedaId: divisa.id, origen: enDivisa, tipoCambio };
    } else if (v("saldoMoneda")) {
      throw new Error(`La cuenta ${codigo} no es en moneda extranjera: deja vacío el saldo en moneda`);
    }

    unaVez(vistas, `${cuenta.id}|${terceroId ?? ""}|${centroCostoId ?? ""}`, fila, `La cuenta ${codigo}`);
    nuevas.push({ cuentaId: cuenta.id, terceroId, centroCostoId, debe, haber, ...linea });
    deudor += debe;
    acreedor += haber;
  });

  const errores: AvisoCarga[] = [...revision.errores];
  deudor = redondo(deudor);
  acreedor = redondo(acreedor);
  // Lo que no cuadre entre ellas terminaría contra la cuenta puente, que no es de orden.
  if (!errores.length) {
    try {
      exigirOrdenCuadrada(nuevas, (id) => porId.get(id)?.clase);
    } catch (e) {
      errores.push({ fila: 1, mensaje: (e as Error).message });
    }
  }
  // Con filas malas los totales están incompletos: primero se corrigen.
  if (!errores.length && deudor !== acreedor) {
    errores.push({ fila: 1, mensaje: `El balance no cuadra: saldos deudores ${deudor} y acreedores ${acreedor}` });
  }

  const cuadre: Cuadre[] = [...new Set([...comparadas.keys(), ...cargado.keys()])]
    .map((id) => ({ cuenta: porId.get(id)!.codigoCuenta, nombre: porId.get(id)!.nombreCuenta, balance: comparadas.get(id) ?? 0, cargado: cargado.get(id) ?? 0 }))
    .sort((a, b) => a.cuenta.localeCompare(b.cuenta, undefined, { numeric: true }));

  const [actual] = (await tx.execute(sql`select coalesce(sum(l.monto_debe_funcional - l.monto_haber_funcional), 0) as saldo
    from asientos_lineas l join asientos_contables a on a.id = l.asiento_id
    where a.empresa_id = ${empresaId} and a.estado = 'contabilizado' and a.libro <> 'IFRS' and l.cuenta_id = ${apertura.cuentaAperturaId}`)).rows as { saldo: string }[];
  // La contrapartida de todo lo que se contabiliza.
  const contrapartida = redondo(nuevas.reduce((t, l) => t + l.haber - l.debe, 0));
  const puente = redondearA(Number(actual!.saldo) + contrapartida, 4);

  const avisos: string[] = [];
  if (cuadre.some((c) => Math.abs(c.balance - c.cargado) >= tolerancia)) {
    avisos.push("Hay cuentas cuyo saldo no coincide con lo cargado: quedarán con el saldo de sus documentos, no con el del balance. Revísalas aunque la cuenta puente dé cero.");
  }
  const detalle = new Map<string, string>();
  const reglas = await tx.select().from(reglasDeterminacionCuenta).where(eq(reglasDeterminacionCuenta.empresaId, empresaId));
  for (const r of reglas) if (ROLES_CON_DETALLE[r.rol]) detalle.set(r.cuentaId, ROLES_CON_DETALLE[r.rol]!);
  if (plan.length) {
    const deClases = await tx.select().from(activosFijosClasesCuentas).where(inArray(activosFijosClasesCuentas.ctaActivo, plan.map((c) => c.id)));
    for (const c of deClases) for (const id of [c.ctaActivo, c.ctaDepAcumulada]) if (id) detalle.set(id, "el registro de activo fijo");
  }
  const contabilizadas = [...new Set(nuevas.map((l) => l.cuentaId))];
  if (contabilizadas.length) {
    const previos = await tx
      .select({ cuentaId: asientosLineas.cuentaId })
      .from(asientosLineas)
      .innerJoin(asientosContables, eq(asientosContables.id, asientosLineas.asientoId))
      .where(and(eq(asientosContables.empresaId, empresaId), eq(asientosContables.estado, "contabilizado"), delLibro("Tributario"), lte(asientosContables.fecha, apertura.fechaApertura), inArray(asientosLineas.cuentaId, contabilizadas)))
      .groupBy(asientosLineas.cuentaId)
      .having(sql`sum(${asientosLineas.montoDebeFuncional} - ${asientosLineas.montoHaberFuncional}) <> 0`);
    if (previos.length) {
      const codigos = previos.map((p) => porId.get(p.cuentaId)!.codigoCuenta).sort();
      avisos.push(
        `Ya hay saldo en los libros a esa fecha en ${codigos.slice(0, 8).join(", ")}${codigos.length > 8 ? ` y ${codigos.length - 8} más` : ""}: el balance se suma encima. Revisa que no quede duplicado.`,
      );
    }
  }
  // Sin productos creados no se sabe que son Existencias para compararlas: entran como saldo y se avisa.
  const deGrupos = await tx.select({ cuentaId: productosGrupos.cuentaInventarioDefaultId }).from(productosGrupos).where(eq(productosGrupos.empresaId, empresaId));
  const paraExistencias = new Set([...deGrupos.map((g) => g.cuentaId), ...reglas.filter((r) => r.contexto === "compra" && r.rol === "inventario").map((r) => r.cuentaId)]);
  for (const id of contabilizadas) {
    if (paraExistencias.has(id)) detalle.set(id, "el inventario por producto (si lo vas a cargar, hazlo antes que el balance)");
  }
  for (const id of contabilizadas) {
    const modulo = detalle.get(id);
    if (modulo) avisos.push(`La cuenta ${porId.get(id)!.codigoCuenta} entra solo como saldo contable: ${modulo} no tendrá su detalle.`);
    const banco = bancos.get(id);
    if (banco && (!banco.fechaSaldoInicial || banco.fechaSaldoInicial < apertura.fechaApertura)) {
      const fecha = apertura.fechaApertura.split("-").reverse().join("-");
      avisos.push(
        `La cuenta ${porId.get(id)!.codigoCuenta} es un banco: pon ${fecha} como fecha de su saldo inicial en la cuenta bancaria, o la conciliación mostrará este saldo como pendiente. Si ese día ya tiene movimientos del banco, usa el día anterior como fecha de apertura.`,
      );
    }
  }

  return {
    revision: { omitidas: revision.omitidas, errores },
    nuevas,
    cuadre,
    puente,
    contrapartida,
    avisos,
    funcional,
    totales: deudor ? [{ moneda: funcional.codigo, monto: deudor }] : [],
  };
}

async function grabar(tx: Tx, empresaId: string, apertura: AperturaCarga, plan: Awaited<ReturnType<typeof preparar>>, ctx: AuditoriaCtx) {
  const fecha = apertura.fechaApertura;
  const [asiento] = await tx
    .insert(asientosContables)
    .values({
      empresaId,
      usuarioId: ctx.usuarioId,
      correlativo: await siguienteCorrelativoAsiento(tx, empresaId, Number(fecha.slice(0, 4))),
      fecha,
      glosa: "Balance de apertura",
      tipo: "traspaso",
      // Sin documento de origen: se anula desde Asientos, como uno manual.
      origen: "apertura",
      estado: "contabilizado",
    })
    .returning();
  const fila = (l: Linea, glosa: string) => ({
    asientoId: asiento!.id,
    cuentaId: l.cuentaId,
    terceroId: l.terceroId,
    centroCostoId: l.centroCostoId,
    glosa,
    montoDebeOrigen: (l.debe ? l.origen : 0).toString(),
    montoHaberOrigen: (l.haber ? l.origen : 0).toString(),
    monedaOrigenId: l.monedaId,
    tipoCambioAplicado: l.tipoCambio.toString(),
    montoDebeFuncional: l.debe.toString(),
    montoHaberFuncional: l.haber.toString(),
  });
  const lineas = plan.nuevas.map((l) => fila(l, "Balance de apertura"));
  if (plan.contrapartida) {
    const debe = Math.max(plan.contrapartida, 0);
    const haber = Math.max(-plan.contrapartida, 0);
    lineas.push(fila({ cuentaId: apertura.cuentaAperturaId, terceroId: null, centroCostoId: null, debe, haber, monedaId: plan.funcional.id, origen: debe || haber, tipoCambio: 1 }, GLOSA_PUENTE));
  }
  for (let i = 0; i < lineas.length; i += 500) await tx.insert(asientosLineas).values(lineas.slice(i, i + 500));
  await registrarAuditoriaCreacionAsiento(tx, empresaId, asiento!.id, ctx);
}

/** Revisa el balance de apertura y, con `confirmar` y sin errores, graba su asiento. */
export async function cargarBalance(
  empresaId: string,
  filas: FilaCarga[],
  apertura: AperturaCarga,
  confirmar: boolean,
  ctx: AuditoriaCtx,
  puedeCambiarPuente = false,
): Promise<ResultadoBalance> {
  const datos = filasCargaSchema.parse(filas);
  const opciones = aperturaSchema.parse(apertura);
  return db.transaction(async (tx) => {
    // Revisar no frena la operación de la empresa; grabar sí toma su turno como cualquier documento.
    if (confirmar) await bloquearOperaciones(tx, empresaId);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`carga:${empresaId.toLowerCase()}`}, 0))`);
    await validarPeriodo(tx, empresaId, opciones.fechaApertura);
    await exigirCuentaPuente(tx, empresaId, opciones.cuentaAperturaId, puedeCambiarPuente);
    await exigirSinBalance(tx, empresaId);
    await exigirFechaUnica(tx, empresaId, opciones.fechaApertura);
    const plan = await preparar(tx, empresaId, datos, opciones);
    const grabado = confirmar && plan.revision.errores.length === 0 && plan.nuevas.length > 0;
    if (grabado) {
      await grabar(tx, empresaId, opciones, plan, ctx);
      await fijarCuentaPuente(tx, empresaId, opciones.cuentaAperturaId, puedeCambiarPuente);
    }
    return { total: datos.length, ...plan.revision, nuevas: plan.nuevas.length, totales: plan.totales, cuadre: plan.cuadre, puente: plan.puente, avisos: plan.avisos, grabado };
  });
}

export type CuadraturaApertura = { cuenta: string; partes: { origen: string; saldo: number }[]; saldo: number };

/** Saldo de la cuenta puente, separado según de dónde vino, para saber qué falta por cuadrar. */
export async function cuadraturaApertura(empresaId: string, cuentaId: string): Promise<CuadraturaApertura | null> {
  const [cuenta] = await db.select().from(planCuentas).where(and(eq(planCuentas.id, cuentaId), eq(planCuentas.empresaId, empresaId)));
  if (!cuenta) return null;
  const filas = (await db.execute(sql`select
      case
        when coalesce(o.documento_origen_tabla, a.documento_origen_tabla) = 'documentos_venta' and a.origen in ('apertura', 'anulación venta') then 'Facturas por cobrar'
        when coalesce(o.documento_origen_tabla, a.documento_origen_tabla) = 'documentos_compra' and a.origen in ('apertura', 'anulación compra') then 'Facturas por pagar'
        when a.documento_origen_tabla = 'ajustes_stock' then 'Inventario'
        when a.origen = 'apertura' and a.documento_origen_tabla is null then 'Balance de apertura'
        when o.origen = 'apertura' then 'Balance de apertura'
        else 'Otros asientos'
      end as origen,
      sum(l.monto_debe_funcional - l.monto_haber_funcional) as saldo
    from asientos_lineas l
    join asientos_contables a on a.id = l.asiento_id
    left join asientos_contables o on a.documento_origen_tabla = 'asientos_contables' and o.id = a.documento_origen_id
    where a.empresa_id = ${empresaId} and a.estado = 'contabilizado' and a.libro <> 'IFRS' and l.cuenta_id = ${cuentaId}
    group by 1 order by 1`)).rows as { origen: string; saldo: string }[];
  if (!filas.length) return null;
  const partes = filas.map((f) => ({ origen: f.origen, saldo: Number(f.saldo) }));
  return { cuenta: `${cuenta.codigoCuenta} ${cuenta.nombreCuenta}`, partes, saldo: redondearA(partes.reduce((t, p) => t + p.saldo, 0), 4) };
}
