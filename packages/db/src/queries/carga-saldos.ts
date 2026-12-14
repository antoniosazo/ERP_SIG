/**
 * Saldos iniciales por cobrar y por pagar: una fila por factura pendiente. Cada una queda como un
 * documento que se cobra o paga como cualquier otro, con `montoTotal` igual a lo que falta, sin
 * líneas ni IVA, y con un asiento de la cuenta del socio contra la cuenta puente de apertura.
 */
import { randomUUID } from "node:crypto";
import {
  CODIGOS_SII_COMPRA_POR_TIPO,
  RUT_GENERICO_EXTRANJERO,
  aperturaSchema,
  codigoSiiPermitidoParaVenta,
  filasCargaSchema,
  formatearRut,
  normalizarRut,
  textoLlano as llano,
  type AperturaCarga,
  type FilaCarga,
  type SaldoCarga,
} from "@erp/shared";
import { and, eq, sql } from "drizzle-orm";
import { db, type Tx } from "../client";
import {
  asientosContables,
  asientosLineas,
  documentosCompra,
  documentosVenta,
  empresas,
  monedas,
  planCuentas,
  reglasDeterminacionCuenta,
  terceros,
  tiposDocumento,
} from "../schema";
import { siguienteCorrelativoAsiento } from "./asientos";
import { registrarAuditoriaEnLote, type AuditoriaCtx } from "./auditoria";
import { bloquearOperaciones } from "./bloqueos";
import { enTandas, revisar, sinCeros, unaVez, type ResultadoCarga } from "./carga-inicial";
import { redondearA } from "./moneda-extranjera";
import { cuentaDelTercero } from "./pagos";
import { exigirPeriodoAbierto } from "./periodos";
import { REQUISITOS_PUENTE, cuentaSirveDePuente, resolverCuentaGeneral } from "./reglas-determinacion-cuenta";
import { reservarCodigos, sembrarSeriesCompra, sembrarSeriesVenta } from "./series";

export type ResultadoSaldos = ResultadoCarga & { totales: { moneda: string; monto: number }[] };

/** Así se reconoce la línea de la cuenta puente en el asiento del balance de apertura. */
export const GLOSA_PUENTE = "Cuenta puente de apertura";

export async function exigirCuentaPuente(tx: Tx, empresaId: string, cuentaId: string, puedeCambiarPuente: boolean) {
  const [cuenta] = await tx.select().from(planCuentas).where(and(eq(planCuentas.id, cuentaId), eq(planCuentas.empresaId, empresaId)));
  if (!cuenta) throw new Error("La cuenta puente de apertura no existe en esta empresa");
  if (!cuentaSirveDePuente(cuenta)) throw new Error(`La cuenta ${cuenta.codigoCuenta} no sirve de puente: ${REQUISITOS_PUENTE}`);
  // Se miran los saldos ya cargados, no la regla: cambiarla o borrarla no permite partir la cuadratura.
  const [usada] = (await tx.execute(sql`select c.codigo_cuenta as codigo from asientos_lineas l
    join asientos_contables a on a.id = l.asiento_id join plan_cuentas c on c.id = l.cuenta_id
    where a.empresa_id = ${empresaId} and a.origen = 'apertura' and a.estado = 'contabilizado' and l.cuenta_id <> ${cuentaId}
      and (
        -- En los saldos, la cuenta puente es la línea sin socio.
        (a.documento_origen_tabla in ('documentos_venta', 'documentos_compra') and l.tercero_id is null
          and not exists (select 1 from documentos_venta d where d.asiento_id = a.id and d.estado = 'anulado')
          and not exists (select 1 from documentos_compra d where d.asiento_id = a.id and d.estado = 'anulado'))
        -- En el inventario, la contrapartida de sus líneas.
        or exists (select 1 from ajustes_stock s join ajustes_stock_lineas sl on sl.ajuste_id = s.id
          where s.asiento_id = a.id and s.estado <> 'anulado' and sl.cuenta_id = l.cuenta_id)
        -- En el balance de apertura, la línea marcada como cuenta puente.
        or (a.documento_origen_tabla is null and l.glosa = ${GLOSA_PUENTE}
          and not exists (select 1 from asientos_contables r where r.documento_origen_tabla = 'asientos_contables' and r.documento_origen_id = a.id))
      )
    limit 1`)).rows as { codigo: string }[];
  if (usada) throw new Error(`Ya hay saldos o inventario cargados contra la cuenta ${usada.codigo}: usa la misma cuenta puente`);
  const actual = await resolverCuentaGeneral(tx, empresaId, "general", "apertura");
  if (actual && actual !== cuentaId && !puedeCambiarPuente) {
    throw new Error("La cuenta puente ya está definida en Determinación de cuentas: usa esa o pide que la cambien");
  }
}

/** La apertura tiene una sola fecha: con dos, la cuenta puente y las comparaciones no calzan al corte. */
export async function exigirFechaUnica(tx: Tx, empresaId: string, fecha: string) {
  const [otra] = (await tx.execute(sql`select to_char(a.fecha, 'DD-MM-YYYY') as fecha from asientos_contables a
    where a.empresa_id = ${empresaId} and a.origen = 'apertura' and a.estado = 'contabilizado' and a.fecha <> ${fecha}
      and (
        (a.documento_origen_tabla = 'documentos_venta' and not exists (select 1 from documentos_venta d where d.asiento_id = a.id and d.estado = 'anulado'))
        or (a.documento_origen_tabla = 'documentos_compra' and not exists (select 1 from documentos_compra d where d.asiento_id = a.id and d.estado = 'anulado'))
        or (a.documento_origen_tabla = 'ajustes_stock' and not exists (select 1 from ajustes_stock s where s.asiento_id = a.id and s.estado = 'anulado'))
        or (a.documento_origen_tabla is null
          and not exists (select 1 from asientos_contables r where r.documento_origen_tabla = 'asientos_contables' and r.documento_origen_id = a.id))
      )
    limit 1`)).rows as { fecha: string }[];
  if (otra) throw new Error(`La apertura ya tiene cargas con fecha ${otra.fecha}: usa esa fecha, o anúlalas para cambiarla`);
}

/** Guarda la cuenta puente sin pisar la que otra persona haya fijado mientras se cargaba. */
export async function fijarCuentaPuente(tx: Tx, empresaId: string, cuentaId: string, puedeCambiarPuente: boolean) {
  const nueva = tx.insert(reglasDeterminacionCuenta).values({ empresaId, contexto: "general", rol: "apertura", cuentaId });
  const destino = [reglasDeterminacionCuenta.empresaId, reglasDeterminacionCuenta.contexto, reglasDeterminacionCuenta.rol];
  if (puedeCambiarPuente) {
    await nueva.onConflictDoUpdate({ target: destino, set: { cuentaId, updatedAt: new Date() } });
    return;
  }
  await nueva.onConflictDoNothing({ target: destino });
  if ((await resolverCuentaGeneral(tx, empresaId, "general", "apertura")) !== cuentaId) {
    throw new Error("La cuenta puente cambió mientras cargabas: vuelve a revisar el archivo");
  }
}

const sumarDiasISO = (iso: string, dias: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
};

/** Un folio nacional es un número: «00123» y «123» son el mismo. Los extranjeros se respetan. */
const folioDe = (codigoSii: string, folio: string) => (!codigoSii.startsWith("EXT") && /^\d+$/.test(folio) ? folio.replace(/^0+(?=\d)/, "") : folio);

type Saldo = {
  tercero: typeof terceros.$inferSelect;
  cuentaId: string;
  tipoDocumentoId: string;
  codigoSii: string;
  clase: "Factura" | "Nota de Débito";
  folio: string;
  fechaEmision: string;
  fechaVencimiento: string;
  monto: number;
  monedaId: string;
  tipoCambio: number;
  glosa: string | null;
};

async function preparar(tx: Tx, empresaId: string, tipo: SaldoCarga, filas: FilaCarga[], apertura: AperturaCarga) {
  const cobrar = tipo === "porCobrar";
  const [empresa] = await tx.select({ funcionalId: empresas.monedaFuncionalId }).from(empresas).where(eq(empresas.id, empresaId));
  if (!empresa?.funcionalId) throw new Error("La empresa no tiene una moneda funcional configurada.");
  const divisas = await tx.select().from(monedas).where(eq(monedas.empresaId, empresaId));
  const funcional = divisas.find((m) => m.id === empresa.funcionalId);
  if (!funcional) throw new Error("La empresa no tiene una moneda funcional configurada.");
  const socios = await tx.select().from(terceros).where(eq(terceros.empresaId, empresaId));
  const porRut = new Map(socios.filter((t) => t.rut !== RUT_GENERICO_EXTRANJERO).map((t) => [sinCeros(t.rut), t]));
  const extranjeros = socios.filter((t) => t.rut === RUT_GENERICO_EXTRANJERO);
  const tipos = await tx.select().from(tiposDocumento);
  const plan = new Map((await tx.select().from(planCuentas).where(eq(planCuentas.empresaId, empresaId))).map((c) => [c.id, c]));

  const buscarSocio = (rutEscrito: string, nombre: string) => {
    const rut = sinCeros(normalizarRut(rutEscrito));
    if (!rut) throw new Error("Falta el RUT");
    if (rut !== RUT_GENERICO_EXTRANJERO) return porRut.get(rut);
    if (!nombre) throw new Error("Nombre: un extranjero se reconoce por su razón social o identificación");
    const hallados = extranjeros.filter((t) => llano(t.razonSocial) === llano(nombre) || llano(t.identificacionExtranjera ?? "") === llano(nombre));
    if (hallados.length > 1) throw new Error(`Hay más de un socio extranjero «${nombre}»: usa su identificación`);
    return hallados[0];
  };

  // La cuenta de cada socio se resuelve igual que al cobrar o pagar, una vez por socio.
  const cuentas = new Map<string, { id: string } | { error: string }>();
  for (const f of filas) {
    let socio: (typeof socios)[number] | undefined;
    try {
      socio = buscarSocio(f.valores.rut ?? "", f.valores.nombre ?? "");
    } catch {
      continue; // La revisión de la fila vuelve a encontrar el problema y lo informa.
    }
    if (!socio || cuentas.has(socio.id)) continue;
    try {
      cuentas.set(socio.id, { id: await cuentaDelTercero(tx, empresaId, socio, cobrar) });
    } catch (error) {
      cuentas.set(socio.id, { error: (error as Error).message });
    }
  }

  const llave = (terceroId: string, tipoId: string, folio: string) => (cobrar ? `${tipoId}|${folio}` : `${terceroId}|${tipoId}|${folio}`);
  const tabla = cobrar ? documentosVenta : documentosCompra;
  const actuales = await tx
    .select({ terceroId: tabla.terceroId, tipoId: tabla.tipoDocumentoId, folio: tabla.folio })
    .from(tabla)
    .where(eq(tabla.empresaId, empresaId));
  const existentes = new Set(
    actuales.filter((d) => d.tipoId && d.folio).map((d) => llave(d.terceroId, d.tipoId!, folioDe(tipos.find((t) => t.id === d.tipoId)?.codigoSii ?? "", d.folio!))),
  );
  const vistas = new Map<string, number>();
  const nuevas: Saldo[] = [];

  const revision = revisar(filas, ({ fila }, v) => {
    const tercero = buscarSocio(v("rut"), v("nombre"));
    if (!tercero) throw new Error(`No existe el socio ${v("nombre") || formatearRut(normalizarRut(v("rut")))}: cárgalo primero en Clientes y proveedores`);
    const codigoSii = v("tipoDocumento").toUpperCase();
    const clase = codigoSii === "56" || codigoSii === "EXT-ND" ? ("Nota de Débito" as const) : ("Factura" as const);
    const permitido = cobrar
      ? codigoSiiPermitidoParaVenta(clase, codigoSii)
      : (CODIGOS_SII_COMPRA_POR_TIPO[clase === "Factura" ? "factura" : "nota_debito"] ?? []).includes(codigoSii);
    const tipoDoc = tipos.find((t) => t.codigoSii === codigoSii);
    if (!permitido || !tipoDoc) throw new Error(`Tipo de documento: «${v("tipoDocumento")}» no se puede cargar aquí (las notas de crédito y los saldos a favor no van en esta carga)`);
    if (!tercero.activo || tercero.bloqueado) throw new Error(`El socio ${tercero.razonSocial} está inactivo o bloqueado: no se le podría ${cobrar ? "cobrar" : "pagar"}`);
    const folio = folioDe(codigoSii, v("folio"));
    if (!folio) throw new Error("Falta el folio");
    if (folio.length > 40) throw new Error("Folio: demasiado largo");
    const fechaEmision = v("fechaEmision");
    if (!fechaEmision) throw new Error("Falta la fecha de emisión");
    if (fechaEmision > apertura.fechaApertura) throw new Error("Fecha de emisión: es posterior a la apertura; regístrala como una factura normal");
    const fechaVencimiento = v("fechaVencimiento") || sumarDiasISO(fechaEmision, tercero.condicionPagoDias ?? 0);
    if (fechaVencimiento < fechaEmision) throw new Error("Fecha de vencimiento: es anterior a la emisión");

    const codigoMoneda = v("moneda").toUpperCase();
    const moneda = codigoMoneda ? divisas.find((m) => m.codigo.toUpperCase() === codigoMoneda) : funcional;
    if (!moneda) throw new Error(`Moneda: la empresa no tiene «${v("moneda")}»`);
    const extranjera = moneda.id !== funcional.id;
    const tipoCambio = Number(v("tipoCambio") || (extranjera ? 0 : 1));
    if (extranjera && !(tipoCambio > 0)) throw new Error("Tipo de cambio: indícalo para un documento en moneda extranjera");
    if (!extranjera && tipoCambio !== 1) throw new Error("Tipo de cambio: déjalo vacío en la moneda de la empresa");
    // La base guarda la tasa con seis decimales: con más, el asiento no calzaría con el documento.
    if (redondearA(tipoCambio, 6) !== tipoCambio) throw new Error("Tipo de cambio: admite hasta 6 decimales");

    const monto = Number(v("saldo") || 0);
    if (!(monto > 0)) throw new Error("Saldo pendiente: debe ser mayor que cero (los saldos a favor no van en esta carga)");
    // Tesorería liquida con dos decimales como máximo: más dejaría restos que no se pueden cobrar.
    const decimales = Math.min(moneda.decimales, 2);
    if (redondearA(monto, decimales) !== monto) throw new Error(`Saldo pendiente: ${moneda.codigo} admite ${decimales} decimales`);
    const enLibros = redondearA(monto * tipoCambio, cobrar ? 4 : funcional.decimales);
    if (!(enLibros > 0) || !(enLibros < 1e14)) throw new Error("Saldo pendiente: convertido a la moneda de la empresa queda en cero o es demasiado grande");

    const cuenta = cuentas.get(tercero.id)!;
    if ("error" in cuenta) throw new Error(cuenta.error);
    const detalle = plan.get(cuenta.id)!;
    if (extranjera && (detalle.modoMoneda === "Funcional" || detalle.modoMoneda === "Local")) {
      throw new Error(`La cuenta ${detalle.codigoCuenta} del socio solo admite la moneda de la empresa: cámbiale el modo de moneda a "Cualquiera"`);
    }
    if (detalle.modoMoneda === "Extranjera fija" && detalle.monedaFijaId !== moneda.id) throw new Error(`La cuenta ${detalle.codigoCuenta} está fijada a otra moneda`);

    const clave = llave(tercero.id, tipoDoc.id, folio);
    unaVez(vistas, clave, fila, `El documento ${codigoSii} folio ${folio}`);
    if (existentes.has(clave)) return `El documento ${codigoSii} folio ${folio} ya está registrado`;
    nuevas.push({ tercero, cuentaId: cuenta.id, tipoDocumentoId: tipoDoc.id, codigoSii, clase, folio, fechaEmision, fechaVencimiento, monto, monedaId: moneda.id, tipoCambio, glosa: v("glosa").slice(0, 300) || null });
  });

  const totales = new Map<string, number>();
  for (const n of nuevas) {
    const codigo = divisas.find((m) => m.id === n.monedaId)!.codigo;
    totales.set(codigo, redondearA((totales.get(codigo) ?? 0) + n.monto, 4));
  }
  return { revision, nuevas, funcional, totales: [...totales].map(([moneda, monto]) => ({ moneda, monto })) };
}

async function grabar(
  tx: Tx,
  empresaId: string,
  tipo: SaldoCarga,
  apertura: AperturaCarga,
  { nuevas, funcional }: Awaited<ReturnType<typeof preparar>>,
  ctx: AuditoriaCtx,
) {
  const cobrar = tipo === "porCobrar";
  const tabla = cobrar ? "documentos_venta" : "documentos_compra";
  const fecha = apertura.fechaApertura;
  let correlativo = await siguienteCorrelativoAsiento(tx, empresaId, Number(fecha.slice(0, 4)));

  // Número interno de cada documento, de la misma serie que los registrados a mano.
  const numeros = new Map<string, string[]>();
  if (cobrar) {
    await sembrarSeriesVenta(tx, empresaId);
    numeros.set("", await reservarCodigos(tx, empresaId, "venta", "documento", nuevas.length));
  } else {
    await sembrarSeriesCompra(tx, empresaId);
    for (const [clase, docTipo] of [["Factura", "factura"], ["Nota de Débito", "nota_debito"]] as const) {
      numeros.set(clase, await reservarCodigos(tx, empresaId, "compra", docTipo, nuevas.filter((n) => n.clase === clase).length));
    }
  }

  const asientos: (typeof asientosContables.$inferInsert)[] = [];
  const lineas: (typeof asientosLineas.$inferInsert)[] = [];
  const documentos = nuevas.map((n) => {
    const id = randomUUID();
    const asientoId = randomUUID();
    const numeroInterno = numeros.get(cobrar ? "" : n.clase)!.shift()!;
    const glosa = `Saldo inicial · ${n.clase} N° ${n.folio} · ${n.tercero.razonSocial}`;
    // Las ventas están en libros con cuatro decimales; las compras, con los de la moneda funcional.
    const enFuncional = redondearA(n.monto * n.tipoCambio, cobrar ? 4 : funcional.decimales).toString();
    asientos.push({ id: asientoId, empresaId, usuarioId: ctx.usuarioId, correlativo: correlativo++, fecha, glosa, tipo: "automatico", origen: "apertura", estado: "contabilizado", documentoOrigenId: id, documentoOrigenTabla: tabla });
    const linea = (cuentaId: string, alDebe: boolean, terceroId: string | null, monedaId: string, tipoCambio: number, origen: string) => ({
      asientoId,
      cuentaId,
      terceroId,
      glosa,
      montoDebeOrigen: alDebe ? origen : "0",
      montoHaberOrigen: alDebe ? "0" : origen,
      monedaOrigenId: monedaId,
      tipoCambioAplicado: tipoCambio.toString(),
      montoDebeFuncional: alDebe ? enFuncional : "0",
      montoHaberFuncional: alDebe ? "0" : enFuncional,
      documentoReferenciaId: id,
    });
    lineas.push(
      linea(n.cuentaId, cobrar, n.tercero.id, n.monedaId, n.tipoCambio, n.monto.toString()),
      linea(apertura.cuentaAperturaId, !cobrar, null, funcional.id, 1, enFuncional),
    );
    return {
      id,
      empresaId,
      numeroInterno,
      clase: n.clase,
      tipoDocumentoId: n.tipoDocumentoId,
      terceroId: n.tercero.id,
      folio: n.folio,
      fechaEmision: n.fechaEmision,
      fechaVencimiento: n.fechaVencimiento,
      fechaContabilizacion: fecha,
      monedaId: n.monedaId,
      tipoCambio: n.tipoCambio.toString(),
      montoExento: n.monto.toString(),
      montoTotal: n.monto.toString(),
      glosa: n.glosa ?? "Saldo inicial",
      estado: "contabilizado" as const,
      asientoId,
      esApertura: true,
      usuarioCreacionId: ctx.usuarioId,
    };
  });

  await enTandas(asientos, (t) => tx.insert(asientosContables).values(t));
  await enTandas(lineas, (t) => tx.insert(asientosLineas).values(t));
  if (cobrar) {
    await enTandas(documentos, (t) => tx.insert(documentosVenta).values(t.map((d) => ({ ...d, modalidad: "Servicio" as const, usuarioContabilizacionId: ctx.usuarioId }))));
  } else {
    await enTandas(documentos, (t) =>
      tx.insert(documentosCompra).values(
        t.map(({ clase, ...d }) => ({ ...d, docTipo: clase === "Factura" ? ("factura" as const) : ("nota_debito" as const), modalidad: "Servicio" as const, usuarioContabilizacionId: ctx.usuarioId })),
      ),
    );
  }
  await registrarAuditoriaEnLote(tx, [
    ...documentos.map((d) => ({ empresaId, ctx, tabla, registroId: d.id, etiqueta: `${d.numeroInterno} · ${d.clase} folio ${d.folio}`, accion: "crear" as const, despues: d })),
    ...asientos.map((a) => ({ empresaId, ctx, tabla: "asientos_contables", registroId: a.id!, etiqueta: `Asiento N° ${a.correlativo}`, accion: "crear" as const, despues: a })),
  ]);
}

/** Revisa las facturas pendientes y, con `confirmar` y sin errores, las graba todas juntas. */
export async function cargarSaldos(
  empresaId: string,
  tipo: SaldoCarga,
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
    await exigirPeriodoAbierto(tx, empresaId, opciones.fechaApertura);
    await exigirFechaUnica(tx, empresaId, opciones.fechaApertura);
    await exigirCuentaPuente(tx, empresaId, opciones.cuentaAperturaId, puedeCambiarPuente);
    const plan = await preparar(tx, empresaId, tipo, datos, opciones);
    const grabado = confirmar && plan.revision.errores.length === 0 && plan.nuevas.length > 0;
    if (grabado) {
      await grabar(tx, empresaId, tipo, opciones, plan, ctx);
      await fijarCuentaPuente(tx, empresaId, opciones.cuentaAperturaId, puedeCambiarPuente);
    }
    return { total: datos.length, ...plan.revision, nuevas: plan.nuevas.length, totales: plan.totales, grabado };
  });
}
