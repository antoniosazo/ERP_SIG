import type { AplicacionPagoInput, RegistrarPagoInput } from "@erp/shared";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "../client";
import type { Tx } from "../client";
import {
  asientosContables,
  asientosLineas,
  bancos,
  cartolasMovimientos,
  centrosCosto,
  cheques,
  cuentasBancarias,
  documentosCompra,
  documentosVenta,
  empresas,
  metodosPago,
  monedas,
  pagos,
  pagosCuentas,
  pagosDocumentos,
  pagosMedios,
  planCuentas,
  terceros,
  tercerosGrupos,
} from "../schema";
import { bloquearOperaciones } from "./bloqueos";
import { conciliarTx, exigirSinConciliar } from "./conciliacion";
import { registrarAuditoria, type AuditoriaCtx } from "./auditoria";
import { registrarAuditoriaCreacionAsiento, siguienteCorrelativoAsiento } from "./asientos";
import { cargarMaestros } from "./asientos-manuales";
import { CLASE_DE_ORDEN, resolverLineasAsiento } from "./asientos-manuales-reglas";
import { obtenerAsientoCompraContabilizado } from "./documentos-compra";
import { periodoDe } from "./periodos";
import {
  RUIDO,
  contextoMoneda,
  convertir,
  cumpleDecimales,
  decimalesDe,
  decimalesDeEmpresa,
  exigirDecimales,
  holguraDe,
  redondearA,
  sinRuido,
  valorLibroCompra,
  valorLibroVenta,
} from "./moneda-extranjera";
import { cuentasDeControl } from "./cuentas-control";
import { agravaDescubierto, descubiertoDeAnticipos, saldosAnticipos } from "./anticipos-compra";
import { saldosDocumentos } from "./pagos-saldos";
import { resolverCuentaGeneral } from "./reglas-determinacion-cuenta";
import { sembrarSeriesPago, siguienteCodigo } from "./series";


/**
 * Mismas reglas que los documentos: compras se bloquea con "Bloqueado excepto ventas"; ventas no.
 * Un cobro o pago directo a cuentas no es de ventas: se bloquea como los de compras.
 */
function periodoBloqueado(tipo: "Recibido" | "Efectuado", estado: string): boolean {
  return tipo === "Efectuado"
    ? estado === "Bloqueado" || estado === "Bloqueado excepto ventas"
    : estado === "Bloqueado";
}

async function validarPeriodo(tx: Tx, empresaId: string, tipo: "Recibido" | "Efectuado", fecha: string) {
  const per = await periodoDe(empresaId, fecha, tx);
  if (!per) {
    throw new Error("No hay un período contable para la fecha de contabilización. Genera el ejercicio.");
  }
  if (periodoBloqueado(tipo, per.estado)) {
    throw new Error(`El período ${per.anio}-${String(per.mes).padStart(2, "0")} está bloqueado para este pago.`);
  }
}

const TIPO_DOC_PAGABLE_VENTA = new Set(["Factura", "Nota de Débito"]);
const TIPO_DOC_PAGABLE_COMPRA = new Set(["factura", "nota_debito", "anticipo", "din"]);

const NOMBRE_DOC_COMPRA: Record<string, string> = { factura: "Factura", nota_debito: "Nota de Débito", anticipo: "Anticipo", din: "DIN" };

// ── Documentos abiertos de un tercero ───────────────────────────────────────

export type DocumentoAbierto = {
  id: string;
  numeroInterno: string | null;
  folio: string | null;
  tipo: string;
  fechaEmision: string;
  fechaVencimiento: string | null;
  total: number;
  saldo: number;
  /** Código de la moneda si el documento no está en la moneda funcional. */
  monedaExtranjera: string | null;
  /** Tasa a la que se contabilizó el documento. */
  tipoCambio: number;
  /** Decimales de la moneda del documento. */
  decimales: number;
};

/** Por moneda de la empresa: su código si no es la funcional, y sus decimales. */
async function datosDeMonedas(empresaId: string) {
  const filas = await db
    .select({ id: monedas.id, codigo: monedas.codigo, decimales: monedas.decimales, funcionalId: empresas.monedaFuncionalId })
    .from(monedas)
    .innerJoin(empresas, eq(empresas.id, monedas.empresaId))
    .where(eq(monedas.empresaId, empresaId));
  return new Map(filas.map((m) => [m.id, { extranjera: m.id === m.funcionalId ? null : m.codigo, decimales: Math.min(m.decimales, 4) }]));
}

/** Facturas y notas de débito contabilizadas con saldo pendiente (ventas para cobros, compras para pagos). */
export async function listarDocumentosAbiertos(
  empresaId: string,
  tipo: "Recibido" | "Efectuado",
  terceroId: string,
): Promise<DocumentoAbierto[]> {
  if (tipo === "Recibido") {
    const docs = await db
      .select()
      .from(documentosVenta)
      .where(
        and(
          eq(documentosVenta.empresaId, empresaId),
          eq(documentosVenta.terceroId, terceroId),
          eq(documentosVenta.estado, "contabilizado"),
        ),
      )
      .orderBy(asc(documentosVenta.fechaVencimiento), asc(documentosVenta.fechaEmision));
    const pagables = docs.filter((d) => TIPO_DOC_PAGABLE_VENTA.has(d.clase));
    const saldos = await saldosDocumentos(db, empresaId, "venta", pagables.map((d) => d.id));
    const divisas = await datosDeMonedas(empresaId);
    return pagables
      .map((d) => ({
        id: d.id,
        numeroInterno: d.numeroInterno,
        folio: d.folio,
        tipo: d.clase,
        fechaEmision: d.fechaEmision,
        fechaVencimiento: d.fechaVencimiento,
        total: Number(d.montoTotal),
        saldo: saldos.get(d.id)?.saldo ?? 0,
        monedaExtranjera: divisas.get(d.monedaId)?.extranjera ?? null,
      decimales: divisas.get(d.monedaId)?.decimales ?? 0,
        tipoCambio: Number(d.tipoCambio),
      }))
      .filter((d) => d.saldo > RUIDO);
  }
  const docs = await db
    .select()
    .from(documentosCompra)
    .where(
      and(
        eq(documentosCompra.empresaId, empresaId),
        eq(documentosCompra.terceroId, terceroId),
        eq(documentosCompra.estado, "contabilizado"),
      ),
    )
    .orderBy(asc(documentosCompra.fechaVencimiento), asc(documentosCompra.fechaEmision));
  const pagables = docs.filter((d) => TIPO_DOC_PAGABLE_COMPRA.has(d.docTipo));
  const saldos = await saldosDocumentos(db, empresaId, "compra", pagables.map((d) => d.id));
  const divisas = await datosDeMonedas(empresaId);
  return pagables
    .map((d) => ({
      id: d.id,
      numeroInterno: d.numeroInterno,
      folio: d.folio,
      tipo: NOMBRE_DOC_COMPRA[d.docTipo] ?? d.docTipo,
      fechaEmision: d.fechaEmision,
      fechaVencimiento: d.fechaVencimiento,
      total: Number(d.montoTotal),
      saldo: saldos.get(d.id)?.saldo ?? 0,
      monedaExtranjera: divisas.get(d.monedaId)?.extranjera ?? null,
      decimales: divisas.get(d.monedaId)?.decimales ?? 0,
      tipoCambio: Number(d.tipoCambio),
    }))
    .filter((d) => d.saldo > RUIDO);
}

// ── Registrar (contabiliza al guardar) ──────────────────────────────────────

/** Cuenta de cliente/proveedor: tercero → grupo → regla general. */
export async function cuentaDelTercero(tx: Tx, empresaId: string, tercero: typeof terceros.$inferSelect, esRecibido: boolean) {
  const grupo = tercero.grupoId
    ? (await tx.select().from(tercerosGrupos).where(eq(tercerosGrupos.id, tercero.grupoId)))[0]
    : undefined;
  const cuentaId =
    tercero.cuentaContableAsociadaId ??
    grupo?.cuentaContableAsociadaId ??
    (await resolverCuentaGeneral(tx, empresaId, esRecibido ? "venta" : "compra", esRecibido ? "cuenta_por_cobrar" : "cuenta_por_pagar"));
  if (!cuentaId) {
    throw new Error(
      `El ${esRecibido ? "cliente" : "proveedor"} no tiene cuenta contable, su grupo tampoco, y no hay regla general de cuenta por ${esRecibido ? "cobrar" : "pagar"}.`,
    );
  }
  const [cuenta] = await tx
    .select({ tipo: planCuentas.tipoCuenta, codigo: planCuentas.codigoCuenta })
    .from(planCuentas)
    .where(and(eq(planCuentas.id, cuentaId), eq(planCuentas.empresaId, empresaId)));
  if (!cuenta) throw new Error("La cuenta contable del tercero no pertenece a esta empresa");
  const tipoEsperado = esRecibido ? "Cliente" : "Proveedor";
  if (cuenta.tipo !== tipoEsperado) {
    throw new Error(`La cuenta ${cuenta.codigo} del tercero debe ser de tipo ${tipoEsperado}`);
  }
  return cuentaId;
}

/** Líneas de un pago directo a cuentas, con las mismas reglas de un asiento manual. */
async function lineasDirectas(tx: Tx, empresaId: string, cuentas: NonNullable<RegistrarPagoInput["cuentas"]>) {
  const lineas = cuentas.map((c) => ({
    cuentaId: c.cuentaId,
    terceroId: c.terceroId ?? null,
    centroCostoId: c.centroCostoId ?? null,
    glosa: c.glosa ?? null,
    debe: c.monto,
    haber: 0,
  }));
  const maestros = await cargarMaestros(tx, empresaId, { lineas });
  lineas.forEach((l, i) => {
    const cuenta = maestros.cuentas.get(l.cuentaId);
    if (!cuenta) return;
    const etiqueta = `Línea ${i + 1}: la cuenta ${cuenta.codigoCuenta} ${cuenta.nombreCuenta}`;
    if (cuenta.tipoCuenta === "Cliente" || cuenta.tipoCuenta === "Proveedor") {
      throw new Error(`${etiqueta} es de cliente o proveedor: registra el pago eligiendo a quién se le paga o cobra.`);
    }
    if (cuenta.clase === CLASE_DE_ORDEN) {
      throw new Error(`${etiqueta} es de orden: un pago mueve dinero y su contrapartida no puede ser una cuenta de orden.`);
    }
    if (cuenta.modoMoneda === "Extranjera fija") {
      throw new Error(`${etiqueta} es en moneda extranjera; los pagos directos a cuentas solo admiten moneda funcional.`);
    }
  });
  return resolverLineasAsiento(lineas, maestros, "");
}

/**
 * Los documentos deben ser del tercero, estar contabilizados, admitir pagos y tener saldo para lo
 * que se aplica. Quedan bloqueados. Devuelve su moneda, que es una sola.
 */
async function exigirDocumentosPagables(
  tx: Tx,
  empresaId: string,
  datos: { tabla: "venta" | "compra"; terceroId: string; aplicaciones: { documentoId: string; monto: number }[]; disponible?: number },
): Promise<string> {
  const esRecibido = datos.tabla === "venta";
  const docIds = datos.aplicaciones.map((a) => a.documentoId);
  const docs = esRecibido
    ? await tx
        .select({
          id: documentosVenta.id,
          terceroId: documentosVenta.terceroId,
          estado: documentosVenta.estado,
          monedaId: documentosVenta.monedaId,
          tipo: documentosVenta.clase,
          numero: documentosVenta.numeroInterno,
        })
        .from(documentosVenta)
        .where(and(eq(documentosVenta.empresaId, empresaId), inArray(documentosVenta.id, docIds)))
        .for("update")
    : await tx
        .select({
          id: documentosCompra.id,
          terceroId: documentosCompra.terceroId,
          estado: documentosCompra.estado,
          monedaId: documentosCompra.monedaId,
          tipo: documentosCompra.docTipo,
          numero: documentosCompra.numeroInterno,
        })
        .from(documentosCompra)
        .where(and(eq(documentosCompra.empresaId, empresaId), inArray(documentosCompra.id, docIds)))
        .for("update");
  const docPorId = new Map(docs.map((d) => [d.id, d]));
  const saldos = await saldosDocumentos(tx, empresaId, datos.tabla, docIds);
  let monedaId: string | null = null;
  for (const a of datos.aplicaciones) {
    const d = docPorId.get(a.documentoId);
    if (!d) throw new Error("Un documento a pagar no existe en esta empresa");
    const etiqueta = d.numero ?? d.id;
    if (d.terceroId !== datos.terceroId) throw new Error(`El documento ${etiqueta} es de otro tercero`);
    if (d.estado !== "contabilizado") throw new Error(`El documento ${etiqueta} no está contabilizado`);
    const pagable = esRecibido ? TIPO_DOC_PAGABLE_VENTA.has(d.tipo) : TIPO_DOC_PAGABLE_COMPRA.has(d.tipo);
    if (!pagable) throw new Error(`El documento ${etiqueta} no admite pagos (solo facturas y notas de débito)`);
    if (monedaId && d.monedaId !== monedaId) {
      throw new Error("Un pago solo puede aplicarse a documentos de una misma moneda.");
    }
    monedaId = d.monedaId;
    const saldo = saldos.get(a.documentoId)?.saldo ?? 0;
    if (a.monto > saldo + RUIDO) {
      throw new Error(`El monto aplicado al documento ${etiqueta} (${a.monto}) supera su saldo (${saldo})`);
    }
    // Saldar justo lo que queda siempre se puede, aunque traiga fracciones antiguas.
    // Lo mismo aplicar justo lo que el pago dejó a cuenta.
    const esElResto = datos.disponible !== undefined && Math.abs(a.monto - datos.disponible) <= RUIDO;
    if (Math.abs(a.monto - saldo) > RUIDO && !esElResto) exigirDecimales(a.monto, await decimalesDe(tx, d.monedaId), `Monto aplicado al documento ${etiqueta}`);
  }
  return monedaId!;
}

export async function registrarPago(empresaId: string, input: RegistrarPagoInput, ctx: AuditoriaCtx) {
  const esRecibido = input.tipo === "Recibido";
  let cuentas = input.cuentas ?? [];
  const directo = cuentas.length > 0;
  if (directo && (input.terceroId || input.aplicaciones.length)) {
    throw new Error("Un pago directo a cuentas no lleva cliente, proveedor ni documentos.");
  }
  if (!directo && !input.terceroId) throw new Error("Indica el cliente o proveedor, o las cuentas del pago.");
  if (directo && [...input.medios, ...cuentas].some((x) => !(x.monto > 0))) throw new Error("Cada monto debe ser mayor a 0.");
  const tablaDoc = esRecibido ? "venta" : "compra";

  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    await validarPeriodo(tx, empresaId, directo ? "Efectuado" : input.tipo, input.fechaContabilizacion);
    const decimalesEmpresa = await decimalesDeEmpresa(tx, empresaId);
    // Un movimiento de la cartola se registra por lo que el banco informa, traiga o no fracciones.
    const [deCartola] = input.movimientoCartolaId
      ? await tx
          .select({ monto: cartolasMovimientos.monto })
          .from(cartolasMovimientos)
          .innerJoin(cuentasBancarias, eq(cuentasBancarias.id, cartolasMovimientos.cuentaBancariaId))
          .where(and(eq(cartolasMovimientos.id, input.movimientoCartolaId), eq(cuentasBancarias.empresaId, empresaId)))
      : [];
    const calzaCartola = !!deCartola && Math.abs(input.medios.reduce((a, x) => a + x.monto, 0) - Math.abs(Number(deCartola.monto))) <= RUIDO;
    if (directo && !calzaCartola) {
      for (const x of [...input.medios, ...cuentas]) exigirDecimales(x.monto, decimalesEmpresa.funcional, "Monto");
    }
    const [empresa] = await tx
      .select({ monedaFuncionalId: empresas.monedaFuncionalId })
      .from(empresas)
      .where(eq(empresas.id, empresaId));
    if (!empresa) throw new Error("La empresa no existe");

    const tercero = input.terceroId
      ? (await tx
          .select()
          .from(terceros)
          .where(and(eq(terceros.id, input.terceroId), eq(terceros.empresaId, empresaId))))[0]
      : null;
    if (tercero === undefined) throw new Error("El tercero no existe en esta empresa");

    // ── Medios de pago → cuenta contable efectiva de cada uno ──
    const metodoIds = [...new Set(input.medios.map((m) => m.metodoPagoId))];
    const metodos = await tx
      .select()
      .from(metodosPago)
      .where(and(eq(metodosPago.empresaId, empresaId), inArray(metodosPago.id, metodoIds)));
    const metodoPorId = new Map(metodos.map((m) => [m.id, m]));
    const cbIds = metodos.map((m) => m.cuentaBancariaId).filter((x): x is string => !!x);
    const cbs = cbIds.length
      ? await tx
          .select()
          .from(cuentasBancarias)
          .where(and(eq(cuentasBancarias.empresaId, empresaId), inArray(cuentasBancarias.id, cbIds)))
      : [];
    const cbPorId = new Map(cbs.map((c) => [c.id, c]));

    const mediosResueltos = input.medios.map((m, i) => {
      const metodo = metodoPorId.get(m.metodoPagoId);
      if (!metodo) throw new Error(`Medio de pago ${i + 1}: el método no existe en esta empresa`);
      if (!metodo.activo) throw new Error(`El método de pago "${metodo.nombre}" está inactivo`);
      if (metodo.sentido !== "Ambos" && metodo.sentido !== input.tipo) {
        throw new Error(`El método "${metodo.nombre}" no sirve para pagos ${input.tipo === "Recibido" ? "recibidos" : "efectuados"}`);
      }
      const cb = metodo.cuentaBancariaId ? cbPorId.get(metodo.cuentaBancariaId) : undefined;
      if (metodo.cuentaBancariaId && (!cb || !cb.activa)) {
        throw new Error(`El método "${metodo.nombre}" usa una cuenta bancaria inactiva`);
      }
      const cuentaId = metodo.cuentaContableId ?? cb?.cuentaContableId;
      if (!cuentaId) throw new Error(`El método "${metodo.nombre}" no tiene cuenta contable asociada`);
      if (metodo.tipo === "Cheque" && !m.chequeNumero?.trim()) {
        throw new Error(`Medio de pago ${i + 1}: indica el número del cheque`);
      }
      return { ...m, metodo, cuentaId };
    });
    const cuentasMedios = await tx
      .select({ id: planCuentas.id, activa: planCuentas.activa, imp: planCuentas.nivelImputable, codigo: planCuentas.codigoCuenta, clase: planCuentas.clase })
      .from(planCuentas)
      .where(
        and(
          eq(planCuentas.empresaId, empresaId),
          inArray(planCuentas.id, [...new Set(mediosResueltos.map((m) => m.cuentaId))]),
        ),
      );
    for (const c of cuentasMedios) {
      if (!c.activa || !c.imp) throw new Error(`La cuenta ${c.codigo} de un medio de pago no está disponible`);
      if (c.clase === CLASE_DE_ORDEN) throw new Error(`La cuenta ${c.codigo} de un medio de pago es de orden: un pago mueve dinero.`);
    }
    const directas = directo ? await lineasDirectas(tx, empresaId, cuentas) : [];
    if (directo) {
      const enMedios = new Set(mediosResueltos.map((m) => m.cuentaId));
      if (directas.some((l) => enMedios.has(l.cuentaId))) {
        throw new Error("Una línea usa la misma cuenta que un medio de pago: el dinero no puede salir y entrar en la misma cuenta.");
      }
      for (const m of mediosResueltos) {
        if (m.metodo.tipo === "Cheque") {
          throw new Error("Los pagos directos a cuentas no se pueden hacer con cheque: usa transferencia o efectivo.");
        }
        const banco = m.metodo.cuentaBancariaId ? cbPorId.get(m.metodo.cuentaBancariaId) : undefined;
        if (banco && banco.monedaId !== empresa.monedaFuncionalId) {
          throw new Error(`El método "${m.metodo.nombre}" usa una cuenta bancaria en otra moneda.`);
        }
      }
      const totalCuentas = directas.reduce((a, l) => a + l.debe, 0);
      if (Math.abs(totalCuentas - mediosResueltos.reduce((a, m) => a + m.monto, 0)) > RUIDO) {
        throw new Error("La suma de las cuentas debe ser igual a la de los medios.");
      }
    }
    // Un cheque recibido no va directo al banco: queda en cartera (cuenta transitoria) hasta depositarlo.
    if (esRecibido) {
      const tipoCuenta = new Map(
        (
          await tx
            .select({ id: planCuentas.id, tipo: planCuentas.tipoCuenta })
            .from(planCuentas)
            .where(inArray(planCuentas.id, mediosResueltos.map((m) => m.cuentaId)))
        ).map((c) => [c.id, c.tipo]),
      );
      for (const m of mediosResueltos) {
        if (m.metodo.tipo === "Cheque" && tipoCuenta.get(m.cuentaId) === "Banco") {
          throw new Error(
            `El método "${m.metodo.nombre}" registra el cheque directo en el banco: usa la cuenta transitoria Cheques en cartera.`,
          );
        }
      }
    }

    // ── Documentos a los que se aplica (bloqueados para evitar pagos simultáneos) ──
    // La moneda del pago es la de los documentos que salda.
    let monedaPagoId: string | null = null;
    /** Valor en libros (funcional) que descarga cada documento en moneda extranjera. */
    const funcionalPorDoc = new Map<string, number>();
    const docIds = input.aplicaciones.map((a) => a.documentoId);
    if (docIds.length) {
      monedaPagoId = await exigirDocumentosPagables(tx, empresaId, {
        tabla: tablaDoc,
        terceroId: input.terceroId!,
        aplicaciones: input.aplicaciones,
      });
    }


    // ── Encabezado, medios y aplicaciones ──
    const totalMedios = sinRuido(mediosResueltos.reduce((a, m) => a + m.monto, 0));
    const totalAplicado = sinRuido(input.aplicaciones.reduce((a, m) => a + m.monto, 0));
    const decimalesPago = await decimalesDe(tx, monedaPagoId ?? empresa.monedaFuncionalId!);
    // Los medios solo traen más decimales cuando pagan justo un saldo antiguo que los tiene.
    if (!directo && totalAplicado - totalMedios > RUIDO) {
      throw new Error("Los medios de pago no cubren lo aplicado a los documentos.");
    }
    if (!directo && !calzaCartola && (cumpleDecimales(totalAplicado, decimalesPago) || Math.abs(totalMedios - totalAplicado) > RUIDO)) {
      for (const m of mediosResueltos) exigirDecimales(m.monto, decimalesPago, "Monto del medio de pago");
    }

    // ── Cuentas del tercero: cada documento se descarga donde está; lo que sobra, en la actual ──
    const cuentaPorDoc = new Map<string, string>();
    for (const [documentoId, cuentasDoc] of await cuentasDeControl(tx, tablaDoc, docIds)) {
      if (cuentasDoc.length === 1) cuentaPorDoc.set(documentoId, cuentasDoc[0]!);
    }
    if (docIds.some((id) => !cuentaPorDoc.has(id))) {
      throw new Error("No se pudo determinar la cuenta contable de un documento: revisa su asiento.");
    }
    const excedente = sinRuido(totalMedios - totalAplicado);
    const cuentaActual = tercero && (!docIds.length || excedente > RUIDO)
      ? await cuentaDelTercero(tx, empresaId, tercero, esRecibido)
      : null;
    const cuentasTercero = [...new Set([...cuentaPorDoc.values(), ...(cuentaActual ? [cuentaActual] : [])])];

    // ── Moneda extranjera ──
    const moneda = await contextoMoneda(tx, empresaId, monedaPagoId ?? empresa.monedaFuncionalId!);
    const extranjera = moneda.extranjera;
    // La tasa que se guarda tiene seis decimales: el asiento se calcula con esa misma.
    const tc = extranjera ? redondearA(Number(input.tipoCambio ?? 0), 6) : 1;
    let cuentaDiferenciaCambio: string | null = null;
    const soloFuncional = new Set<string>();
    if (extranjera) {
      if (tc <= 0 || Math.abs(tc - 1) < 0.000001) {
        throw new Error(`Indica el tipo de cambio del ${moneda.codigo} en la fecha del pago.`);
      }
      // Exactos: la cuenta del cliente o proveedor sale por el total de los medios.
      if (totalMedios - totalAplicado > RUIDO) {
        throw new Error("Los anticipos en moneda extranjera aún no están habilitados: el pago debe ser igual a lo aplicado a documentos.");
      }
      if (mediosResueltos.some((m) => m.metodo.tipo === "Cheque")) {
        throw new Error("Los pagos en moneda extranjera no se pueden hacer con cheque: usa una transferencia.");
      }
      const cuentas = await tx
        .select({ id: planCuentas.id, codigo: planCuentas.codigoCuenta, modo: planCuentas.modoMoneda, fija: planCuentas.monedaFijaId })
        .from(planCuentas)
        .where(and(
          eq(planCuentas.empresaId, empresaId),
          inArray(planCuentas.id, [...cuentasTercero, ...mediosResueltos.map((m) => m.cuentaId)]),
        ));
      for (const m of mediosResueltos) {
        const banco = m.metodo.cuentaBancariaId ? cbPorId.get(m.metodo.cuentaBancariaId) : undefined;
        if (banco && banco.monedaId !== empresa.monedaFuncionalId && banco.monedaId !== monedaPagoId) {
          throw new Error(`El método "${m.metodo.nombre}" usa una cuenta bancaria en otra moneda.`);
        }
      }
      for (const c of cuentas) {
        const funcional = c.modo === "Funcional" || c.modo === "Local";
        if (funcional) soloFuncional.add(c.id);
        if (funcional && cuentasTercero.includes(c.id)) {
          throw new Error(`La cuenta ${c.codigo} del ${esRecibido ? "cliente" : "proveedor"} solo admite la moneda funcional: cámbiale el modo de moneda a "Cualquiera" en el plan de cuentas.`);
        }
        if (c.modo === "Extranjera fija" && c.fija !== monedaPagoId) {
          throw new Error(`La cuenta ${c.codigo} está fijada a otra moneda.`);
        }
      }
      const saldos = await saldosDocumentos(tx, empresaId, tablaDoc, docIds);
      const tablaTc = esRecibido ? documentosVenta : documentosCompra;
      for (const a of input.aplicaciones) {
        const [doc] = await tx.select({ tc: tablaTc.tipoCambio }).from(tablaTc).where(eq(tablaTc.id, a.documentoId));
        // El último pago descarga exactamente lo que queda en libros, sin residuos.
        const saldaTodo = a.monto >= (saldos.get(a.documentoId)?.saldo ?? 0) - RUIDO;
        const enLibros = esRecibido
          ? await valorLibroVenta(tx, empresaId, a.documentoId)
          : await valorLibroCompra(tx, empresaId, a.documentoId);
        // En libros queda justo el saldo convertido: el redondeo de cada pago no se acumula.
        const queda = sinRuido((saldos.get(a.documentoId)?.saldo ?? 0) - a.monto);
        funcionalPorDoc.set(a.documentoId, saldaTodo ? enLibros : sinRuido(enLibros - convertir(queda, Number(doc!.tc), moneda.decimales)));
      }
      // Una nota de crédito antigua a otra tasa puede dejar los libros al revés.
      if ([...funcionalPorDoc.values()].some((v) => v < 0)) {
        throw new Error(
          "El valor en libros de un documento no cuadra con su saldo: revisa sus notas de crédito (tipo de cambio) antes de registrarlo.",
        );
      }
      cuentaDiferenciaCambio = await resolverCuentaGeneral(tx, empresaId, "compra", "diferencia_cambio");
    }
    await sembrarSeriesPago(tx, empresaId);
    const numeroInterno = await siguienteCodigo(tx, empresaId, "pago", esRecibido ? "recibido" : "efectuado");

    const [pago] = await tx
      .insert(pagos)
      .values({
        empresaId,
        tipo: input.tipo,
        numeroInterno,
        terceroId: input.terceroId ?? null,
        fechaPago: input.fechaPago,
        fechaContabilizacion: input.fechaContabilizacion,
        monedaId: monedaPagoId ?? empresa.monedaFuncionalId!,
        tipoCambio: tc.toString(),
        montoTotal: totalMedios.toString(),
        montoAplicado: totalAplicado.toString(),
        glosa: input.glosa || null,
        referencia: input.referencia || null,
        estado: "contabilizado",
        usuarioId: ctx?.usuarioId ?? null,
      })
      .returning();
    if (!pago) throw new Error("No se pudo registrar el pago");

    const mediosInsertados = await tx.insert(pagosMedios).values(
      mediosResueltos.map((m, i) => ({
        pagoId: pago.id,
        numeroLinea: i,
        metodoPagoId: m.metodoPagoId,
        tipo: m.metodo.tipo,
        cuentaId: m.cuentaId,
        monto: m.monto.toString(),
        referencia: m.referencia || null,
        chequeNumero: m.chequeNumero || null,
        chequeBancoId: m.chequeBancoId ?? null,
        fechaCobro: m.fechaCobro ?? null,
      })),
    ).returning({ id: pagosMedios.id, numeroLinea: pagosMedios.numeroLinea });
    // Cada línea de cheque queda en el registro de cheques: recibido → en cartera; emitido → emitido.
    const cierresCheque = mediosResueltos
      .map((m, i) => ({ m, medio: mediosInsertados.find((x) => x.numeroLinea === i) }))
      .filter((x) => x.m.metodo.tipo === "Cheque" && x.medio);
    let chequesCreados: { id: string; numero: string; estado: string }[] = [];
    if (cierresCheque.length) {
      chequesCreados = await tx.insert(cheques).values(
        cierresCheque.map(({ m, medio }) => ({
          empresaId,
          tipo: esRecibido ? ("Recibido" as const) : ("Emitido" as const),
          pagoId: pago.id,
          pagoMedioId: medio!.id,
          terceroId: input.terceroId!,
          numero: m.chequeNumero!.trim(),
          bancoId: m.chequeBancoId ?? null,
          monto: m.monto.toString(),
          fechaEmision: input.fechaPago,
          fechaCobro: m.fechaCobro ?? null,
          estado: esRecibido ? ("en_cartera" as const) : ("emitido" as const),
        })),
      ).returning({ id: cheques.id, numero: cheques.numero, estado: cheques.estado });
    }
    if (directo) {
      await tx.insert(pagosCuentas).values(
        directas.map((l, i) => ({
          pagoId: pago.id,
          numeroLinea: i,
          cuentaId: l.cuentaId,
          centroCostoId: l.centroCostoId,
          terceroId: l.terceroId,
          glosa: cuentas[i]!.glosa?.trim() || null,
          monto: l.debe.toString(),
        })),
      );
    }
    if (input.aplicaciones.length) {
      await tx.insert(pagosDocumentos).values(
        input.aplicaciones.map((a) => ({
          pagoId: pago.id,
          documentoCompraId: esRecibido ? null : a.documentoId,
          documentoVentaId: esRecibido ? a.documentoId : null,
          montoAplicado: a.monto.toString(),
          montoAplicadoFuncional: (funcionalPorDoc.get(a.documentoId) ?? a.monto).toString(),
        })),
      );
    }

    // ── Asiento: Recibido = Dr medios / Cr cliente; Efectuado = Dr proveedor / Cr medios ──
    const concepto = tercero?.razonSocial ?? (input.glosa?.trim() || directas.find((l) => l.glosa)?.glosa || "a cuentas contables");
    const glosa = `${esRecibido ? "Pago recibido" : "Pago efectuado"} ${numeroInterno} — ${concepto}`;
    const anio = Number(input.fechaContabilizacion.slice(0, 4));
    const correlativo = await siguienteCorrelativoAsiento(tx, empresaId, anio);
    const [asiento] = await tx
      .insert(asientosContables)
      .values({
        empresaId,
        usuarioId: ctx.usuarioId,
        correlativo,
        fecha: input.fechaContabilizacion,
        glosa,
        tipo: esRecibido ? "ingreso" : "egreso",
        origen: esRecibido ? "pago recibido" : "pago efectuado",
        estado: "contabilizado",
        documentoOrigenId: pago.id,
        documentoOrigenTabla: "pagos",
      })
      .returning();
    if (!asiento) throw new Error("No se pudo crear el asiento del pago");

    // `origen` va en la moneda del pago; si la cuenta solo admite la funcional, se registra convertido.
    const linea = (
      cuentaId: string,
      debe: number,
      haber: number,
      terceroId: string | null,
      texto: string,
      funcional?: { debe: number; haber: number },
      centroCostoId: string | null = null,
    ) => {
      const f = funcional ?? {
        debe: extranjera ? convertir(debe, tc, moneda.decimales) : debe,
        haber: extranjera ? convertir(haber, tc, moneda.decimales) : haber,
      };
      const enFuncional = !extranjera || soloFuncional.has(cuentaId);
      return {
        asientoId: asiento.id,
        cuentaId,
        centroCostoId,
        terceroId,
        glosa: texto,
        montoDebeOrigen: (enFuncional ? f.debe : debe).toString(),
        montoHaberOrigen: (enFuncional ? f.haber : haber).toString(),
        monedaOrigenId: enFuncional ? empresa.monedaFuncionalId! : monedaPagoId!,
        // La cuenta del tercero sale a la tasa de sus documentos, no a la del pago.
        tipoCambioAplicado: enFuncional ? "1" : (debe + haber ? (f.debe + f.haber) / (debe + haber) : tc).toFixed(6),
        montoDebeFuncional: f.debe.toString(),
        montoHaberFuncional: f.haber.toString(),
        documentoReferenciaId: pago.id,
      };
    };
    const lineasMedios = mediosResueltos.map((m) =>
      esRecibido
        ? linea(m.cuentaId, m.monto, 0, null, `${m.metodo.nombre}${m.referencia ? ` ${m.referencia}` : m.chequeNumero ? ` cheque ${m.chequeNumero}` : ""}`)
        : linea(m.cuentaId, 0, m.monto, null, `${m.metodo.nombre}${m.referencia ? ` ${m.referencia}` : m.chequeNumero ? ` cheque ${m.chequeNumero}` : ""}`),
    );
    // Lo de cada cuenta del tercero; el excedente va a la actual.
    const porCuenta = new Map<string, { monto: number; libros: number }>();
    const sumar = (cuentaId: string, monto: number, libros: number) => {
      const previo = porCuenta.get(cuentaId) ?? { monto: 0, libros: 0 };
      porCuenta.set(cuentaId, { monto: previo.monto + monto, libros: previo.libros + libros });
    };
    for (const a of input.aplicaciones) sumar(cuentaPorDoc.get(a.documentoId)!, a.monto, funcionalPorDoc.get(a.documentoId) ?? 0);
    if (cuentaActual) sumar(cuentaActual, Math.max(excedente, 0), 0);
    // La última absorbe el redondeo: juntas suman exactamente lo que entró o salió por los medios.
    let restante = totalMedios;
    const partidas = [...porCuenta].map(([cuentaId, v], i) => {
      const monto = sinRuido(i === porCuenta.size - 1 ? restante : v.monto);
      restante -= monto;
      return { cuentaId, monto, libros: redondearA(v.libros, 4) };
    });
    // Contrapartida de los medios: las cuentas del tercero o las elegidas.
    const contrapartida = directo
      ? directas.map((l) =>
          linea(l.cuentaId, esRecibido ? 0 : l.debe, esRecibido ? l.debe : 0, l.terceroId, l.glosa || glosa, undefined, l.centroCostoId),
        )
      : partidas.map((p) =>
          esRecibido
            ? linea(p.cuentaId, 0, p.monto, tercero!.id, glosa, extranjera ? { debe: 0, haber: p.libros } : undefined)
            : linea(p.cuentaId, p.monto, 0, tercero!.id, glosa, extranjera ? { debe: p.libros, haber: 0 } : undefined),
        );
    const lineasAsiento = esRecibido ? [...lineasMedios, ...contrapartida] : [...contrapartida, ...lineasMedios];
    if (extranjera) {
      // Lo que se pagó o cobró de más o de menos en pesos respecto de los libros. Con cuatro
      // decimales, porque los libros de una venta pueden traerlos.
      const diferencia = redondearA(
        lineasAsiento.reduce((a, l) => a + Number(l.montoDebeFuncional) - Number(l.montoHaberFuncional), 0),
        4,
      );
      if (diferencia !== 0) {
        if (!cuentaDiferenciaCambio) {
          throw new Error("Configura la cuenta de diferencia de cambio en Determinación de cuentas.");
        }
        const debe = diferencia < 0 ? -diferencia : 0;
        const haber = diferencia > 0 ? diferencia : 0;
        lineasAsiento.push({
          asientoId: asiento.id,
          cuentaId: cuentaDiferenciaCambio,
          centroCostoId: null,
          terceroId: null,
          glosa: "Diferencia de cambio",
          montoDebeOrigen: debe.toString(),
          montoHaberOrigen: haber.toString(),
          monedaOrigenId: empresa.monedaFuncionalId!,
          tipoCambioAplicado: "1",
          montoDebeFuncional: debe.toString(),
          montoHaberFuncional: haber.toString(),
          documentoReferenciaId: pago.id,
        });
      }
    }
    const insertadas = await tx.insert(asientosLineas).values(lineasAsiento)
      .returning({ id: asientosLineas.id, cuentaId: asientosLineas.cuentaId });
    await registrarAuditoriaCreacionAsiento(tx, empresaId, asiento.id, ctx);
    if (input.movimientoCartolaId) {
      const [movimiento] = await tx
        .select({ cuentaBancariaId: cartolasMovimientos.cuentaBancariaId, cuentaContableId: cuentasBancarias.cuentaContableId })
        .from(cartolasMovimientos)
        .innerJoin(cuentasBancarias, eq(cuentasBancarias.id, cartolasMovimientos.cuentaBancariaId))
        .where(and(eq(cartolasMovimientos.id, input.movimientoCartolaId), eq(cuentasBancarias.empresaId, empresaId)));
      if (!movimiento) throw new Error("El movimiento de cartola no existe en esta empresa");
      const deMedios = new Set<unknown>(lineasMedios);
      if (lineasAsiento.some((l) => !deMedios.has(l) && l.cuentaId === movimiento.cuentaContableId)) {
        throw new Error("La cuenta del banco solo puede ir en el medio de pago, no como destino ni en la diferencia de cambio.");
      }
      const lineaIds = insertadas.filter((l) => l.cuentaId === movimiento.cuentaContableId).map((l) => l.id);
      if (!lineaIds.length) {
        throw new Error("El medio de pago no usa la cuenta contable del banco de este movimiento: elige un método de esa cuenta bancaria.");
      }
      await conciliarTx(tx, empresaId, movimiento.cuentaBancariaId, { movimientoIds: [input.movimientoCartolaId], lineaIds }, ctx);
    }

    const [final] = await tx
      .update(pagos)
      .set({ asientoId: asiento.id, updatedAt: new Date() })
      .where(eq(pagos.id, pago.id))
      .returning();
    const codigoDeCuenta = new Map(
      directo
        ? (await tx
            .select({ id: planCuentas.id, codigo: planCuentas.codigoCuenta })
            .from(planCuentas)
            .where(inArray(planCuentas.id, directas.map((l) => l.cuentaId)))).map((c) => [c.id, c.codigo])
        : [],
    );
    if (ctx) {
      const etiquetaPago = `${esRecibido ? "Pago recibido" : "Pago efectuado"} ${numeroInterno}`;
      await registrarAuditoria(tx, {
        empresaId,
        ctx,
        tabla: "pagos",
        registroId: pago.id,
        etiqueta: etiquetaPago,
        accion: "crear",
        despues: {
          ...final,
          asientoCorrelativo: correlativo,
          medios: mediosResueltos.map((m) => ({
            metodo: m.metodo.nombre,
            tipo: m.metodo.tipo,
            monto: m.monto,
            referencia: m.referencia ?? null,
            chequeNumero: m.chequeNumero ?? null,
          })),
          documentosAplicados: input.aplicaciones.map((a) => ({ documentoId: a.documentoId, monto: a.monto })),
          anticipo: directo ? 0 : sinRuido(totalMedios - totalAplicado),
          ...(directo
            ? {
                cuentas: directas.map((l, i) => ({
                  cuenta: codigoDeCuenta.get(l.cuentaId),
                  monto: l.debe,
                  glosa: cuentas[i]!.glosa?.trim() || null,
                })),
              }
            : {}),
        },
      });
      for (const c of chequesCreados) {
        await registrarAuditoria(tx, {
          empresaId,
          ctx,
          tabla: "cheques",
          registroId: c.id,
          etiqueta: `Cheque N° ${c.numero}`,
          accion: "crear",
          despues: { estado: c.estado, pago: numeroInterno, tipo: esRecibido ? "Recibido" : "Emitido" },
        });
      }
    }
    return { pago: final!, correlativoAsiento: correlativo };
  });
}

// ── Anular ──────────────────────────────────────────────────────────────────

/** Sin ese pago, ni lo pagado de un anticipo queda bajo lo descontado ni una factura sin respaldo. */
async function exigirRespaldoDeAnticipos(
  tx: Tx,
  empresaId: string,
  pagoId: string,
  aplicados: { id: string | null; monto: string }[],
  mensaje: string,
) {
  const ids = aplicados.map((a) => a.id).filter((x): x is string => !!x);
  const saldos = await saldosAnticipos(tx, empresaId, ids);
  const bajoLoAplicado = [...saldos].some(([id, s]) => {
    const deEstePago = aplicados.filter((a) => a.id === id).reduce((a, x) => a + Number(x.monto), 0);
    return s.aplicado > 0 && s.pagado - deEstePago < s.aplicado - RUIDO;
  });
  if (bajoLoAplicado || agravaDescubierto(await descubiertoDeAnticipos(tx, empresaId, ids), await descubiertoDeAnticipos(tx, empresaId, ids, pagoId))) {
    throw new Error(mensaje);
  }
}

// ── Aplicar después lo que quedó a cuenta ───────────────────────────────────

/**
 * Lo que sobró de un cobro o pago ya está en la cuenta del cliente o proveedor, así que aplicarlo
 * a un documento (o quitarlo) no genera asiento: solo cambia qué documento queda pagado.
 */
async function pagoParaAplicar(tx: Tx, empresaId: string, pagoId: string) {
  const [pago] = await tx
    .select()
    .from(pagos)
    .where(and(eq(pagos.id, pagoId), eq(pagos.empresaId, empresaId)))
    .for("update");
  if (!pago) throw new Error("El pago no existe en esta empresa");
  if (pago.estado !== "contabilizado") throw new Error("El pago está anulado");
  if (!pago.terceroId) throw new Error("Un pago directo a cuentas no se aplica a documentos");
  const [empresa] = await tx.select({ monedaId: empresas.monedaFuncionalId }).from(empresas).where(eq(empresas.id, empresaId));
  if (pago.monedaId !== empresa!.monedaId) throw new Error("Por ahora solo se aplican pagos en la moneda funcional.");
  const [protestado] = await tx
    .select({ numero: cheques.numero })
    .from(cheques)
    .where(and(eq(cheques.pagoId, pagoId), eq(cheques.estado, "protestado")))
    .limit(1);
  if (protestado) {
    throw new Error(`El cheque N° ${protestado.numero} de este pago fue protestado: sus aplicaciones ya no se pueden cambiar.`);
  }
  return { ...pago, terceroId: pago.terceroId, monedaFuncionalId: empresa!.monedaId! };
}

/**
 * Sin asiento solo se puede calzar dentro de una misma cuenta: lo que el pago dejó en cada cuenta
 * del cliente o proveedor, menos lo ya aplicado a documentos de esa cuenta, es lo disponible ahí.
 */
async function exigirMismaCuenta(
  tx: Tx,
  pago: { id: string; tipo: "Recibido" | "Efectuado"; asientoId: string | null; terceroId: string },
  nuevas: { documentoId: string; monto: number }[],
) {
  const tabla = pago.tipo === "Recibido" ? "venta" : "compra";
  const lineas = await tx
    .select({ cuentaId: asientosLineas.cuentaId, debe: asientosLineas.montoDebeFuncional, haber: asientosLineas.montoHaberFuncional })
    .from(asientosLineas)
    .where(and(eq(asientosLineas.asientoId, pago.asientoId!), eq(asientosLineas.terceroId, pago.terceroId)));
  const disponible = new Map<string, number>();
  for (const l of lineas) {
    const monto = Math.abs(Number(l.debe) - Number(l.haber));
    disponible.set(l.cuentaId, (disponible.get(l.cuentaId) ?? 0) + monto);
  }
  const colDoc = tabla === "venta" ? pagosDocumentos.documentoVentaId : pagosDocumentos.documentoCompraId;
  const previas = await tx
    .select({ documentoId: colDoc, monto: pagosDocumentos.montoAplicado })
    .from(pagosDocumentos)
    .where(eq(pagosDocumentos.pagoId, pago.id));
  const cuentas = await cuentasDeControl(tx, tabla, [
    ...new Set([...previas.map((p) => p.documentoId!), ...nuevas.map((n) => n.documentoId)]),
  ]);
  for (const p of previas) {
    const cuenta = cuentas.get(p.documentoId!)?.[0];
    if (cuenta && disponible.has(cuenta)) disponible.set(cuenta, disponible.get(cuenta)! - Number(p.monto));
  }
  for (const n of nuevas) {
    const cuenta = cuentas.get(n.documentoId)?.[0];
    const queda = cuenta ? (disponible.get(cuenta) ?? 0) : 0;
    if (n.monto > queda + RUIDO) {
      const documentos = tabla === "venta" ? documentosVenta : documentosCompra;
      const [doc] = await tx.select({ numero: documentos.numeroInterno }).from(documentos).where(eq(documentos.id, n.documentoId));
      throw new Error(`El documento ${doc?.numero} quedó en otra cuenta contable que lo disponible de este pago, así que no se puede aplicar: anula el pago y vuelve a registrarlo contra el documento.`);
    }
    disponible.set(cuenta!, queda - n.monto);
  }
}

export async function aplicarSaldoPago(
  empresaId: string,
  pagoId: string,
  aplicaciones: AplicacionPagoInput[],
  ctx: AuditoriaCtx,
) {
  const nuevas = aplicaciones.map((a) => ({ ...a }));
  if (!nuevas.length || nuevas.some((a) => !(a.monto > 0))) throw new Error("Indica cuánto aplicar a cada documento");
  if (new Set(nuevas.map((a) => a.documentoId)).size !== nuevas.length) throw new Error("Un documento no puede repetirse");

  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    const pago = await pagoParaAplicar(tx, empresaId, pagoId);
    const esRecibido = pago.tipo === "Recibido";
    const total = sinRuido(nuevas.reduce((a, x) => a + x.monto, 0));
    const disponible = sinRuido(Number(pago.montoTotal) - (await sumaAplicada(tx, pago.id)));
    if (total > disponible + RUIDO) {
      throw new Error(`Lo que se aplica (${total.toLocaleString("es-CL")}) supera lo disponible del pago (${disponible.toLocaleString("es-CL")}).`);
    }
    const moneda = await exigirDocumentosPagables(tx, empresaId, {
      tabla: esRecibido ? "venta" : "compra",
      terceroId: pago.terceroId,
      aplicaciones: nuevas,
      disponible,
    });
    if (moneda !== pago.monedaFuncionalId) throw new Error("Por ahora solo se aplica a documentos en la moneda funcional.");
    await exigirMismaCuenta(tx, pago, nuevas);

    await tx.insert(pagosDocumentos).values(
      nuevas.map((a) => ({
        pagoId,
        documentoCompraId: esRecibido ? null : a.documentoId,
        documentoVentaId: esRecibido ? a.documentoId : null,
        montoAplicado: a.monto.toString(),
        montoAplicadoFuncional: a.monto.toString(),
      })),
    );
    await guardarAplicado(tx, empresaId, pago, { aplicado: nuevas }, ctx);
  });
}

/** Devuelve a cuenta todo lo que este pago tenía aplicado a un documento. */
export async function quitarAplicacionPago(empresaId: string, pagoId: string, documentoId: string, ctx: AuditoriaCtx) {
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    const pago = await pagoParaAplicar(tx, empresaId, pagoId);
    const columna = pago.tipo === "Recibido" ? pagosDocumentos.documentoVentaId : pagosDocumentos.documentoCompraId;
    const filas = await tx
      .select({ id: columna, monto: pagosDocumentos.montoAplicado })
      .from(pagosDocumentos)
      .where(and(eq(pagosDocumentos.pagoId, pago.id), eq(columna, documentoId)));
    if (!filas.length) throw new Error("Este pago no tiene nada aplicado a ese documento");
    if (pago.tipo === "Efectuado") {
      await exigirRespaldoDeAnticipos(tx, empresaId, pago.id, filas, "Este pago respalda un anticipo ya descontado en una factura: anula primero la factura.");
    }
    await tx.delete(pagosDocumentos).where(and(eq(pagosDocumentos.pagoId, pago.id), eq(columna, documentoId)));
    await guardarAplicado(tx, empresaId, pago, { quitado: documentoId }, ctx);
  });
}

/** Lo aplicado por un pago, según sus filas: la misma cifra para validar y para guardar. */
async function sumaAplicada(tx: Tx, pagoId: string) {
  const filas = await tx.select({ monto: pagosDocumentos.montoAplicado }).from(pagosDocumentos).where(eq(pagosDocumentos.pagoId, pagoId));
  return sinRuido(filas.reduce((a, x) => a + Number(x.monto), 0));
}

/** Para la bitácora: a qué documentos, por su número, y cuánto. */
async function describirCambio(tx: Tx, tipo: string, cambio: { aplicado: { documentoId: string; monto: number }[] } | { quitado: string }) {
  const tabla = tipo === "Recibido" ? documentosVenta : documentosCompra;
  const ids = "quitado" in cambio ? [cambio.quitado] : cambio.aplicado.map((a) => a.documentoId);
  const filas = await tx.select({ id: tabla.id, numero: tabla.numeroInterno }).from(tabla).where(inArray(tabla.id, ids));
  const numero = (id: string) => filas.find((f) => f.id === id)?.numero ?? id;
  return "quitado" in cambio
    ? `Quitado de ${numero(cambio.quitado)}`
    : cambio.aplicado.map((a) => `${numero(a.documentoId)}: ${a.monto.toLocaleString("es-CL")}`).join(", ");
}

async function guardarAplicado(
  tx: Tx,
  empresaId: string,
  pago: { id: string; numeroInterno: string; montoAplicado: string; tipo: string },
  cambio: { aplicado: { documentoId: string; monto: number }[] } | { quitado: string },
  ctx: AuditoriaCtx,
) {
  const montoAplicado = await sumaAplicada(tx, pago.id);
  await tx.update(pagos).set({ montoAplicado: montoAplicado.toString(), updatedAt: new Date() }).where(eq(pagos.id, pago.id));
  if (ctx) {
    await registrarAuditoria(tx, {
      empresaId,
      ctx,
      tabla: "pagos",
      registroId: pago.id,
      etiqueta: pago.numeroInterno,
      accion: "editar",
      antes: { montoAplicado: Number(pago.montoAplicado) },
      despues: { montoAplicado, documentos: await describirCambio(tx, pago.tipo, cambio) },
    });
  }
}

export async function anularPago(pagoId: string, empresaId: string, motivo: string, ctx: AuditoriaCtx) {
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    const [pago] = await tx
      .select()
      .from(pagos)
      .where(and(eq(pagos.id, pagoId), eq(pagos.empresaId, empresaId)))
      .for("update");
    if (!pago) throw new Error("El pago no existe en esta empresa");
    if (pago.estado === "anulado") throw new Error("El pago ya está anulado");
    if (!pago.asientoId) throw new Error("El pago no tiene asiento que revertir");
    await exigirSinConciliar(tx, pago.asientoId);

    const per = await periodoDe(empresaId, pago.fechaContabilizacion, tx);
    if (per && periodoBloqueado(pago.terceroId ? pago.tipo : "Efectuado", per.estado)) {
      throw new Error("El período del pago está bloqueado; reábrelo para anularlo.");
    }
    // Un pago con cheques solo se anula mientras estén en cartera (o emitidos sin cobrar).
    const chequesPago = await tx.select().from(cheques).where(eq(cheques.pagoId, pagoId));
    const bloqueante = chequesPago.find((c) => c.estado === "depositado" || c.estado === "protestado" || c.estado === "cobrado");
    if (bloqueante) {
      throw new Error(
        `El cheque N° ${bloqueante.numero} ya está ${bloqueante.estado}: anula primero el depósito (o el protesto ya reabrió la deuda).`,
      );
    }

    // Un anticipo ya descontado en facturas no puede quedar sin el pago que lo respalda.
    const aplicados = await tx
      .select({ id: pagosDocumentos.documentoCompraId, monto: pagosDocumentos.montoAplicado })
      .from(pagosDocumentos)
      .where(eq(pagosDocumentos.pagoId, pagoId));
    await exigirRespaldoDeAnticipos(tx, empresaId, pago.id, aplicados, "Este pago respalda un anticipo ya descontado en una factura: anula primero la factura.");

    const original = await tx.select().from(asientosLineas).where(eq(asientosLineas.asientoId, pago.asientoId));
    const [cab] = await tx.select().from(asientosContables).where(eq(asientosContables.id, pago.asientoId));
    const anio = Number(pago.fechaContabilizacion.slice(0, 4));
    const correlativo = await siguienteCorrelativoAsiento(tx, empresaId, anio);
    const [reversa] = await tx
      .insert(asientosContables)
      .values({
        empresaId,
        usuarioId: ctx.usuarioId,
        correlativo,
        fecha: pago.fechaContabilizacion,
        glosa: `Reversa: ${cab?.glosa ?? pago.numeroInterno}`,
        tipo: "ajuste",
        origen: "anulación pago",
        estado: "contabilizado",
        documentoOrigenId: pago.id,
        documentoOrigenTabla: "pagos",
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
        documentoReferenciaId: pago.id,
      })),
    );
    await registrarAuditoriaCreacionAsiento(tx, empresaId, reversa.id, { ...ctx, motivo });
    if (chequesPago.length) {
      await tx.update(cheques).set({ estado: "anulado", updatedAt: new Date() }).where(eq(cheques.pagoId, pagoId));
      if (ctx) {
        for (const c of chequesPago) {
          await registrarAuditoria(tx, {
            empresaId,
            ctx: { ...ctx, motivo },
            tabla: "cheques",
            registroId: c.id,
            etiqueta: `Cheque N° ${c.numero}`,
            accion: "cambio_estado",
            antes: { estado: c.estado },
            despues: { estado: "anulado", motivo: `Anulación del pago ${pago.numeroInterno}` },
          });
        }
      }
    }
    const [act] = await tx
      .update(pagos)
      .set({ estado: "anulado", motivoAnulacion: motivo, asientoReversaId: reversa.id, updatedAt: new Date() })
      .where(eq(pagos.id, pagoId))
      .returning();
    if (ctx) {
      await registrarAuditoria(tx, {
        empresaId,
        ctx: { ...ctx, motivo },
        tabla: "pagos",
        registroId: pago.id,
        etiqueta: `${pago.tipo === "Recibido" ? "Pago recibido" : "Pago efectuado"} ${pago.numeroInterno}`,
        accion: "cambio_estado",
        antes: { estado: pago.estado },
        despues: { estado: "anulado", reversa: correlativo },
      });
    }
    return act!;
  });
}

// ── Lecturas ────────────────────────────────────────────────────────────────

/**
 * Lo que sigue aplicado y a favor del tercero en los cobros con cheques protestados: el protesto se
 * lleva parte de lo aplicado (queda en `pagos_documentos`) y parte de lo que estaba a cuenta.
 */
async function saldosTrasProtesto(filas: { id: string; montoTotal: string | number }[]): Promise<Map<string, { aplicado: number; anticipo: number }>> {
  if (!filas.length) return new Map();
  // Una sola consulta: un protesto confirmado a la mitad no puede quedar contado a medias.
  const { rows } = await db.execute(sql`
    select c.pago_id as pago, sum(c.monto) as protestado,
      (select coalesce(sum(d.monto_aplicado), 0) from pagos_documentos d where d.pago_id = c.pago_id) as aplicado
    from cheques c
    where c.estado = 'protestado' and ${inArray(sql`c.pago_id`, filas.map((f) => f.id))}
    group by c.pago_id`);
  return new Map(rows.map((r) => {
    const total = Number(filas.find((f) => f.id === r.pago)!.montoTotal);
    const protestado = Number(r.protestado);
    // Repartos antiguos podían reversar unos centavos de más.
    const aplicado = Math.max(sinRuido(Number(r.aplicado)), 0);
    const anticipo = Math.max(Math.min(sinRuido(total - protestado - Number(r.aplicado)), sinRuido(total - protestado)), 0);
    return [r.pago as string, { aplicado, anticipo }];
  }));
}

export async function listarPagos(empresaId: string, tipo: "Recibido" | "Efectuado") {
  const rows = await db
    .select({
      id: pagos.id,
      numeroInterno: pagos.numeroInterno,
      fechaPago: pagos.fechaPago,
      fechaContabilizacion: pagos.fechaContabilizacion,
      terceroId: pagos.terceroId,
      tercero: terceros.razonSocial,
      montoTotal: pagos.montoTotal,
      montoAplicado: pagos.montoAplicado,
      estado: pagos.estado,
      referencia: pagos.referencia,
      /** Código de la moneda si el pago no es en moneda funcional. */
      monedaExtranjera: sql<string | null>`case when ${pagos.monedaId} <> ${empresas.monedaFuncionalId} then ${monedas.codigo} end`,
    })
    .from(pagos)
    .leftJoin(terceros, eq(terceros.id, pagos.terceroId))
    .innerJoin(empresas, eq(empresas.id, pagos.empresaId))
    .innerJoin(monedas, eq(monedas.id, pagos.monedaId))
    .where(and(eq(pagos.empresaId, empresaId), eq(pagos.tipo, tipo)))
    .orderBy(desc(pagos.fechaPago), desc(pagos.numeroInterno));
  if (rows.length === 0) return [];
  const medios = await db
    .select({ pagoId: pagosMedios.pagoId, nombre: metodosPago.nombre })
    .from(pagosMedios)
    .innerJoin(metodosPago, eq(metodosPago.id, pagosMedios.metodoPagoId))
    .where(inArray(pagosMedios.pagoId, rows.map((r) => r.id)));
  const mediosPorPago = new Map<string, string[]>();
  for (const m of medios) mediosPorPago.set(m.pagoId, [...(mediosPorPago.get(m.pagoId) ?? []), m.nombre]);
  const directas = await db
    .select({ pagoId: pagosCuentas.pagoId, codigo: planCuentas.codigoCuenta, nombre: planCuentas.nombreCuenta })
    .from(pagosCuentas)
    .innerJoin(planCuentas, eq(planCuentas.id, pagosCuentas.cuentaId))
    .where(inArray(pagosCuentas.pagoId, rows.map((r) => r.id)))
    .orderBy(asc(pagosCuentas.numeroLinea));
  const cuentasPorPago = new Map<string, string[]>();
  for (const c of directas) cuentasPorPago.set(c.pagoId, [...(cuentasPorPago.get(c.pagoId) ?? []), `${c.codigo} ${c.nombre}`]);
  const trasProtesto = await saldosTrasProtesto(rows);
  return rows.map((r) => ({
    ...r,
    medios: [...new Set(mediosPorPago.get(r.id) ?? [])].join(", "),
    /** Cuentas de un pago directo; vacío si es de un cliente o proveedor. */
    cuentas: [...new Set(cuentasPorPago.get(r.id) ?? [])].join(", "),
    montoAplicado: trasProtesto.get(r.id)?.aplicado.toString() ?? r.montoAplicado,
    anticipo: r.terceroId ? (trasProtesto.get(r.id)?.anticipo ?? Math.max(sinRuido(Number(r.montoTotal) - Number(r.montoAplicado)), 0)) : 0,
  }));
}

export async function obtenerPagoConDetalle(pagoId: string, empresaId: string) {
  const [pago] = await db
    .select()
    .from(pagos)
    .where(and(eq(pagos.id, pagoId), eq(pagos.empresaId, empresaId)));
  if (!pago) return null;
  const [tercero] = pago.terceroId ? await db.select().from(terceros).where(eq(terceros.id, pago.terceroId)) : [];
  const cuentas = await db
    .select({
      id: pagosCuentas.id,
      monto: pagosCuentas.monto,
      glosa: pagosCuentas.glosa,
      cuentaCodigo: planCuentas.codigoCuenta,
      cuentaNombre: planCuentas.nombreCuenta,
      centroCosto: sql<string | null>`${centrosCosto.codigo} || ' ' || ${centrosCosto.nombre}`,
      tercero: terceros.razonSocial,
    })
    .from(pagosCuentas)
    .innerJoin(planCuentas, eq(planCuentas.id, pagosCuentas.cuentaId))
    .leftJoin(centrosCosto, eq(centrosCosto.id, pagosCuentas.centroCostoId))
    .leftJoin(terceros, eq(terceros.id, pagosCuentas.terceroId))
    .where(eq(pagosCuentas.pagoId, pagoId))
    .orderBy(asc(pagosCuentas.numeroLinea));
  const medios = await db
    .select({
      id: pagosMedios.id,
      metodo: metodosPago.nombre,
      tipo: pagosMedios.tipo,
      monto: pagosMedios.monto,
      referencia: pagosMedios.referencia,
      chequeNumero: pagosMedios.chequeNumero,
      chequeBanco: bancos.nombre,
      fechaCobro: pagosMedios.fechaCobro,
      cuentaCodigo: planCuentas.codigoCuenta,
      cuentaNombre: planCuentas.nombreCuenta,
    })
    .from(pagosMedios)
    .innerJoin(metodosPago, eq(metodosPago.id, pagosMedios.metodoPagoId))
    .innerJoin(planCuentas, eq(planCuentas.id, pagosMedios.cuentaId))
    .leftJoin(bancos, eq(bancos.id, pagosMedios.chequeBancoId))
    .where(eq(pagosMedios.pagoId, pagoId))
    .orderBy(asc(pagosMedios.numeroLinea));
  const apl = await db.select().from(pagosDocumentos).where(eq(pagosDocumentos.pagoId, pagoId));
  const idsVenta = apl.map((a) => a.documentoVentaId).filter((x): x is string => !!x);
  const idsCompra = apl.map((a) => a.documentoCompraId).filter((x): x is string => !!x);
  const ventas = idsVenta.length
    ? await db.select().from(documentosVenta).where(inArray(documentosVenta.id, idsVenta))
    : [];
  const compras = idsCompra.length
    ? await db.select().from(documentosCompra).where(inArray(documentosCompra.id, idsCompra))
    : [];
  const aplicaciones = apl.map((a) => {
    const v = ventas.find((d) => d.id === a.documentoVentaId);
    const c = compras.find((d) => d.id === a.documentoCompraId);
    return {
      id: a.id,
      documentoId: (v?.id ?? c?.id) as string,
      origen: v ? ("venta" as const) : ("compra" as const),
      numeroInterno: v?.numeroInterno ?? c?.numeroInterno ?? null,
      folio: v?.folio ?? c?.folio ?? null,
      tipo: v ? v.clase : (NOMBRE_DOC_COMPRA[c?.docTipo ?? "factura"] ?? "Factura"),
      fechaEmision: (v?.fechaEmision ?? c?.fechaEmision) as string,
      total: Number(v?.montoTotal ?? c?.montoTotal ?? 0),
      montoAplicado: Number(a.montoAplicado),
    };
  });
  const asiento = pago.asientoId ? await obtenerAsientoCompraContabilizado(pago.asientoId, empresaId) : null;
  const reversa = pago.asientoReversaId
    ? await obtenerAsientoCompraContabilizado(pago.asientoReversaId, empresaId)
    : null;
  const moneda = await contextoMoneda(db, empresaId, pago.monedaId);
  const monedaExtranjera = moneda.extranjera ? moneda.codigo : null;
  const trasProtesto = (await saldosTrasProtesto([pago])).get(pago.id);
  const anticipo = pago.terceroId ? (trasProtesto?.anticipo ?? Math.max(sinRuido(Number(pago.montoTotal) - Number(pago.montoAplicado)), 0)) : 0;
  // Con un cheque protestado las aplicaciones quedan como las dejó el protesto.
  const [protestado] = await db
    .select({ id: cheques.id })
    .from(cheques)
    .where(and(eq(cheques.pagoId, pagoId), eq(cheques.estado, "protestado")))
    .limit(1);
  const aplicable = !!pago.terceroId && pago.estado === "contabilizado" && !monedaExtranjera && !protestado;
  // Sin protesto, lo aplicado en varias veces a un documento se muestra junto.
  const filas = protestado
    ? aplicaciones
    : [...aplicaciones.reduce((mapa, x) => {
        const previa = mapa.get(x.documentoId);
        return mapa.set(x.documentoId, previa ? { ...previa, montoAplicado: sinRuido(previa.montoAplicado + x.montoAplicado) } : x);
      }, new Map<string, (typeof aplicaciones)[number]>()).values()];
  const vigente = trasProtesto ? { ...pago, montoAplicado: trasProtesto.aplicado.toString() } : pago;
  return { pago: vigente, monedaExtranjera, tercero: tercero ?? null, medios, cuentas, aplicaciones: filas, anticipo, aplicable, asiento, reversa };
}
