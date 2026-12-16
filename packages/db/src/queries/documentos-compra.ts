import {
  codigoSiiPermitidoParaCompra,
  costoUnitarioNetoEntrada,
  destinoDesdeDocumentoPermitido,
  montoGrIrParaCantidad,
  type CrearAnticipoCompraInput,
  type CrearDinInput,
  crearDinSchema,
  type CrearDocumentoCompraInput,
  type DocumentoCompraTipo,
  type GuardarDocumentoCompraInput,
  type TraerDesdeDocumentoInput,
  hoyEnChile,
} from "@erp/shared";
import { and, asc, count, desc, eq, gt, gte, ilike, inArray, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { cuentasDeControl } from "./cuentas-control";
import { db } from "../client";
import type { Tx } from "../client";
import {
  siiDtesPendientes,
  asientosContables,
  asientosLineas,
  carpetasImportacion,
  compraDin,
  categoriasContables,
  centrosCosto,
  compraAnticiposAplicaciones,
  documentosCompra,
  documentosCompraLineas,
  empresas,
  impuestos,
  monedas,
  pagos,
  pagosDocumentos,
  planCuentas,
  productos,
  productosGrupos,
  stockMovimientos,
  terceros,
  tercerosGrupos,
  tiposDocumento,
} from "../schema";
import { bloquearOperaciones } from "./bloqueos";
import { exigirFechaAlDia } from "./ajustes-stock";
import { exigirSinConciliar } from "./conciliacion";
import { crearActivoDesdeCompra } from "./activos-fijos";
import { aplicacionesVigentes, saldosAnticipos, agravaDescubierto, descubiertoDeAnticipos } from "./anticipos-compra";
import { registrarAuditoria, type AuditoriaCtx } from "./auditoria";
import { contextoMoneda, convertirAFuncional, redondearA, tipoCambioDelDia, valorLibroCompra, type ContextoMoneda, type FilaConMoneda, holguraDe, decimalesDe, exigirDecimales, sinRuido, convertir, cumpleDecimales, RUIDO } from "./moneda-extranjera";
import { exigirCarpetaAbierta, exigirSinPrecioEntrega } from "./importaciones";
import { saldosDocumentos, tienePagosAplicados } from "./pagos-saldos";
import { registrarAuditoriaCreacionAsiento, siguienteCorrelativoAsiento } from "./asientos";
import { resolverCuentaGeneral } from "./reglas-determinacion-cuenta";
import { periodoDe } from "./periodos";
import { sembrarSeriesCompra, siguienteCodigo } from "./series";
import { resolverAlmacen, validarAlmacenes } from "./almacenes";
import { aplicarEntradaStock, aplicarReversaEntrada, aplicarReversaSalida, aplicarSalidaStock, costoDeSalida, obtenerStock, stockEnAlmacen } from "./stock";
import { CLASE_DE_ORDEN } from "./asientos-manuales-reglas";

const redondear = (x: number, decimales: number) => {
  const f = 10 ** decimales;
  return Math.round((x + Number.EPSILON) * f) / f;
};

const sumarDiasISO = (iso: string, dias: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
};

const pesos = (x: number) => Math.round(x).toLocaleString("es-CL");

const etiquetaDoc = (d: { numeroInterno: string | null; docTipo: string; folio: string | null }) =>
  `${d.numeroInterno ?? ""} ${d.docTipo}${d.folio ? ` folio ${d.folio}` : ""}`.trim();

/** Documentos con asiento de gasto/IVA/CxP. */
const ES_FACTURA_COMPRA = new Set<DocumentoCompraTipo>(["factura", "nota_credito", "nota_debito"]);
/** Todos los que generan algún asiento al contabilizar (factura + entrada de mercadería). */
const GENERA_ASIENTO = new Set<DocumentoCompraTipo>([
  "factura",
  "nota_credito",
  "nota_debito",
  "entrada_mercaderia",
]);
/** Compras: se bloquea con "Bloqueado" y también con "Bloqueado excepto ventas". */
const PERIODO_BLOQUEA_COMPRA = new Set(["Bloqueado", "Bloqueado excepto ventas"]);

async function validarTipoDocumentoCompra(
  tx: Tx,
  tipoDocumentoId: string | null | undefined,
  docTipo: DocumentoCompraTipo,
) {
  // El pedido (OC) no es documento tributario: no lleva tipo SII.
  if (docTipo === "pedido") return null;
  if (!tipoDocumentoId) throw new Error("Selecciona el tipo de documento.");
  const [tipo] = await tx
    .select({ codigoSii: tiposDocumento.codigoSii, tipoOperacion: tiposDocumento.tipoOperacion })
    .from(tiposDocumento)
    .where(eq(tiposDocumento.id, tipoDocumentoId));
  if (!tipo) throw new Error("El tipo de documento no existe.");
  if (tipo.tipoOperacion !== "Compra" && tipo.tipoOperacion !== "Ambos") {
    throw new Error("El tipo de documento no está habilitado para compras.");
  }
  if (!codigoSiiPermitidoParaCompra(docTipo, tipo.codigoSii)) {
    throw new Error(`El tipo de documento SII no corresponde a ${docTipo}.`);
  }
  return tipo;
}

async function validarMaestrosDocumentoCompra(
  tx: Tx,
  empresaId: string,
  docTipo: DocumentoCompraTipo,
  input: GuardarDocumentoCompraInput,
) {
  if (input.docTipo !== docTipo) throw new Error("El tipo interno del documento no se puede cambiar.");
  const tipo = await validarTipoDocumentoCompra(tx, input.tipoDocumentoId, docTipo);
  if (tipo?.codigoSii.startsWith("EXT")) {
    const usados = input.lineas.filter((l) => !l.esExento).map((l) => l.impuestoId).filter((x): x is string => !!x);
    const [conIva] = usados.length
      ? await tx.select({ id: impuestos.id }).from(impuestos).where(and(
          eq(impuestos.empresaId, empresaId), inArray(impuestos.id, usados), inArray(impuestos.tipo, ["IVA Crédito", "IVA Débito"])))
      : [];
    if (conIva) throw new Error("Un documento de proveedor extranjero no lleva IVA: marca la línea como exenta. El IVA de importación se registra con la DIN.");
  }

  const [proveedor] = await tx
    .select({ id: terceros.id, tipo: terceros.tipoTercero, activo: terceros.activo, bloqueado: terceros.bloqueado })
    .from(terceros)
    .where(and(eq(terceros.id, input.terceroId), eq(terceros.empresaId, empresaId)));
  if (!proveedor || proveedor.tipo !== "Proveedor") throw new Error("El proveedor no pertenece a esta empresa.");
  if (!proveedor.activo || proveedor.bloqueado) throw new Error("El proveedor está inactivo o bloqueado.");
  await validarAlmacenes(tx, empresaId, input.lineas.map((l) => l.almacenId));

  if (ES_FACTURA_COMPRA.has(docTipo) && !input.folio?.trim()) throw new Error("Indica el folio SII.");
  if (input.fechaVencimiento < input.fechaEmision) {
    throw new Error("La fecha de vencimiento no puede ser anterior a la fecha del documento.");
  }
  const [moneda] = await tx.select({ id: monedas.id }).from(monedas).where(and(
    eq(monedas.id, input.monedaId),
    eq(monedas.empresaId, empresaId),
  ));
  if (!moneda) throw new Error("La moneda no pertenece a esta empresa.");

  const cuentaIds = [...new Set(input.lineas.map((l) => l.cuentaImputacionId))];
  const cuentasValidas = cuentaIds.length ? await tx.select({ id: planCuentas.id }).from(planCuentas).where(and(
    eq(planCuentas.empresaId, empresaId),
    eq(planCuentas.activa, true),
    eq(planCuentas.nivelImputable, true),
    inArray(planCuentas.id, cuentaIds),
  )) : [];
  if (cuentasValidas.length !== cuentaIds.length) {
    throw new Error("Una cuenta de imputación no pertenece a la empresa, está inactiva o no es imputable.");
  }

  const productoIds = [...new Set(input.lineas.map((l) => l.productoId).filter((x): x is string => !!x))];
  if (productoIds.length) {
    const validos = await tx.select({ id: productos.id }).from(productos).where(and(
      eq(productos.empresaId, empresaId),
      eq(productos.estado, "Activo"),
      eq(productos.esCompra, true),
      inArray(productos.id, productoIds),
    ));
    if (validos.length !== productoIds.length) throw new Error("Un producto no está habilitado para compra en esta empresa.");
  }

  const impuestoIds = [...new Set(input.lineas.map((l) => l.impuestoId).filter((x): x is string => !!x))];
  if (impuestoIds.length) {
    const validos = await tx.select({ id: impuestos.id, aplicaA: impuestos.aplicaA }).from(impuestos).where(and(
      eq(impuestos.empresaId, empresaId),
      eq(impuestos.activo, true),
      inArray(impuestos.id, impuestoIds),
    ));
    if (validos.length !== impuestoIds.length || validos.some((i) => i.aplicaA !== "Compra" && i.aplicaA !== "Ambos")) {
      throw new Error("Un impuesto no pertenece a esta empresa, está inactivo o no aplica a compras.");
    }
  }

  const categoriaIds = [...new Set(input.lineas.map((l) => l.categoriaContableId).filter((x): x is string => !!x))];
  if (categoriaIds.length) {
    const validas = await tx.select({ id: categoriasContables.id, aplicaA: categoriasContables.aplicaA }).from(categoriasContables).where(and(
      eq(categoriasContables.empresaId, empresaId),
      inArray(categoriasContables.id, categoriaIds),
    ));
    if (validas.length !== categoriaIds.length || validas.some((c) => c.aplicaA !== "Compra" && c.aplicaA !== "Ambos")) {
      throw new Error("Una categoría contable no pertenece a esta empresa o no aplica a compras.");
    }
  }

  const centroIds = [...new Set(input.lineas.map((l) => l.centroCostoId).filter((x): x is string => !!x))];
  if (centroIds.length) {
    const validos = await tx.select({ id: centrosCosto.id }).from(centrosCosto).where(and(
      eq(centrosCosto.empresaId, empresaId),
      eq(centrosCosto.estado, "Activo"),
      inArray(centrosCosto.id, centroIds),
    ));
    if (validos.length !== centroIds.length) throw new Error("Un centro de costo no pertenece a esta empresa o está inactivo.");
  }

  if (docTipo === "nota_credito" || docTipo === "nota_debito") {
    if (!input.documentoBaseId) throw new Error("La nota debe indicar la factura que corrige.");
    const [base] = await tx.select({
      docTipo: documentosCompra.docTipo,
      estado: documentosCompra.estado,
      terceroId: documentosCompra.terceroId,
      monedaId: documentosCompra.monedaId,
    }).from(documentosCompra).where(and(
      eq(documentosCompra.id, input.documentoBaseId),
      eq(documentosCompra.empresaId, empresaId),
    ));
    if (!base || base.docTipo !== "factura" || base.estado !== "contabilizado") {
      throw new Error("El documento de referencia debe ser una factura contabilizada de esta empresa.");
    }
    if (base.terceroId !== input.terceroId || base.monedaId !== input.monedaId) {
      throw new Error("La factura de referencia debe corresponder al mismo proveedor y moneda.");
    }
  }
}

/**
 * Totales de un documento de compra. Igual que ventas, pero el IVA de una línea con
 * `ivaRecuperable = "No Recuperable"` NO se separa: se suma al neto de la línea (irá a la
 * cuenta de imputación) y se acumula en `ivaNoRecuperable`. "Parcial" v1 = se trata como
 * "Total" (el prorrateo real queda para una iteración posterior).
 */
function calcularTotalesCompra(
  lineas: {
    cantidad: number;
    precioUnitario: number;
    descuentoLineaPct: number;
    esExento: boolean;
    impuestoId: string | null | undefined;
    ivaRecuperable: string | null | undefined;
  }[],
  tasas: Map<string, number>,
  decimales: number,
  descuentoGlobalPct = 0,
) {
  const gFactor = 1 - (descuentoGlobalPct || 0) / 100;
  let neto = 0;
  let exento = 0;
  let totalImp = 0;
  let ivaNoRecuperable = 0;
  const netoPorLinea: number[] = [];
  const impuestoPorLinea: number[] = [];
  for (const l of lineas) {
    const bruto = l.cantidad * l.precioUnitario * (1 - (l.descuentoLineaPct || 0) / 100);
    let netoLinea = redondear(bruto * gFactor, decimales);
    const impBase =
      l.esExento || !l.impuestoId
        ? 0
        : redondear((netoLinea * (tasas.get(l.impuestoId) ?? 0)) / 100, decimales);
    let mImp = impBase;
    if (impBase > 0 && l.ivaRecuperable === "No Recuperable") {
      // El IVA no recuperable engrosa el gasto y no genera fila de IVA.
      netoLinea = redondear(netoLinea + impBase, decimales);
      ivaNoRecuperable += impBase;
      mImp = 0;
    }
    if (l.esExento) exento += netoLinea;
    else neto += netoLinea;
    totalImp += mImp;
    netoPorLinea.push(netoLinea);
    impuestoPorLinea.push(mImp);
  }
  return {
    neto,
    exento,
    totalImp,
    ivaNoRecuperable,
    netoPorLinea,
    impuestoPorLinea,
    total: neto + exento + totalImp,
  };
}

/** Lo que queda por devolver de un artículo de una factura, separado por la cuenta de Existencias que lo cargó. */
type Devolvible = {
  cuentas: Map<string, { queda: number; almacenes: Set<string> }>;
  /** Almacén al que entró con la factura, para cuando la línea no elige otro. */
  almacenId: string | null;
};

/**
 * La cuenta con saldo suficiente: primero la del almacén que devuelve y, entre varias, la más
 * ajustada, para que una línea chica no le quite el lugar a una grande que venga después.
 */
function cuentaParaDevolver(d: Devolvible, almacenId: string, cantidad: number) {
  const conSaldo = [...d.cuentas].filter(([, c]) => c.queda >= cantidad).sort(([, a], [, b]) => a.queda - b.queda);
  return (conSaldo.find(([, c]) => c.almacenes.has(almacenId)) ?? conSaldo[0])?.[0];
}

/**
 * Mercadería de una factura de compra que todavía se puede devolver con una nota de crédito: lo que
 * entró a inventario con ella (vino de una entrada de mercadería) menos lo que otras notas
 * contabilizadas sacaron del stock.
 */
async function devolvibleDeFactura(tx: Tx, empresaId: string, facturaId: string, excluirDocId: string) {
  const deProductos = (condicion: SQL | undefined) => tx
    .select({
      productoId: documentosCompraLineas.productoId,
      cantidad: documentosCompraLineas.cantidad,
      cuentaId: documentosCompraLineas.cuentaImputacionId,
      almacenId: documentosCompraLineas.almacenId,
    })
    .from(documentosCompraLineas)
    .innerJoin(documentosCompra, eq(documentosCompra.id, documentosCompraLineas.documentoCompraId))
    .innerJoin(productos, eq(productos.id, documentosCompraLineas.productoId))
    .where(and(eq(documentosCompra.empresaId, empresaId), eq(productos.esInventario, true), condicion))
    .orderBy(asc(documentosCompraLineas.numeroLinea));
  // Un producto que pasó a controlar inventario después de la factura no entró con ella.
  const vinoDeUnaEntrada = sql`exists (
    select 1 from ${documentosCompraLineas} as origen
    join ${documentosCompra} as entrada on entrada.id = origen.documento_compra_id
    where origen.id = ${documentosCompraLineas.documentoBaseLineaId} and entrada.doc_tipo = 'entrada_mercaderia'
  )`;
  // Una nota que se contabilizó cuando el artículo no controlaba inventario no devolvió nada.
  const movioStock = sql`exists (
    select 1 from ${stockMovimientos} as movimiento
    where movimiento.origen_tabla = 'documentos_compra' and movimiento.origen_id = ${documentosCompra.id}
      and movimiento.producto_id = ${documentosCompraLineas.productoId}
  )`;
  const resultado = new Map<string, Devolvible>();
  for (const l of await deProductos(and(eq(documentosCompra.id, facturaId), vinoDeUnaEntrada))) {
    const previo = resultado.get(l.productoId!) ?? { cuentas: new Map(), almacenId: l.almacenId };
    const cuenta = previo.cuentas.get(l.cuentaId) ?? { queda: 0, almacenes: new Set<string>() };
    cuenta.queda = redondear(cuenta.queda + Number(l.cantidad), 6);
    if (l.almacenId) cuenta.almacenes.add(l.almacenId);
    previo.cuentas.set(l.cuentaId, cuenta);
    resultado.set(l.productoId!, previo);
  }
  const notas = await deProductos(and(
    eq(documentosCompra.documentoBaseId, facturaId),
    eq(documentosCompra.docTipo, "nota_credito"),
    eq(documentosCompra.estado, "contabilizado"),
    ne(documentosCompra.id, excluirDocId),
    movioStock,
  ));
  for (const l of notas) {
    // Una nota antigua pudo quedar con otra cuenta: igual descuenta las unidades que sacó.
    const d = resultado.get(l.productoId!);
    const cuenta = d?.cuentas.get(l.cuentaId) ?? [...(d?.cuentas.values() ?? [])].find((c) => c.queda >= Number(l.cantidad));
    if (cuenta) cuenta.queda = redondear(cuenta.queda - Number(l.cantidad), 6);
  }
  return resultado;
}

/** Saldo tributario disponible para notas de crédito de una factura de compra. */
async function saldoNotaCreditoDeFacturaCompra(
  tx: Tx,
  empresaId: string,
  facturaId: string,
  excluirDocId?: string,
) {
  const [factura] = await tx.select({
    montoTotal: documentosCompra.montoTotal,
    docTipo: documentosCompra.docTipo,
    estado: documentosCompra.estado,
  }).from(documentosCompra).where(and(
    eq(documentosCompra.id, facturaId),
    eq(documentosCompra.empresaId, empresaId),
  )).for("update");
  if (!factura || factura.docTipo !== "factura" || factura.estado !== "contabilizado") return null;
  const notas = await tx.select({ id: documentosCompra.id, total: documentosCompra.montoTotal })
    .from(documentosCompra).where(and(
      eq(documentosCompra.empresaId, empresaId),
      eq(documentosCompra.documentoBaseId, facturaId),
      eq(documentosCompra.docTipo, "nota_credito"),
      eq(documentosCompra.estado, "contabilizado"),
    ));
  const anticipos = await aplicacionesVigentes(tx, empresaId, "facturaId", [facturaId]);
  return Number(factura.montoTotal) - anticipos.reduce((total, a) => total + Number(a.monto), 0) - notas
    .filter((n) => n.id !== excluirDocId)
    .reduce((total, n) => total + Number(n.total), 0);
}
async function devolverReservaDocumentoBase(
  tx: Tx,
  empresaId: string,
  doc: typeof documentosCompra.$inferSelect,
) {
  if (!doc.documentoBaseId) return;

  const lineas = await tx
    .select({
      cantidad: documentosCompraLineas.cantidad,
      baseLineaId: documentosCompraLineas.documentoBaseLineaId,
    })
    .from(documentosCompraLineas)
    .where(eq(documentosCompraLineas.documentoCompraId, doc.id));

  const porLinea = new Map<string, number>();
  for (const linea of lineas) {
    if (!linea.baseLineaId) continue;
    porLinea.set(
      linea.baseLineaId,
      (porLinea.get(linea.baseLineaId) ?? 0) + Number(linea.cantidad),
    );
  }
  if (porLinea.size === 0) return;

  const ids = [...porLinea.keys()];
  const bases = await tx
    .select({ id: documentosCompraLineas.id })
    .from(documentosCompraLineas)
    .where(inArray(documentosCompraLineas.id, ids))
    .for("update");
  if (bases.length !== ids.length) {
    throw new Error("No se pudo devolver la reserva: falta una línea del documento base.");
  }

  for (const [lineaId, cantidad] of porLinea) {
    await tx
      .update(documentosCompraLineas)
      .set({
        cantidadPendiente: sql`${documentosCompraLineas.cantidadPendiente} + ${cantidad}`,
      })
      .where(eq(documentosCompraLineas.id, lineaId));
  }

  const [base] = await tx
    .select({ docTipo: documentosCompra.docTipo, estado: documentosCompra.estado })
    .from(documentosCompra)
    .where(and(
      eq(documentosCompra.id, doc.documentoBaseId),
      eq(documentosCompra.empresaId, empresaId),
    ))
    .for("update");
  if (base?.estado === "cerrado") {
    await tx
      .update(documentosCompra)
      .set({
        estado: base.docTipo === "pedido" ? "abierto" : "contabilizado",
        updatedAt: new Date(),
      })
      .where(and(
        eq(documentosCompra.id, doc.documentoBaseId),
        eq(documentosCompra.empresaId, empresaId),
      ));
  }
}


// ── Lecturas ─────────────────────────────────────────────────────────────────

export type FiltrosDocumentosCompra = {
  docTipo?: string;
  estado?: string;
  terceroId?: string;
  desde?: string;
  hasta?: string;
  q?: string;
};

function condicionesDocumentosCompra(empresaId: string, f: FiltrosDocumentosCompra) {
  const cond = [eq(documentosCompra.empresaId, empresaId)];
  if (f.docTipo) cond.push(eq(documentosCompra.docTipo, f.docTipo as never));
  if (f.estado) cond.push(eq(documentosCompra.estado, f.estado as never));
  if (f.terceroId) cond.push(eq(documentosCompra.terceroId, f.terceroId));
  if (f.desde) cond.push(gte(documentosCompra.fechaEmision, f.desde));
  if (f.hasta) cond.push(lte(documentosCompra.fechaEmision, f.hasta));
  if (f.q?.trim()) {
    const patron = `%${f.q.trim()}%`;
    const proveedores = db.select({ id: terceros.id }).from(terceros).where(and(
      eq(terceros.empresaId, empresaId),
      or(ilike(terceros.razonSocial, patron), ilike(terceros.rut, patron)),
    ));
    cond.push(or(
      ilike(documentosCompra.numeroInterno, patron),
      ilike(documentosCompra.folio, patron),
      inArray(documentosCompra.terceroId, proveedores),
    )!);
  }
  return cond;
}

export async function listarDocumentosCompra(empresaId: string, f: FiltrosDocumentosCompra = {}) {
  return db.select().from(documentosCompra)
    .where(and(...condicionesDocumentosCompra(empresaId, f)))
    .orderBy(desc(documentosCompra.fechaEmision), desc(documentosCompra.createdAt));
}

export async function listarDocumentosCompraPaginados(
  empresaId: string,
  f: FiltrosDocumentosCompra & { pagina?: number; porPagina?: number } = {},
) {
  const pagina = Math.max(1, Math.trunc(f.pagina ?? 1));
  const porPagina = Math.min(100, Math.max(10, Math.trunc(f.porPagina ?? 25)));
  const where = and(...condicionesDocumentosCompra(empresaId, f));
  const [[totalRow], documentos] = await Promise.all([
    db.select({ total: count() }).from(documentosCompra).where(where),
    db.select().from(documentosCompra).where(where)
      .orderBy(desc(documentosCompra.fechaEmision), desc(documentosCompra.createdAt))
      .limit(porPagina).offset((pagina - 1) * porPagina),
  ]);
  const total = Number(totalRow?.total ?? 0);
  return { documentos, total, pagina, porPagina, paginas: Math.max(1, Math.ceil(total / porPagina)) };
}

export async function obtenerDocumentoCompraConLineas(id: string, empresaId: string) {
  const [documento] = await db
    .select()
    .from(documentosCompra)
    .where(and(eq(documentosCompra.id, id), eq(documentosCompra.empresaId, empresaId)));
  if (!documento) return null;
  const lineas = await db
    .select()
    .from(documentosCompraLineas)
    .where(eq(documentosCompraLineas.documentoCompraId, id))
    .orderBy(asc(documentosCompraLineas.numeroLinea));
  let asiento = null;
  let reversa = null;
  if (documento.asientoId) {
    [asiento] = await db
      .select()
      .from(asientosContables)
      .where(eq(asientosContables.id, documento.asientoId));
  }
  if (documento.asientoReversaId) {
    [reversa] = await db.select().from(asientosContables).where(and(
      eq(asientosContables.id, documento.asientoReversaId),
      eq(asientosContables.empresaId, empresaId),
    ));
  }
  return { documento, lineas, asiento: asiento ?? null, reversa: reversa ?? null };
}

/** Pagos efectuados aplicados al documento, para trazabilidad desde la factura. */
export async function pagosDeDocumentoCompra(empresaId: string, documentoId: string) {
  return db.select({
    id: pagos.id,
    numeroInterno: pagos.numeroInterno,
    fechaPago: pagos.fechaPago,
    estado: pagos.estado,
    // Una fila por pago: suma lo aplicado en varias veces y lo reabierto por protestos.
      montoAplicado: sql<string>`sum(${pagosDocumentos.montoAplicado})`,
  }).from(pagosDocumentos)
    .innerJoin(pagos, eq(pagos.id, pagosDocumentos.pagoId))
    .where(and(eq(pagos.empresaId, empresaId), eq(pagosDocumentos.documentoCompraId, documentoId)))
    .groupBy(pagos.id)
    .orderBy(desc(pagos.fechaPago), desc(pagos.createdAt));
}

/** Notas de crédito y débito vinculadas a una factura de compra. */
export async function notasDeFacturaCompra(empresaId: string, facturaId: string) {
  return db.select({
    id: documentosCompra.id,
    docTipo: documentosCompra.docTipo,
    numeroInterno: documentosCompra.numeroInterno,
    folio: documentosCompra.folio,
    fechaEmision: documentosCompra.fechaEmision,
    montoTotal: documentosCompra.montoTotal,
    estado: documentosCompra.estado,
  }).from(documentosCompra).where(and(
    eq(documentosCompra.empresaId, empresaId),
    eq(documentosCompra.documentoBaseId, facturaId),
    or(eq(documentosCompra.docTipo, "nota_credito"), eq(documentosCompra.docTipo, "nota_debito")),
  )).orderBy(desc(documentosCompra.fechaEmision), desc(documentosCompra.createdAt));
}

/**
 * RUT del proveedor, código de tipo de documento SII y folio de un documento de
 * compra — lo que necesita el Web Service de Aceptación/Reclamo de DTE del SII
 * (`aceptarOReclamarDocumento`/`listarEventosDocumento`). `null` si el documento no
 * existe, o si le falta folio o tipo de documento (p. ej. un pedido interno sin DTE).
 */
export async function obtenerDatosSiiDocumentoCompra(
  documentoCompraId: string,
  empresaId: string,
): Promise<{ rutProveedor: string; codigoSiiDoc: string; folio: string } | null> {
  const [row] = await db
    .select({
      folio: documentosCompra.folio,
      rutProveedor: terceros.rut,
      codigoSiiDoc: tiposDocumento.codigoSii,
    })
    .from(documentosCompra)
    .innerJoin(terceros, eq(documentosCompra.terceroId, terceros.id))
    .innerJoin(tiposDocumento, eq(documentosCompra.tipoDocumentoId, tiposDocumento.id))
    .where(and(eq(documentosCompra.id, documentoCompraId), eq(documentosCompra.empresaId, empresaId)));
  if (!row || !row.folio) return null;
  return { rutProveedor: row.rutProveedor, codigoSiiDoc: row.codigoSiiDoc, folio: row.folio };
}

/**
 * Entradas de mercadería contabilizadas con saldo pendiente de facturar. El valor
 * pendiente es el saldo vivo de la cuenta GR-IR (conciliación).
 */
export async function listarEntradasPendientesFacturar(empresaId: string) {
  const rows = await db
    .select({
      id: documentosCompra.id,
      numeroInterno: documentosCompra.numeroInterno,
      fechaEmision: documentosCompra.fechaEmision,
      terceroId: documentosCompra.terceroId,
      cantidadPendiente: documentosCompraLineas.cantidadPendiente,
      cantidad: documentosCompraLineas.cantidad,
      montoNeto: documentosCompraLineas.montoNeto,
    })
    .from(documentosCompra)
    .innerJoin(
      documentosCompraLineas,
      eq(documentosCompraLineas.documentoCompraId, documentosCompra.id),
    )
    .where(
      and(
        eq(documentosCompra.empresaId, empresaId),
        eq(documentosCompra.docTipo, "entrada_mercaderia"),
        eq(documentosCompra.estado, "contabilizado"),
      ),
    )
    .orderBy(asc(documentosCompra.fechaEmision));

  const porDoc = new Map<
    string,
    { id: string; numeroInterno: string | null; fechaEmision: string; terceroId: string; valorPendiente: number }
  >();
  for (const r of rows) {
    const acc =
      porDoc.get(r.id) ??
      {
        id: r.id,
        numeroInterno: r.numeroInterno,
        fechaEmision: r.fechaEmision,
        terceroId: r.terceroId,
        valorPendiente: 0,
      };
    acc.valorPendiente += montoGrIrParaCantidad(
      Number(r.cantidad),
      Number(r.montoNeto),
      Number(r.cantidadPendiente),
    );
    porDoc.set(r.id, acc);
  }
  return [...porDoc.values()].filter((d) => d.valorPendiente > 0.000001);
}

/** Líneas con saldo pendiente de un pedido abierto (para el diálogo "Traer a factura"). */
export async function lineasPendientesDeDocumento(empresaId: string, documentoBaseId: string) {
  const [doc] = await db
    .select({ id: documentosCompra.id })
    .from(documentosCompra)
    .where(
      and(eq(documentosCompra.id, documentoBaseId), eq(documentosCompra.empresaId, empresaId)),
    );
  if (!doc) return [];
  return db
    .select()
    .from(documentosCompraLineas)
    .where(
      and(
        eq(documentosCompraLineas.documentoCompraId, documentoBaseId),
        gt(documentosCompraLineas.cantidadPendiente, "0"),
      ),
    )
    .orderBy(asc(documentosCompraLineas.numeroLinea));
}

// ── Alta / guardado ──────────────────────────────────────────────────────────

export async function crearDocumentoCompra(
  empresaId: string,
  input: CrearDocumentoCompraInput,
  ctx?: AuditoriaCtx,
) {
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    return crearDocumentoCompraTx(tx, empresaId, input, ctx);
  });
}

async function crearDocumentoCompraTx(
  tx: Tx,
  empresaId: string,
  input: CrearDocumentoCompraInput,
  ctx?: AuditoriaCtx,
) {
  if (input.docTipo === "anticipo") throw new Error("Los anticipos se crean desde la orden de compra.");
  if (input.docTipo === "din") throw new Error("La declaración de ingreso se registra desde Compras → Importaciones.");
  await validarTipoDocumentoCompra(tx, input.tipoDocumentoId, input.docTipo);
  const [tercero] = await tx
    .select({
      monedaId: terceros.monedaId,
      condicionPagoDias: terceros.condicionPagoDias,
      tipoTercero: terceros.tipoTercero,
      activo: terceros.activo,
      bloqueado: terceros.bloqueado,
    })
    .from(terceros)
    .where(and(eq(terceros.id, input.terceroId), eq(terceros.empresaId, empresaId)));
  if (!tercero) throw new Error("El proveedor no existe en esta empresa");
  if (tercero.tipoTercero !== "Proveedor") {
    throw new Error("El socio de negocio no es un proveedor");
  }
  if (!tercero.activo || tercero.bloqueado) throw new Error("El proveedor está inactivo o bloqueado");

  const [empresa] = await tx.select({ monedaFuncionalId: empresas.monedaFuncionalId })
    .from(empresas).where(eq(empresas.id, empresaId));
  const monedaPreferida = tercero.monedaId ?? empresa?.monedaFuncionalId;
  const [monedaEmpresa] = await tx
    .select({ id: monedas.id })
    .from(monedas)
    .where(and(
      eq(monedas.empresaId, empresaId),
      ...(monedaPreferida ? [eq(monedas.id, monedaPreferida)] : []),
    ))
    .orderBy(asc(monedas.codigo))
    .limit(1);
  if (!monedaEmpresa) throw new Error("La empresa no tiene una moneda funcional válida configurada.");

  await sembrarSeriesCompra(tx, empresaId);
  const numeroInterno = await siguienteCodigo(tx, empresaId, "compra", input.docTipo);
  const hoy = hoyEnChile();
  const tcHoy = monedaEmpresa.id !== empresa?.monedaFuncionalId
    ? await tipoCambioDelDia(tx, monedaEmpresa.id, hoy)
    : null;
  const [doc] = await tx
    .insert(documentosCompra)
    .values({
      empresaId,
      docTipo: input.docTipo,
      numeroInterno,
      tipoDocumentoId: input.docTipo === "pedido" ? null : input.tipoDocumentoId,
      terceroId: input.terceroId,
      fechaEmision: hoy,
      fechaContabilizacion: hoy,
      fechaVencimiento: sumarDiasISO(hoy, tercero.condicionPagoDias ?? 0),
      monedaId: monedaEmpresa.id,
      ...(tcHoy ? { tipoCambio: tcHoy.toString() } : {}),
      condicionPagoDias: tercero.condicionPagoDias,
      documentoBaseId: input.documentoBaseId ?? null,
      usuarioCreacionId: ctx?.usuarioId ?? null,
    })
    .returning();
  if (!doc) throw new Error("No se pudo crear el documento");
  if (ctx) {
    await registrarAuditoria(tx, {
      empresaId,
      ctx,
      tabla: "documentos_compra",
      registroId: doc.id,
      etiqueta: etiquetaDoc(doc),
      accion: "crear",
      despues: doc,
    });
  }
  return doc;
}

async function guardarDocumentoCompraTx(
  tx: Tx,
  id: string,
  empresaId: string,
  input: GuardarDocumentoCompraInput,
  ctx?: AuditoriaCtx,
) {
    const [antes] = await tx
      .select()
      .from(documentosCompra)
      .where(and(eq(documentosCompra.id, id), eq(documentosCompra.empresaId, empresaId)))
      .for("update");
    if (!antes) throw new Error("El documento no existe en esta empresa");
    if (antes.estado !== "borrador") {
      throw new Error("Solo se puede editar un documento en borrador");
    }
    await validarMaestrosDocumentoCompra(tx, empresaId, antes.docTipo, input);
    if (input.modalidad === "Servicio" && antes.docTipo === "entrada_mercaderia") {
      throw new Error("Una entrada de mercadería no puede ser de tipo Servicio");
    }
    const esDerivadoLogistico =
      !!antes.documentoBaseId &&
      antes.docTipo !== "nota_credito" &&
      antes.docTipo !== "nota_debito";
    if (esDerivadoLogistico) {
      if (input.terceroId !== antes.terceroId || input.monedaId !== antes.monedaId) {
        throw new Error("Un documento derivado debe conservar el proveedor y la moneda del origen.");
      }
      if (input.modalidad !== antes.modalidad) {
        throw new Error("Un documento derivado debe conservar la modalidad del origen.");
      }
    }

    const [moneda] = await tx
      .select({ decimales: monedas.decimales })
      .from(monedas)
      .where(and(eq(monedas.id, input.monedaId), eq(monedas.empresaId, empresaId)));
    if (!moneda) throw new Error("La moneda no pertenece a esta empresa");
    const [empresa] = await tx
      .select({ monedaFuncionalId: empresas.monedaFuncionalId })
      .from(empresas)
      .where(eq(empresas.id, empresaId));
    if (empresa?.monedaFuncionalId === input.monedaId && Math.abs(input.tipoCambio - 1) > 0.000001) {
      throw new Error("El tipo de cambio de un documento en moneda funcional debe ser 1.");
    }
    let tipoCambio = input.tipoCambio;
    // Sin tasa indicada se usa la registrada para la fecha, si existe.
    if (empresa?.monedaFuncionalId !== input.monedaId && !tipoCambioValido(tipoCambio)) {
      tipoCambio = (await tipoCambioDelDia(tx, input.monedaId, input.fechaContabilizacion)) ?? tipoCambio;
    }
    // Una nota de crédito en moneda extranjera revierte la factura a la misma tasa.
    if (antes.docTipo === "nota_credito" && input.documentoBaseId && empresa?.monedaFuncionalId !== input.monedaId) {
      const [factura] = await tx
        .select({ tc: documentosCompra.tipoCambio })
        .from(documentosCompra)
        .where(and(eq(documentosCompra.id, input.documentoBaseId), eq(documentosCompra.empresaId, empresaId)));
      if (factura) tipoCambio = Number(factura.tc);
    }

    const idsImp = input.lineas.map((l) => l.impuestoId).filter((x): x is string => !!x);
    const tasas = new Map<string, number>();
    if (idsImp.length) {
      const rows = await tx
        .select({ id: impuestos.id, tasa: impuestos.tasa })
        .from(impuestos)
        .where(and(eq(impuestos.empresaId, empresaId), inArray(impuestos.id, idsImp)));
      for (const r of rows) tasas.set(r.id, Number(r.tasa));
    }

    const calc = calcularTotalesCompra(
      input.lineas.map((l) => ({
        cantidad: l.cantidad,
        precioUnitario: l.precioUnitario,
        descuentoLineaPct: l.descuentoLineaPct ?? 0,
        esExento: l.esExento,
        impuestoId: l.impuestoId,
        ivaRecuperable: l.ivaRecuperable,
      })),
      tasas,
      moneda.decimales,
      input.descuentoGlobalPct ?? 0,
    );
    const { neto, exento, totalImp, ivaNoRecuperable } = calc;
    if (calc.total <= 0) throw new Error("El total del documento debe ser mayor a 0.");
    if (antes.docTipo === "nota_credito" && input.documentoBaseId) {
      const saldo = await saldoNotaCreditoDeFacturaCompra(tx, empresaId, input.documentoBaseId, id);
      if (saldo != null && calc.total > saldo + (await holguraDe(tx, input.monedaId))) {
        throw new Error(`La nota de crédito ($${pesos(calc.total)}) supera el saldo disponible de la factura ($${pesos(saldo)}).`);
      }
    }
    const llevaPendiente =
      antes.docTipo === "pedido" || antes.docTipo === "entrada_mercaderia";

    // Si el documento viene de otro (pedido / recepción), las líneas conservan su
    // trazabilidad y su saldo pendiente; solo se editan importes/fechas y no se puede
    // agregar/quitar líneas.
    let previas: (typeof documentosCompraLineas.$inferSelect)[] = [];
    if (esDerivadoLogistico) {
      previas = await tx
        .select()
        .from(documentosCompraLineas)
        .where(eq(documentosCompraLineas.documentoCompraId, id))
        .orderBy(asc(documentosCompraLineas.numeroLinea));
      if (previas.length !== input.lineas.length) {
        throw new Error(
          "Este documento se generó desde otro: no se pueden agregar ni quitar líneas.",
        );
      }
      previas.forEach((previa, i) => {
        if (!previa.documentoBaseLineaId) {
          throw new Error("Una línea derivada perdió su referencia al documento de origen.");
        }
        if (Math.abs(Number(previa.cantidad) - input.lineas[i]!.cantidad) > 0.000001) {
          throw new Error(
            `La cantidad de la línea ${i + 1} proviene del documento base y no se puede modificar.`,
          );
        }
      });

    }

    const devolvible = antes.docTipo === "nota_credito" && input.documentoBaseId && input.modalidad !== "Servicio"
      ? await devolvibleDeFactura(tx, empresaId, input.documentoBaseId, id)
      : null;
    const deLaFactura = (productoId: string | null | undefined) => (productoId ? devolvible?.get(productoId) : undefined);

    /** La cuenta que se propone en la nota: la del almacén elegido. */
    const cuentaDelBorrador = (l: (typeof input.lineas)[number]) => {
      const d = deLaFactura(l.productoId);
      return d && (cuentaParaDevolver(d, l.almacenId ?? d.almacenId ?? "", l.cantidad) ?? d.cuentas.keys().next().value);
    };

    const lineasCalc = input.lineas.map((l, i) => ({
      documentoCompraId: id,
      numeroLinea: i,
      glosa: l.glosa ?? null,
      productoId:
        input.modalidad === "Servicio" ? null : (previas[i]?.productoId ?? l.productoId ?? null),
      almacenId: input.modalidad === "Servicio" ? null : (l.almacenId ?? previas[i]?.almacenId ?? deLaFactura(l.productoId)?.almacenId ?? null),
      // La cuenta definitiva de una devolución se fija al contabilizar, según lo que quede en cada una.
      cuentaImputacionId: previas[i]?.cuentaImputacionId ?? cuentaDelBorrador(l) ?? l.cuentaImputacionId,
      categoriaContableId: previas[i]?.categoriaContableId ?? l.categoriaContableId ?? null,
      centroCostoId: previas[i]?.centroCostoId ?? l.centroCostoId ?? null,
      impuestoId: l.impuestoId ?? null,
      cantidad: l.cantidad.toString(),
      precioUnitario: l.precioUnitario.toString(),
      descuentoLineaPct: (l.descuentoLineaPct ?? 0).toString(),
      montoNeto: calc.netoPorLinea[i]!.toString(),
      esExento: l.esExento,
      montoImpuesto: calc.impuestoPorLinea[i]!.toString(),
      ivaRecuperable: l.ivaRecuperable ?? null,
      cantidadPendiente: previas[i]
        ? previas[i]!.cantidadPendiente
        : llevaPendiente
          ? l.cantidad.toString()
          : "0",
      documentoBaseLineaId: previas[i]?.documentoBaseLineaId ?? null,
    }));

    await tx
      .delete(documentosCompraLineas)
      .where(eq(documentosCompraLineas.documentoCompraId, id));
    await tx.insert(documentosCompraLineas).values(lineasCalc);

    if (input.anticipos?.length && antes.docTipo !== "factura") {
      throw new Error("Los anticipos solo se descuentan en una factura.");
    }
    if (input.anticipos !== undefined) {
      await tx.delete(compraAnticiposAplicaciones).where(eq(compraAnticiposAplicaciones.facturaId, id));
      if (input.anticipos.length) {
        const propios = await tx
          .select({ id: documentosCompra.id })
          .from(documentosCompra)
          .where(and(
            eq(documentosCompra.empresaId, empresaId),
            eq(documentosCompra.docTipo, "anticipo"),
            inArray(documentosCompra.id, input.anticipos.map((a) => a.anticipoId)),
          ));
        if (propios.length !== input.anticipos.length) throw new Error("Un anticipo no pertenece a esta empresa.");
        await tx.insert(compraAnticiposAplicaciones).values(
          input.anticipos.map((a) => ({ facturaId: id, anticipoId: a.anticipoId, monto: a.monto.toString() })),
        );
      }
    }

    const [doc] = await tx
      .update(documentosCompra)
      .set({
        modalidad: input.modalidad,
        terceroId: input.terceroId,
        tipoDocumentoId: antes.docTipo === "pedido" ? null : input.tipoDocumentoId,
        folio: antes.docTipo === "pedido" ? null : input.folio || null,
        fechaEmision: input.fechaEmision,
        fechaVencimiento: input.fechaVencimiento,
        fechaContabilizacion: input.fechaContabilizacion,
        numAtCard: input.numAtCard || null,
        monedaId: input.monedaId,
        tipoCambio: tipoCambio.toString(),
        descuentoGlobalPct: (input.descuentoGlobalPct ?? 0).toString(),
        condicionPagoDias: input.condicionPagoDias ?? null,
        glosa: input.glosa || null,
        documentoBaseId:
          antes.docTipo === "nota_credito" || antes.docTipo === "nota_debito"
            ? (input.documentoBaseId ?? null)
            : antes.documentoBaseId,
        montoNeto: neto.toString(),
        montoExento: exento.toString(),
        montoImpuesto: totalImp.toString(),
        montoIvaNoRecuperable: ivaNoRecuperable.toString(),
        montoTotal: (neto + exento + totalImp).toString(),
        updatedAt: new Date(),
      })
      .where(and(eq(documentosCompra.id, id), eq(documentosCompra.empresaId, empresaId)))
      .returning();
    if (!doc) throw new Error("No se pudo guardar el documento");

    if (ctx) {
      await registrarAuditoria(tx, {
        empresaId,
        ctx,
        tabla: "documentos_compra",
        registroId: doc.id,
        etiqueta: etiquetaDoc(doc),
        accion: "editar",
        antes,
        despues: doc,
      });
    }
    return doc;
}

export async function guardarDocumentoCompra(
  id: string,
  empresaId: string,
  input: GuardarDocumentoCompraInput,
  ctx?: AuditoriaCtx,
) {
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    return guardarDocumentoCompraTx(tx, id, empresaId, input, ctx);
  });
}

// ── Pedido: abrir / traer / cerrar ───────────────────────────────────────────

export async function abrirPedidoCompra(id: string, empresaId: string, ctx?: AuditoriaCtx) {
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    return abrirPedidoCompraTx(tx, id, empresaId, ctx);
  });
}

async function abrirPedidoCompraTx(tx: Tx, id: string, empresaId: string, ctx?: AuditoriaCtx) {
  const [doc] = await tx
    .select()
    .from(documentosCompra)
    .where(and(eq(documentosCompra.id, id), eq(documentosCompra.empresaId, empresaId)))
    .for("update");
  if (!doc) throw new Error("El documento no existe en esta empresa");
  if (doc.docTipo !== "pedido") throw new Error("Solo se abren pedidos de compra");
  if (doc.estado !== "borrador") throw new Error("El pedido ya no está en borrador");

  const lineas = await tx
    .select({ id: documentosCompraLineas.id, cantidad: documentosCompraLineas.cantidad })
    .from(documentosCompraLineas)
    .where(eq(documentosCompraLineas.documentoCompraId, id));
  if (lineas.length === 0) throw new Error("El pedido no tiene líneas");
  for (const l of lineas) {
    await tx
      .update(documentosCompraLineas)
      .set({ cantidadPendiente: l.cantidad })
      .where(eq(documentosCompraLineas.id, l.id));
  }

  const [act] = await tx
    .update(documentosCompra)
    .set({ estado: "abierto", updatedAt: new Date() })
    .where(eq(documentosCompra.id, id))
    .returning();
  if (ctx) {
    await registrarAuditoria(tx, {
      empresaId,
      ctx,
      tabla: "documentos_compra",
      registroId: id,
      etiqueta: etiquetaDoc(doc),
      accion: "cambio_estado",
      antes: { estado: "borrador" },
      despues: { estado: "abierto" },
    });
  }
  return act!;
}

export async function traerDesdeDocumento(
  empresaId: string,
  input: TraerDesdeDocumentoInput,
  ctx?: AuditoriaCtx,
) {
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    const [base] = await tx
      .select()
      .from(documentosCompra)
      .where(
        and(
          eq(documentosCompra.id, input.documentoBaseId),
          eq(documentosCompra.empresaId, empresaId),
        ),
      )
      .for("update");
    if (!base) throw new Error("El documento base no existe en esta empresa");
    // Un pedido abierto se recibe/factura; una entrada de mercadería contabilizada se factura.
    const baseValida =
      (base.docTipo === "pedido" && base.estado === "abierto") ||
      (base.docTipo === "entrada_mercaderia" && base.estado === "contabilizado");
    if (!baseValida) {
      throw new Error("El documento base no está disponible para traer líneas");
    }
    if (!destinoDesdeDocumentoPermitido(base.docTipo, input.docTipoDestino)) {
      throw new Error(
        `No se puede crear ${input.docTipoDestino} desde ${base.docTipo}.`,
      );
    }
    if (input.docTipoDestino === "factura") {
      await validarTipoDocumentoCompra(tx, input.tipoDocumentoId, "factura");
    }
    const baseLineas = await tx
      .select()
      .from(documentosCompraLineas)
      .where(eq(documentosCompraLineas.documentoCompraId, base.id))
      .orderBy(asc(documentosCompraLineas.numeroLinea))
      .for("update");
    const porId = new Map(baseLineas.map((l) => [l.id, l]));

    const seleccion = input.lineas.map((s) => {
      const bl = porId.get(s.lineaBaseId);
      if (!bl) throw new Error("Una línea seleccionada no pertenece al documento base");
      const pendiente = Number(bl.cantidadPendiente);
      if (s.cantidad > pendiente + 0.000001) {
        throw new Error(
          `La cantidad (${s.cantidad}) supera el saldo pendiente (${pendiente}) de la línea ${bl.numeroLinea + 1}`,
        );
      }
      return { bl, cantidad: s.cantidad };
    });
    const idsSeleccionados = input.lineas.map((l) => l.lineaBaseId);
    if (new Set(idsSeleccionados).size !== idsSeleccionados.length) {
      throw new Error("No se puede seleccionar dos veces la misma línea.");
    }

    const productoIds = [
      ...new Set(seleccion.map(({ bl }) => bl.productoId).filter((id): id is string => !!id)),
    ];
    const productosSeleccionados = productoIds.length
      ? await tx
          .select({
            id: productos.id,
            codigo: productos.codigo,
            estado: productos.estado,
            esCompra: productos.esCompra,
            esInventario: productos.esInventario,
          })
          .from(productos)
          .where(and(
            eq(productos.empresaId, empresaId),
            inArray(productos.id, productoIds),
          ))
      : [];
    const productoPorId = new Map(productosSeleccionados.map((p) => [p.id, p]));

    for (const { bl } of seleccion) {
      const producto = bl.productoId ? productoPorId.get(bl.productoId) : undefined;
      if (input.docTipoDestino === "entrada_mercaderia") {
        if (!producto || producto.estado !== "Activo" || !producto.esCompra || !producto.esInventario) {
          throw new Error(
            `La línea ${bl.numeroLinea + 1} no corresponde a un producto de inventario activo y comprable.`,
          );
        }
      }
      if (
        base.docTipo === "pedido" &&
        input.docTipoDestino === "factura" &&
        producto?.esInventario
      ) {
        throw new Error(
          `El artículo ${producto.codigo} es de inventario: crea primero una Entrada de Mercadería.`,
        );
      }
    }


    // Cabecera del documento destino, heredando datos comerciales del base.
    await sembrarSeriesCompra(tx, empresaId);
    const numeroInterno = await siguienteCodigo(tx, empresaId, "compra", input.docTipoDestino);
    const hoy = hoyEnChile();
    const moneda = await contextoMoneda(tx, empresaId, base.monedaId);
    const tcHoy = moneda.extranjera ? await tipoCambioDelDia(tx, base.monedaId, hoy) : null;
    const [nuevo] = await tx
      .insert(documentosCompra)
      .values({
        empresaId,
        docTipo: input.docTipoDestino,
        modalidad: base.modalidad,
        numeroInterno,
        tipoDocumentoId: input.docTipoDestino === "factura" ? input.tipoDocumentoId : null,
        terceroId: base.terceroId,
        fechaEmision: hoy,
        fechaContabilizacion: hoy,
        fechaVencimiento: sumarDiasISO(hoy, base.condicionPagoDias ?? 0),
        monedaId: base.monedaId,
        tipoCambio: tcHoy?.toString() ?? base.tipoCambio,
        descuentoGlobalPct: base.descuentoGlobalPct,
        condicionPagoDias: base.condicionPagoDias,
        documentoBaseId: base.id,
        carpetaId: base.carpetaId,
        usuarioCreacionId: ctx?.usuarioId ?? null,
      })
      .returning();
    if (!nuevo) throw new Error("No se pudo crear el documento");

    // Pedido y entrada de mercadería llevan saldo pendiente aguas abajo.
    const llevaPendiente = input.docTipoDestino === "entrada_mercaderia";
    let i = 0;
    for (const { bl, cantidad } of seleccion) {
      await tx.insert(documentosCompraLineas).values({
        documentoCompraId: nuevo.id,
        numeroLinea: i++,
        glosa: bl.glosa,
        productoId: bl.productoId,
        almacenId: bl.almacenId,
        cuentaImputacionId: bl.cuentaImputacionId,
        categoriaContableId: bl.categoriaContableId,
        centroCostoId: bl.centroCostoId,
        impuestoId: bl.impuestoId,
        cantidad: cantidad.toString(),
        precioUnitario: bl.precioUnitario,
        descuentoLineaPct: bl.descuentoLineaPct,
        montoNeto: "0",
        esExento: bl.esExento,
        montoImpuesto: "0",
        ivaRecuperable: bl.ivaRecuperable,
        cantidadPendiente: llevaPendiente ? cantidad.toString() : "0",
        documentoBaseLineaId: bl.id,
      });
      // Descuenta el saldo pendiente de la línea base.
      await tx
        .update(documentosCompraLineas)
        .set({
          cantidadPendiente: sql`${documentosCompraLineas.cantidadPendiente} - ${cantidad}`,
        })
        .where(eq(documentosCompraLineas.id, bl.id));
    }

    // Recalcula totales del nuevo documento con sus líneas ya insertadas.
    await recalcularTotales(tx, empresaId, nuevo.id);

    // ¿El documento base quedó sin pendiente? → cerrarlo.
    const restantes = await tx
      .select({ pend: documentosCompraLineas.cantidadPendiente })
      .from(documentosCompraLineas)
      .where(eq(documentosCompraLineas.documentoCompraId, base.id));
    const totalPend = restantes.reduce((a, r) => a + Number(r.pend), 0);
    if (totalPend <= 0.000001) {
      await tx
        .update(documentosCompra)
        .set({ estado: "cerrado", updatedAt: new Date() })
        .where(eq(documentosCompra.id, base.id));
    }

    if (ctx) {
      await registrarAuditoria(tx, {
        empresaId,
        ctx,
        tabla: "documentos_compra",
        registroId: nuevo.id,
        etiqueta: etiquetaDoc(nuevo),
        accion: "crear",
        despues: { ...nuevo, documentoBaseId: base.id },
      });
    }
    return nuevo;
  });
}

/** Recalcula montos de cabecera/líneas de un documento (tras un "traer" o edición interna). */
async function recalcularTotales(tx: Tx, empresaId: string, docId: string) {
  const [doc] = await tx
    .select()
    .from(documentosCompra)
    .where(eq(documentosCompra.id, docId));
  if (!doc) return;
  const lineas = await tx
    .select()
    .from(documentosCompraLineas)
    .where(eq(documentosCompraLineas.documentoCompraId, docId))
    .orderBy(asc(documentosCompraLineas.numeroLinea));
  const [moneda] = await tx
    .select({ decimales: monedas.decimales })
    .from(monedas)
    .where(eq(monedas.id, doc.monedaId));
  const idsImp = lineas.map((l) => l.impuestoId).filter((x): x is string => !!x);
  const tasas = new Map<string, number>();
  if (idsImp.length) {
    const rows = await tx
      .select({ id: impuestos.id, tasa: impuestos.tasa })
      .from(impuestos)
      .where(and(eq(impuestos.empresaId, empresaId), inArray(impuestos.id, idsImp)));
    for (const r of rows) tasas.set(r.id, Number(r.tasa));
  }
  const calc = calcularTotalesCompra(
    lineas.map((l) => ({
      cantidad: Number(l.cantidad),
      precioUnitario: Number(l.precioUnitario),
      descuentoLineaPct: Number(l.descuentoLineaPct),
      esExento: l.esExento,
      impuestoId: l.impuestoId,
      ivaRecuperable: l.ivaRecuperable,
    })),
    tasas,
    moneda?.decimales ?? 0,
    Number(doc.descuentoGlobalPct),
  );
  for (let i = 0; i < lineas.length; i++) {
    await tx
      .update(documentosCompraLineas)
      .set({
        montoNeto: calc.netoPorLinea[i]!.toString(),
        montoImpuesto: calc.impuestoPorLinea[i]!.toString(),
      })
      .where(eq(documentosCompraLineas.id, lineas[i]!.id));
  }
  await tx
    .update(documentosCompra)
    .set({
      montoNeto: calc.neto.toString(),
      montoExento: calc.exento.toString(),
      montoImpuesto: calc.totalImp.toString(),
      montoIvaNoRecuperable: calc.ivaNoRecuperable.toString(),
      montoTotal: calc.total.toString(),
      updatedAt: new Date(),
    })
    .where(eq(documentosCompra.id, docId));
}

export async function cerrarPedidoCompra(
  id: string,
  empresaId: string,
  opts: { forzar?: boolean } = {},
  ctx?: AuditoriaCtx,
) {
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    const [doc] = await tx
      .select()
      .from(documentosCompra)
      .where(and(eq(documentosCompra.id, id), eq(documentosCompra.empresaId, empresaId)))
      .for("update");
    if (!doc) throw new Error("El documento no existe en esta empresa");
    if (doc.docTipo !== "pedido") throw new Error("Solo se cierran pedidos de compra");
    if (doc.estado !== "abierto") throw new Error("El pedido no está abierto");

    if (!opts.forzar) {
      const lineas = await tx
        .select({ pend: documentosCompraLineas.cantidadPendiente })
        .from(documentosCompraLineas)
        .where(eq(documentosCompraLineas.documentoCompraId, id));
      const totalPend = lineas.reduce((a, r) => a + Number(r.pend), 0);
      if (totalPend > 0.000001) {
        throw new Error("El pedido tiene cantidades pendientes; ciérralo forzando el cierre.");
      }
    }

    const [act] = await tx
      .update(documentosCompra)
      .set({ estado: "cerrado", updatedAt: new Date() })
      .where(eq(documentosCompra.id, id))
      .returning();
    if (ctx) {
      await registrarAuditoria(tx, {
        empresaId,
        ctx,
        tabla: "documentos_compra",
        registroId: id,
        etiqueta: etiquetaDoc(doc),
        accion: "cambio_estado",
        antes: { estado: "abierto" },
        despues: { estado: "cerrado" },
      });
    }
    return act!;
  });
}

// ── Contabilización ──────────────────────────────────────────────────────────

type FilaAsiento = FilaConMoneda;

type AsientoCompraConstruido = {
  doc: typeof documentosCompra.$inferSelect;
  fechaContab: string;
  glosaCabecera: string;
  filas: FilaAsiento[];
  errores: string[];
  totalDebe: number;
  totalHaber: number;
  cuadra: boolean;
  /** Mercadería que una nota de crédito devuelve al proveedor, con el costo al que sale. */
  devoluciones?: { lineaId: string; cuentaId: string; productoId: string; almacenId: string; cantidad: number; costo: number }[];
  /** Montos funcionales de los anticipos descontados, para guardarlos al contabilizar. */
  aplicaciones?: { id: string; proveedor: number; anticipo: number }[];
};

/** Las cuentas de Existencias: las de los grupos, la general y las que ya recibieron mercadería. */
async function cuentasDeInventarioDeLaEmpresa(tx: Tx, empresaId: string) {
  const grupos = await tx
    .select({ cuentaId: productosGrupos.cuentaInventarioDefaultId })
    .from(productosGrupos)
    .where(eq(productosGrupos.empresaId, empresaId));
  const general = await resolverCuentaGeneral(tx, empresaId, "compra", "inventario");
  // Un grupo que cambió de cuenta deja mercadería cargada en la anterior.
  const recibidas = await tx
    .selectDistinct({ cuentaId: documentosCompraLineas.cuentaImputacionId })
    .from(documentosCompraLineas)
    .innerJoin(documentosCompra, eq(documentosCompra.id, documentosCompraLineas.documentoCompraId))
    .innerJoin(productos, eq(productos.id, documentosCompraLineas.productoId))
    .where(and(
      eq(documentosCompra.empresaId, empresaId),
      eq(documentosCompra.docTipo, "entrada_mercaderia"),
      ne(documentosCompra.estado, "borrador"),
      eq(productos.esInventario, true),
    ));
  return new Set([...grupos, ...recibidas].map((f) => f.cuentaId).concat(general).filter((x): x is string => !!x));
}

/**
 * Arma (sin escribir) el asiento de una factura / NC / ND de compra, acumulando problemas
 * en `errores`. Gasto consolidado por (cuenta, centro); IVA Crédito por cuenta; cuenta
 * puente del proveedor por el total.
 */
async function construirAsientoCompra(
  tx: Tx,
  empresaId: string,
  docId: string,
): Promise<AsientoCompraConstruido> {
  const errores: string[] = [];
  const [doc] = await tx
    .select()
    .from(documentosCompra)
    .where(and(eq(documentosCompra.id, docId), eq(documentosCompra.empresaId, empresaId)));
  if (!doc) throw new Error("El documento no existe");
  if (!ES_FACTURA_COMPRA.has(doc.docTipo)) {
    throw new Error("Este tipo de documento no genera asiento de factura");
  }

  const fechaContab = doc.fechaContabilizacion ?? doc.fechaEmision;
  const periodo = await periodoDe(empresaId, fechaContab, tx);
  if (!periodo) {
    errores.push("No hay un periodo contable para la fecha de contabilización. Genera el ejercicio.");
  } else if (PERIODO_BLOQUEA_COMPRA.has(periodo.estado)) {
    errores.push(
      `El periodo ${periodo.anio}-${String(periodo.mes).padStart(2, "0")} está bloqueado para compras.`,
    );
  }

  const moneda = await contextoMoneda(tx, empresaId, doc.monedaId);
  const tc = Number(doc.tipoCambio);
  if (moneda.extranjera && !tipoCambioValido(tc)) errores.push(FALTA_TIPO_CAMBIO);

  const lineas = await tx
    .select()
    .from(documentosCompraLineas)
    .where(eq(documentosCompraLineas.documentoCompraId, docId))
    .orderBy(asc(documentosCompraLineas.numeroLinea));
  if (lineas.length === 0) errores.push("El documento no tiene líneas.");

  // ¿De qué documento viene cada línea? Las que vienen de una Entrada de Mercadería
  // cargan contra GR-IR (el stock/costo ya se movió allí).
  const baseLineaIds = [
    ...new Set(lineas.map((l) => l.documentoBaseLineaId).filter((x): x is string => !!x)),
  ];
  const basePorId = new Map<
    string,
    {
      docTipo: DocumentoCompraTipo;
      cantidad: number;
      montoNeto: number;
      productoId: string | null;
      tipoCambio: number;
    }
  >();
  if (baseLineaIds.length) {
    const bases = await tx
      .select({
        lineaId: documentosCompraLineas.id,
        docTipo: documentosCompra.docTipo,
        cantidad: documentosCompraLineas.cantidad,
        montoNeto: documentosCompraLineas.montoNeto,
        productoId: documentosCompraLineas.productoId,
        tipoCambio: documentosCompra.tipoCambio,
      })
      .from(documentosCompraLineas)
      .innerJoin(
        documentosCompra,
        eq(documentosCompraLineas.documentoCompraId, documentosCompra.id),
      )
      .where(and(
        eq(documentosCompra.empresaId, empresaId),
        inArray(documentosCompraLineas.id, baseLineaIds),
      ));
    for (const b of bases) {
      basePorId.set(b.lineaId, {
        docTipo: b.docTipo,
        cantidad: Number(b.cantidad),
        montoNeto: Number(b.montoNeto),
        productoId: b.productoId,
        tipoCambio: Number(b.tipoCambio),
      });
    }
  }
  const lineaEsDesdeGrpo = (l: (typeof lineas)[number]) =>
    !!l.documentoBaseLineaId &&
    basePorId.get(l.documentoBaseLineaId)?.docTipo === "entrada_mercaderia";

  const necesitaGrIr = lineas.some(lineaEsDesdeGrpo);
  const cuentaGrIr = necesitaGrIr
    ? await resolverCuentaGeneral(tx, empresaId, "compra", "gr_ir")
    : null;
  if (necesitaGrIr && !cuentaGrIr) {
    errores.push("Configura la cuenta puente GR-IR en Determinación de cuentas.");
  }

  // RN-A: una línea de producto de inventario que NO viene de un GRPO se rechaza
  // (las compras de inventario pasan por una Entrada de Mercadería).
  const idsProd = [...new Set(lineas.map((l) => l.productoId).filter((x): x is string => !!x))];
  const prods = idsProd.length
    ? await tx
        .select({
          id: productos.id,
          esInventario: productos.esInventario,
          esCompra: productos.esCompra,
          codigo: productos.codigo,
          cuentaDiferenciaPrecioId: productosGrupos.cuentaDiferenciaPrecioDefaultId,
        })
        .from(productos)
        .innerJoin(productosGrupos, eq(productos.grupoId, productosGrupos.id))
        .where(and(
          eq(productos.empresaId, empresaId),
          eq(productosGrupos.empresaId, empresaId),
          inArray(productos.id, idsProd),
        ))
    : [];
  const productoPorId = new Map(prods.map((p) => [p.id, p]));
  for (const l of lineas) {
    if (!l.productoId) continue;
    const producto = productoPorId.get(l.productoId);
    const cod = producto?.codigo ?? "";
    if (!producto?.esCompra) {
      errores.push(`El artículo ${cod} no está habilitado para compra.`);
    }
    // Una nota de crédito devuelve mercadería: se controla más abajo contra su factura.
    if (producto?.esInventario && !lineaEsDesdeGrpo(l) && doc.docTipo !== "nota_credito") {
      errores.push(
        `El artículo ${cod} es de inventario: usa una Entrada de Mercadería y luego "Traer a factura".`,
      );
    }
  }

  const [empresa] = await tx
    .select({ monedaFuncionalId: empresas.monedaFuncionalId })
    .from(empresas)
    .where(eq(empresas.id, empresaId));

  const [tercero] = await tx.select().from(terceros).where(and(
    eq(terceros.id, doc.terceroId),
    eq(terceros.empresaId, empresaId),
  ));
  // Cuenta puente: 1) del proveedor, 2) de su grupo de socios de negocio, 3) fallback
  // GENERAL de "Determinación de cuentas".
  const grupoTercero = tercero?.grupoId
    ? (await tx.select().from(tercerosGrupos).where(and(
        eq(tercerosGrupos.id, tercero.grupoId),
        eq(tercerosGrupos.empresaId, empresaId),
      )))[0]
    : undefined;
  // Una nota de crédito rebaja la cuenta donde quedó su factura.
  const deLaFactura = doc.docTipo === "nota_credito" && doc.documentoBaseId
    ? (await cuentasDeControl(tx, "compra", [doc.documentoBaseId])).get(doc.documentoBaseId)?.[0]
    : undefined;
  const cuentaPuente =
    deLaFactura ??
    tercero?.cuentaContableAsociadaId ??
    grupoTercero?.cuentaContableAsociadaId ??
    (await resolverCuentaGeneral(tx, empresaId, "compra", "cuenta_por_pagar"));
  if (!cuentaPuente) {
    errores.push(
      "El proveedor no tiene cuenta puente, su grupo tampoco, y no hay regla GENERAL de cuenta por pagar.",
    );
  }

  // Cuenta de IVA crédito por impuesto usado.
  const idsImp = [...new Set(lineas.map((l) => l.impuestoId).filter((x): x is string => !!x))];
  const cuentaImpuesto = new Map<string, string>();
  if (idsImp.length) {
    const rows = await tx
      .select({ id: impuestos.id, cuenta: impuestos.cuentaContableId, tipo: impuestos.tipo })
      .from(impuestos)
      .where(and(eq(impuestos.empresaId, empresaId), inArray(impuestos.id, idsImp)));
    for (const r of rows) {
      let cuenta = r.cuenta ?? "";
      if (!cuenta && r.tipo === "IVA Crédito") {
        cuenta = (await resolverCuentaGeneral(tx, empresaId, "impuesto", "iva_credito")) ?? "";
      }
      cuentaImpuesto.set(r.id, cuenta);
    }
  }

  const esCredito = doc.docTipo === "nota_credito";
  const glosaCabecera =
    `${doc.docTipo} ${doc.folio ?? doc.numeroInterno ?? ""} — ${tercero?.razonSocial ?? ""}`.trim() ||
    doc.docTipo;
  const filas: FilaAsiento[] = [];

  // Cargo consolidado por cuenta + centro. Una factura basada en una recepción descarga
  // GR-IR por el valor neto recibido; cualquier diferencia con la factura va a la cuenta
  // de diferencia de precio del grupo del artículo.
  const gastoPorClave = new Map<
    string,
    { cuentaId: string; centroCostoId: string | null; monto: number; funcional: number }
  >();
  const diferenciaPorCuenta = new Map<string, { monto: number; funcional: number }>();
  const enFuncional = (monto: number) => convertir(monto, tc, moneda.decimales);
  const acumularDiferencia = (productoId: string | null, numeroLinea: number, monto: number, funcional: number) => {
    const cuenta = productoId ? productoPorId.get(productoId)?.cuentaDiferenciaPrecioId : null;
    if (!cuenta) {
      errores.push(`Configura la cuenta de diferencia de precio para el artículo de la línea ${numeroLinea + 1}.`);
      return;
    }
    const previa = diferenciaPorCuenta.get(cuenta) ?? { monto: 0, funcional: 0 };
    diferenciaPorCuenta.set(cuenta, { monto: redondear(previa.monto + monto, 4), funcional: previa.funcional + funcional });
  };

  // ── Devolución de mercadería (nota de crédito) ──
  // Sale del stock al costo promedio y se abona Existencias por ese mismo monto, para que el mayor
  // siga cuadrando con el kardex. Lo que abona el proveedor por encima o por debajo es diferencia de precio.
  const devoluciones: NonNullable<AsientoCompraConstruido["devoluciones"]> = [];
  const devueltas = new Set<string>();
  const existenciasDevueltas = new Map<
    string,
    { cuentaId: string; centroCostoId: string | null; costo: number; montoNota: number; productoId: string; numeroLinea: number }
  >();
  const lineasDevueltas = esCredito
    ? lineas.filter((l) => l.productoId && productoPorId.get(l.productoId)?.esInventario)
    : [];
  if (lineasDevueltas.length && doc.documentoBaseId) {
    // Con movimientos posteriores, una devolución atrasada dejaría mal los saldos de esas fechas.
    try {
      await exigirFechaAlDia(tx, empresaId, lineasDevueltas.map((l) => l.productoId!), fechaContab);
    } catch (error) {
      errores.push((error as Error).message);
    }
    const [factura] = await tx
      .select({ contabilizada: documentosCompra.fechaContabilizacion, emitida: documentosCompra.fechaEmision })
      .from(documentosCompra)
      .where(and(eq(documentosCompra.id, doc.documentoBaseId), eq(documentosCompra.empresaId, empresaId)));
    const fechaFactura = factura?.contabilizada ?? factura?.emitida;
    if (fechaFactura && fechaContab < fechaFactura) {
      errores.push(`La devolución no puede tener una fecha anterior a la de su factura (${fechaFactura}).`);
    }
    const devolvible = await devolvibleDeFactura(tx, empresaId, doc.documentoBaseId, docId);
    const porProducto = new Map<string, number>();
    const porAlmacen = new Map<string, number>();
    // Saldo que va quedando si el mismo producto está en varias líneas.
    const saldoDe = new Map<string, { cantidad: number; promedio: number }>();
    for (const l of lineasDevueltas) {
      const productoId = l.productoId!;
      const codigo = productoPorId.get(productoId)!.codigo;
      devueltas.add(l.id);
      const enFactura = devolvible.get(productoId);
      if (!enFactura) {
        errores.push(`El artículo ${codigo} no entró a inventario con la factura que corrige la nota.`);
        continue;
      }
      const cantidad = Number(l.cantidad);
      // `queda` de cada cuenta ya descuenta las líneas anteriores de esta nota.
      const queda = redondear([...enFactura.cuentas.values()].reduce((a, c) => a + c.queda, 0), 6);
      const pedida = redondear((porProducto.get(productoId) ?? 0) + cantidad, 6);
      porProducto.set(productoId, pedida);
      if (cantidad > queda) {
        errores.push(`El artículo ${codigo}: de esa factura quedan ${redondear(queda + pedida - cantidad, 6)} unidades por devolver, no ${pedida}.`);
        continue;
      }
      let almacen: { id: string; codigo: string };
      try {
        almacen = await resolverAlmacen(tx, empresaId, l.almacenId ?? enFactura.almacenId);
      } catch (error) {
        errores.push(`El artículo ${codigo}: ${(error as Error).message}`);
        continue;
      }
      let antes = saldoDe.get(productoId);
      if (!antes) {
        const stock = await obtenerStock(tx, empresaId, productoId);
        antes = { cantidad: stock?.cantidad ?? 0, promedio: stock?.costoPromedio ?? 0 };
      }
      const clave = `${productoId}|${almacen.id}`;
      const delAlmacen = redondear((porAlmacen.get(clave) ?? 0) + cantidad, 6);
      porAlmacen.set(clave, delAlmacen);
      // Del saldo del almacén se descuenta lo que ya tomaron las líneas anteriores de esta nota.
      const disponible = Math.min(
        antes.cantidad,
        redondear((await stockEnAlmacen(tx, empresaId, productoId, almacen.id)) - (delAlmacen - cantidad), 6),
      );
      if (cantidad > disponible) {
        errores.push(`No hay stock suficiente de ${codigo} en el almacén ${almacen.codigo} (disponible ${disponible}, se necesitan ${cantidad}).`);
        continue;
      }
      const cuentaId = cuentaParaDevolver(enFactura, almacen.id, cantidad);
      if (!cuentaId) {
        const mayor = Math.max(...[...enFactura.cuentas.values()].map((c) => c.queda));
        errores.push(`El artículo ${codigo} está en más de una cuenta de Existencias: divide la línea (hasta ${mayor} en una).`);
        continue;
      }
      enFactura.cuentas.get(cuentaId)!.queda = redondear(enFactura.cuentas.get(cuentaId)!.queda - cantidad, 6);
      const costo = costoDeSalida(antes.cantidad, antes.promedio, cantidad);
      saldoDe.set(productoId, { cantidad: redondear(antes.cantidad - cantidad, 6), promedio: antes.promedio });
      devoluciones.push({ lineaId: l.id, cuentaId, productoId, almacenId: almacen.id, cantidad, costo });

      const cuentaDiferencia = productoPorId.get(productoId)!.cuentaDiferenciaPrecioId;
      const claveCuenta = `${cuentaId}::${l.centroCostoId ?? ""}::${cuentaDiferencia ?? ""}`;
      const existencias = existenciasDevueltas.get(claveCuenta)
        ?? { cuentaId, centroCostoId: l.centroCostoId, costo: 0, montoNota: 0, productoId, numeroLinea: l.numeroLinea };
      existencias.costo = redondear(existencias.costo + costo, 4);
      existencias.montoNota = redondear(existencias.montoNota + Number(l.montoNeto), 4);
      existenciasDevueltas.set(claveCuenta, existencias);
    }
  }

  // En una nota, Existencias solo se mueve devolviendo mercadería: imputada a mano descuadra con el kardex.
  const deExistencias = esCredito ? await cuentasDeInventarioDeLaEmpresa(tx, empresaId) : new Set<string>();
  for (const l of lineas) {
    const montoFactura = Number(l.montoNeto);
    if (montoFactura === 0 || devueltas.has(l.id)) continue;
    if (deExistencias.has(l.cuentaImputacionId)) {
      errores.push(
        `Línea ${l.numeroLinea + 1}: la cuenta es de Existencias y solo se mueve devolviendo mercadería (línea con un artículo de inventario). Para una rebaja de precio elige otra cuenta.`,
      );
    }

    const desdeEntrada = lineaEsDesdeGrpo(l);
    if (desdeEntrada && !cuentaGrIr) continue;
    let montoCargo = montoFactura;
    let cuentaId = l.cuentaImputacionId;
    let centro = l.centroCostoId;
    let funcional = moneda.extranjera ? enFuncional(montoFactura) : 0;

    if (desdeEntrada) {
      const base = basePorId.get(l.documentoBaseLineaId!);
      if (!base) {
        errores.push("No se encontró la línea de la recepción vinculada.");
        continue;
      }
      cuentaId = cuentaGrIr!;
      centro = null;
      montoCargo = redondear(
        montoGrIrParaCantidad(base.cantidad, base.montoNeto, Number(l.cantidad)),
        4,
      );
      // GR-IR se descarga al valor en pesos con que entró la mercadería, no a la tasa de la factura.
      if (moneda.extranjera) {
        funcional = await funcionalRecibido(tx, docId, l.documentoBaseLineaId!, base, Number(l.cantidad), moneda);
      }
      const diferencia = redondear(montoFactura - montoCargo, 4);
      if (Math.abs(diferencia) > 0.0001) {
        acumularDiferencia(l.productoId ?? base.productoId, l.numeroLinea, diferencia, moneda.extranjera ? enFuncional(diferencia) : 0);
      }
    }

    const clave = `${cuentaId}::${centro ?? ""}`;
    const acc =
      gastoPorClave.get(clave) ?? { cuentaId, centroCostoId: centro, monto: 0, funcional: 0 };
    acc.monto = redondear(acc.monto + montoCargo, 4);
    acc.funcional += funcional;
    gastoPorClave.set(clave, acc);
  }
  for (const g of gastoPorClave.values()) {
    filas.push({
      cuentaId: g.cuentaId,
      centroCostoId: g.centroCostoId,
      terceroId: null,
      glosa: glosaCabecera,
      debe: esCredito ? 0 : g.monto,
      haber: esCredito ? g.monto : 0,
      ...(moneda.extranjera && {
        debeFuncional: esCredito ? 0 : g.funcional,
        haberFuncional: esCredito ? g.funcional : 0,
      }),
    });
  }
  // Se convierte y se compara por cuenta, no por línea: partir una línea no cambia el asiento.
  for (const e of existenciasDevueltas.values()) {
    // El costo está en moneda funcional; en una nota en moneda extranjera la diferencia va en ambas.
    const enDocumento = moneda.extranjera ? redondear(e.costo / tc, 4) : e.costo;
    const diferencia = redondear(e.montoNota - enDocumento, 4);
    const funcional = moneda.extranjera ? redondear(enFuncional(e.montoNota) - e.costo, 4) : 0;
    if (diferencia !== 0 || funcional !== 0) {
      const cuentaDiferencia = productoPorId.get(e.productoId)?.cuentaDiferenciaPrecioId;
      if (cuentaDiferencia && (cuentaDiferencia === e.cuentaId || deExistencias.has(cuentaDiferencia))) {
        errores.push(
          `Línea ${e.numeroLinea + 1}: la cuenta de diferencia de precio del grupo es una cuenta de Existencias y descuadraría el kardex. Cámbiala en el grupo de artículos.`,
        );
      }
      acumularDiferencia(e.productoId, e.numeroLinea, diferencia, funcional);
    }
    filas.push({
      cuentaId: e.cuentaId,
      centroCostoId: e.centroCostoId,
      terceroId: null,
      glosa: "Devolución de mercadería",
      debe: 0,
      haber: enDocumento,
      ...(moneda.extranjera && { debeFuncional: 0, haberFuncional: e.costo }),
    });
  }
  for (const [cuentaId, diferencia] of diferenciaPorCuenta) {
    const montoConSigno = esCredito ? -diferencia.monto : diferencia.monto;
    const funcionalConSigno = esCredito ? -diferencia.funcional : diferencia.funcional;
    filas.push({
      cuentaId,
      centroCostoId: null,
      terceroId: null,
      glosa: "Diferencia de precio de compra",
      debe: montoConSigno > 0 ? montoConSigno : 0,
      haber: montoConSigno < 0 ? -montoConSigno : 0,
      ...(moneda.extranjera && {
        debeFuncional: funcionalConSigno > 0 ? funcionalConSigno : 0,
        haberFuncional: funcionalConSigno < 0 ? -funcionalConSigno : 0,
      }),
    });
  }

  const idsIva = lineas.filter((l) => !l.esExento && l.impuestoId).map((l) => l.impuestoId!);
  if (doc.tipoDocumentoId && idsIva.length) {
    const [tipo] = await tx.select({ codigo: tiposDocumento.codigoSii }).from(tiposDocumento).where(eq(tiposDocumento.id, doc.tipoDocumentoId));
    const [conIva] = tipo?.codigo.startsWith("EXT")
      ? await tx.select({ id: impuestos.id }).from(impuestos).where(and(
          eq(impuestos.empresaId, empresaId), inArray(impuestos.id, idsIva), inArray(impuestos.tipo, ["IVA Crédito", "IVA Débito"])))
      : [];
    if (conIva) errores.push("Un documento de proveedor extranjero no lleva IVA: marca la línea como exenta.");
  }

  // IVA crédito consolidado por cuenta.
  const ivaPorCuenta = new Map<string, number>();
  for (const l of lineas) {
    const imp = Number(l.montoImpuesto);
    if (imp === 0) continue;
    const cuenta = l.impuestoId ? cuentaImpuesto.get(l.impuestoId) : "";
    if (!cuenta) {
      errores.push("Un impuesto usado no tiene cuenta contable asignada.");
      continue;
    }
    ivaPorCuenta.set(cuenta, (ivaPorCuenta.get(cuenta) ?? 0) + imp);
  }
  for (const [cuenta, monto] of ivaPorCuenta) {
    filas.push({
      cuentaId: cuenta,
      centroCostoId: null,
      terceroId: null,
      glosa: "IVA Crédito Fiscal",
      debe: esCredito ? 0 : monto,
      haber: esCredito ? monto : 0,
    });
  }

  // Cuenta por pagar (puente del proveedor) por el total.
  if (cuentaPuente) {
    // Una nota de crédito que salda la factura descarga exactamente lo que queda en libros.
    let restante: number | null = null;
    if (moneda.extranjera && esCredito && doc.documentoBaseId) {
      const saldo = (await saldosDocumentos(tx, empresaId, "compra", [doc.documentoBaseId])).get(doc.documentoBaseId);
      if (saldo && Number(doc.montoTotal) >= saldo.saldo - (await holguraDe(tx, doc.monedaId))) {
        // Lo que excede al saldo queda a favor, a la tasa del documento: no es diferencia de cambio.
        const exceso = Math.max(0, Number(doc.montoTotal) - saldo.saldo);
        restante = (await valorLibroCompra(tx, empresaId, doc.documentoBaseId))
          + convertir(exceso, tc, moneda.decimales);
      }
    }
    filas.push({
      cuentaId: cuentaPuente,
      centroCostoId: null,
      terceroId: tercero?.id ?? null,
      glosa: glosaCabecera,
      debe: esCredito ? Number(doc.montoTotal) : 0,
      haber: esCredito ? 0 : Number(doc.montoTotal),
      monetaria: true,
      ...(restante !== null && { debeFuncional: restante, haberFuncional: 0 }),
    });
  }

  const aplicaciones = doc.docTipo === "factura" && cuentaPuente
    ? await filasDeAnticipos(tx, empresaId, doc, moneda, cuentaPuente, filas, errores)
    : [];

  if (moneda.extranjera) await aplicarMonedaExtranjera(tx, empresaId, doc.monedaId, tc, moneda, filas, errores);

  // Validación de las cuentas usadas (RN-01 imputable, RN-02 control, RN-06 moneda).
  const cuentaIds = [...new Set(filas.map((f) => f.cuentaId))];
  if (cuentaIds.length) {
    const rows = await tx
      .select({
        id: planCuentas.id,
        codigo: planCuentas.codigoCuenta,
        clase: planCuentas.clase,
        tipoCuenta: planCuentas.tipoCuenta,
        nivelImputable: planCuentas.nivelImputable,
        requiereAnalisisTerceros: planCuentas.requiereAnalisisTerceros,
        modoMoneda: planCuentas.modoMoneda,
        monedaFijaId: planCuentas.monedaFijaId,
        activa: planCuentas.activa,
      })
      .from(planCuentas)
      .where(and(eq(planCuentas.empresaId, empresaId), inArray(planCuentas.id, cuentaIds)));
    const cta = new Map(rows.map((r) => [r.id, r]));
    for (const f of filas) {
      const c = cta.get(f.cuentaId);
      if (!c) {
        errores.push("Una cuenta del asiento no pertenece a esta empresa.");
        continue;
      }
      const etq = `${c.codigo}`;
      if (!c.activa) errores.push(`La cuenta ${etq} está inactiva.`);
      if (!c.nivelImputable) errores.push(`La cuenta ${etq} no es imputable (es de agrupación).`);
      if (c.clase === CLASE_DE_ORDEN) errores.push(`La cuenta ${etq} es de orden: un documento no puede contabilizar en ella.`);
      if (c.requiereAnalisisTerceros && !f.terceroId) {
        errores.push(`La cuenta de control ${etq} exige un tercero en la línea.`);
      }
      // La cuenta puente del proveedor debe ser Pasivo/Proveedor — si alguien la cambió
      // directo en la base de datos (el selector de la ficha del tercero ya filtra esto),
      // el asiento quedaría con la cuenta por pagar mal clasificada.
      if (f.cuentaId === cuentaPuente && (c.clase !== "Pasivo" || c.tipoCuenta !== "Proveedor")) {
        errores.push(`La cuenta puente del proveedor (${etq}) debe ser de tipo Pasivo/Proveedor.`);
      }
      const monedaFila = f.monedaId ?? doc.monedaId;
      if (c.modoMoneda === "Funcional" || c.modoMoneda === "Local") {
        if (empresa && monedaFila !== empresa.monedaFuncionalId) {
          errores.push(
            f.monetaria
              ? `La cuenta ${etq} del proveedor solo admite la moneda funcional: asígnale al proveedor una cuenta por pagar con modo de moneda "Cualquiera" (por ejemplo, Proveedores Extranjeros).`
              : `La cuenta ${etq} solo admite la moneda funcional.`,
          );
        }
      } else if (c.modoMoneda === "Extranjera fija") {
        if (monedaFila !== c.monedaFijaId) {
          errores.push(`La cuenta ${etq} está fijada a otra moneda.`);
        }
      }
    }
  }

  const totalDebe = filas.reduce((a, f) => a + (f.debeFuncional ?? f.debe), 0);
  const totalHaber = filas.reduce((a, f) => a + (f.haberFuncional ?? f.haber), 0);
  const cuadra = Math.abs(totalDebe - totalHaber) <= 0.01;
  if (filas.length > 0 && !cuadra) {
    errores.push(`Asiento descuadrado: debe ${pesos(totalDebe)} ≠ haber ${pesos(totalHaber)}`);
  }

  const glosa = moneda.extranjera ? glosaConMoneda(glosaCabecera, moneda, Number(doc.montoTotal), tc) : glosaCabecera;
  return { doc, fechaContab, glosaCabecera: glosa, filas, errores, totalDebe, totalHaber, cuadra, aplicaciones, devoluciones };
}

async function persistirAsientoCompra(
  tx: Tx,
  empresaId: string,
  built: Pick<AsientoCompraConstruido, "doc" | "fechaContab" | "glosaCabecera" | "filas">,
  ctx: AuditoriaCtx,
  meta: { tipo: "egreso" | "traspaso"; origen: string } = { tipo: "egreso", origen: "compra" },
) {
  const { doc, fechaContab, glosaCabecera, filas } = built;
  const tc = Number(doc.tipoCambio);
  const anio = Number(fechaContab.slice(0, 4));
  const correlativo = await siguienteCorrelativoAsiento(tx, empresaId, anio);
  const [asiento] = await tx
    .insert(asientosContables)
    .values({
      empresaId,
      usuarioId: ctx.usuarioId,
      correlativo,
      fecha: fechaContab,
      glosa: glosaCabecera,
      tipo: meta.tipo,
      origen: meta.origen,
      estado: "contabilizado",
      documentoOrigenId: doc.id,
      documentoOrigenTabla: "documentos_compra",
    })
    .returning();
  if (!asiento) throw new Error("No se pudo crear el asiento");

  await tx.insert(asientosLineas).values(
    filas.map((f) => ({
      asientoId: asiento.id,
      cuentaId: f.cuentaId,
      centroCostoId: f.centroCostoId,
      terceroId: f.terceroId,
      glosa: f.glosa,
      montoDebeOrigen: f.debe.toString(),
      montoHaberOrigen: f.haber.toString(),
      monedaOrigenId: f.monedaId ?? doc.monedaId,
      tipoCambioAplicado: (f.tipoCambio ?? tc).toString(),
      montoDebeFuncional: (f.debeFuncional ?? f.debe * tc).toString(),
      montoHaberFuncional: (f.haberFuncional ?? f.haber * tc).toString(),
      documentoReferenciaId: doc.id,
    })),
  );
  await registrarAuditoriaCreacionAsiento(tx, empresaId, asiento.id, ctx);
  return { asiento, correlativo };
}

async function generarAsientoCompra(tx: Tx, empresaId: string, docId: string, ctx: AuditoriaCtx) {
  const built = await construirAsientoCompra(tx, empresaId, docId);
  if (built.errores.length) throw new Error(built.errores[0]);
  for (const a of built.aplicaciones ?? []) {
    await tx
      .update(compraAnticiposAplicaciones)
      .set({ montoProveedorFuncional: a.proveedor.toString(), montoAnticipoFuncional: a.anticipo.toString() })
      .where(eq(compraAnticiposAplicaciones.id, a.id));
  }
  return { ...(await persistirAsientoCompra(tx, empresaId, built, ctx)), devoluciones: built.devoluciones ?? [], fechaContab: built.fechaContab, glosa: built.glosaCabecera };
}

// ── Anticipos a proveedores ──

/**
 * Líneas que descuentan los anticipos de una factura: se carga la cuenta por pagar y se
 * abona la de anticipos. En moneda extranjera cada lado va a su propia tasa.
 */
async function filasDeAnticipos(
  tx: Tx,
  empresaId: string,
  doc: typeof documentosCompra.$inferSelect,
  moneda: ContextoMoneda,
  cuentaPorPagar: string,
  filas: FilaAsiento[],
  errores: string[],
) {
  const pedidas = await tx
    .select()
    .from(compraAnticiposAplicaciones)
    .where(eq(compraAnticiposAplicaciones.facturaId, doc.id));
  const resultado: { id: string; proveedor: number; anticipo: number }[] = [];
  if (!pedidas.length) return resultado;
  const ids = pedidas.map((p) => p.anticipoId);
  const anticipos = await tx
    .select()
    .from(documentosCompra)
    .where(and(eq(documentosCompra.empresaId, empresaId), inArray(documentosCompra.id, ids)))
    .orderBy(asc(documentosCompra.id))
    .for("update");
  const fechaFactura = doc.fechaContabilizacion ?? doc.fechaEmision;
  const saldos = await saldosAnticipos(tx, empresaId, ids, doc.id, fechaFactura);
  const vigentes = await aplicacionesVigentes(tx, empresaId, "anticipoId", ids, doc.id);
  const lineas = await tx
    .select({ docId: documentosCompraLineas.documentoCompraId, cuentaId: documentosCompraLineas.cuentaImputacionId })
    .from(documentosCompraLineas)
    .where(inArray(documentosCompraLineas.documentoCompraId, ids));

  const total = Number(doc.montoTotal);
  const libro = (monto: number, tc: string | number) => convertir(monto, Number(tc), moneda.decimales);
  const decimales = await decimalesDe(tx, doc.monedaId);
  let aplicado = 0;
  let aplicadoEnPesos = 0;
  for (const p of pedidas) {
    const anticipo = anticipos.find((a) => a.id === p.anticipoId);
    const saldo = saldos.get(p.anticipoId);
    const cuenta = lineas.find((l) => l.docId === p.anticipoId)?.cuentaId;
    const numero = anticipo?.numeroInterno ?? "";
    if (!anticipo || !saldo || !cuenta || anticipo.estado !== "contabilizado") {
      errores.push("Un anticipo a descontar no está disponible.");
      continue;
    }
    if (anticipo.terceroId !== doc.terceroId || anticipo.monedaId !== doc.monedaId) {
      errores.push(`El anticipo ${numero} es de otro proveedor o de otra moneda.`);
      continue;
    }
    if ((anticipo.fechaContabilizacion ?? anticipo.fechaEmision) > fechaFactura) {
      errores.push(`El anticipo ${numero} es posterior a la fecha de la factura.`);
      continue;
    }
    const monto = Number(p.monto);
    // Descontar justo lo disponible siempre se puede, aunque traiga fracciones antiguas.
    if (Math.abs(monto - saldo.disponible) > RUIDO && !cumpleDecimales(monto, decimales)) {
      errores.push(`El anticipo ${numero}: la moneda admite ${decimales} decimales.`);
      continue;
    }
    if (monto > saldo.disponible + RUIDO) {
      errores.push(`El anticipo ${numero} tiene disponible ${saldo.disponible.toLocaleString("es-CL")} pagado a la fecha de la factura (solo se descuenta lo pagado).`);
      continue;
    }
    aplicado = redondear(aplicado + monto, 4);
    // El último tramo de cada lado toma el resto, para que no queden pesos sueltos.
    const previas = vigentes.filter((v) => v.anticipoId === p.anticipoId);
    const agotaAnticipo = monto + previas.reduce((a, v) => a + Number(v.monto), 0) >= saldo.total - RUIDO;
    const delAnticipo = !moneda.extranjera
      ? monto
      : agotaAnticipo
        ? libro(saldo.total, anticipo.tipoCambio) - previas.reduce((a, v) => a + Number(v.anticipo ?? 0), 0)
        : libro(monto, anticipo.tipoCambio);
    const delProveedor = !moneda.extranjera
      ? monto
      : aplicado >= total - RUIDO
        ? libro(total, doc.tipoCambio) - aplicadoEnPesos
        : libro(monto, doc.tipoCambio);
    aplicadoEnPesos += delProveedor;
    const glosa = `Aplica anticipo ${numero}`;
    filas.push({
      cuentaId: cuentaPorPagar,
      centroCostoId: null,
      terceroId: doc.terceroId,
      glosa,
      debe: monto,
      haber: 0,
      monetaria: true,
      ...(moneda.extranjera && { debeFuncional: delProveedor, haberFuncional: 0 }),
    });
    filas.push({
      cuentaId: cuenta,
      centroCostoId: null,
      terceroId: doc.terceroId,
      glosa,
      debe: 0,
      haber: monto,
      ...(moneda.extranjera && { debeFuncional: 0, haberFuncional: delAnticipo }),
    });
    resultado.push({ id: p.id, proveedor: delProveedor, anticipo: delAnticipo });
  }
  if (aplicado > total + RUIDO) errores.push("Los anticipos superan el total de la factura.");
  return resultado;
}

/**
 * Factura de anticipo desde una orden de compra: se crea y contabiliza de una vez
 * (anticipo a proveedores contra cuenta por pagar). No consume las cantidades de la orden.
 */
export async function crearAnticipoCompra(empresaId: string, input: CrearAnticipoCompraInput, ctx: AuditoriaCtx) {
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    const [pedido] = await tx
      .select()
      .from(documentosCompra)
      .where(and(eq(documentosCompra.id, input.pedidoId), eq(documentosCompra.empresaId, empresaId)))
      .for("update");
    if (!pedido || pedido.docTipo !== "pedido" || pedido.estado !== "abierto") {
      throw new Error("Los anticipos se piden sobre una orden de compra abierta.");
    }
    const [proveedor] = await tx
      .select()
      .from(terceros)
      .where(and(eq(terceros.id, pedido.terceroId), eq(terceros.empresaId, empresaId)));
    if (!proveedor || !proveedor.activo || proveedor.bloqueado) {
      throw new Error("El proveedor está inactivo o bloqueado.");
    }

    const previos = await tx
      .select({ total: documentosCompra.montoTotal })
      .from(documentosCompra)
      .where(and(
        eq(documentosCompra.empresaId, empresaId),
        eq(documentosCompra.pedidoAnticipoId, pedido.id),
        eq(documentosCompra.estado, "contabilizado"),
      ));
    const disponible = redondear(Number(pedido.montoTotal) - previos.reduce((a, p) => a + Number(p.total), 0), 4);
    if (Math.abs(input.monto - disponible) > RUIDO) exigirDecimales(input.monto, await decimalesDe(tx, pedido.monedaId), "Monto del anticipo");
    if (input.monto > disponible + RUIDO) {
      throw new Error(`El anticipo supera lo que queda de la orden (${disponible.toLocaleString("es-CL")}).`);
    }

    const periodo = await periodoDe(empresaId, input.fecha, tx);
    if (!periodo) throw new Error("No hay un periodo contable para la fecha de contabilización. Genera el ejercicio.");
    if (PERIODO_BLOQUEA_COMPRA.has(periodo.estado)) {
      throw new Error(`El periodo ${periodo.anio}-${String(periodo.mes).padStart(2, "0")} está bloqueado para compras.`);
    }

    const moneda = await contextoMoneda(tx, empresaId, pedido.monedaId);
    const tc = moneda.extranjera
      ? (input.tipoCambio ?? (await tipoCambioDelDia(tx, pedido.monedaId, input.fecha)) ?? 0)
      : 1;
    if (moneda.extranjera && !tipoCambioValido(tc)) throw new Error(FALTA_TIPO_CAMBIO);

    const cuentaAnticipo = await resolverCuentaGeneral(tx, empresaId, "compra", "anticipo_proveedor");
    if (!cuentaAnticipo) {
      throw new Error("Configura la cuenta de anticipos a proveedores en Determinación de cuentas.");
    }
    const grupo = proveedor.grupoId
      ? (await tx.select().from(tercerosGrupos).where(and(
          eq(tercerosGrupos.id, proveedor.grupoId),
          eq(tercerosGrupos.empresaId, empresaId),
        )))[0]
      : undefined;
    const cuentaPuente =
      proveedor.cuentaContableAsociadaId ??
      grupo?.cuentaContableAsociadaId ??
      (await resolverCuentaGeneral(tx, empresaId, "compra", "cuenta_por_pagar"));
    if (!cuentaPuente) {
      throw new Error("El proveedor no tiene cuenta puente, su grupo tampoco, y no hay regla GENERAL de cuenta por pagar.");
    }

    const [tipo] = await tx.select({ id: tiposDocumento.id }).from(tiposDocumento).where(eq(tiposDocumento.codigoSii, "ANT"));
    if (!tipo) throw new Error("Falta el tipo de documento de anticipo.");
    await sembrarSeriesCompra(tx, empresaId);
    const numeroInterno = await siguienteCodigo(tx, empresaId, "compra", "anticipo");
    const monto = input.monto.toString();
    const [doc] = await tx
      .insert(documentosCompra)
      .values({
        empresaId,
        docTipo: "anticipo",
        modalidad: "Servicio",
        numeroInterno,
        tipoDocumentoId: tipo.id,
        terceroId: proveedor.id,
        folio: input.folio || null,
        fechaEmision: input.fecha,
        fechaContabilizacion: input.fecha,
        fechaVencimiento: input.fecha,
        monedaId: pedido.monedaId,
        tipoCambio: tc.toString(),
        montoExento: monto,
        montoTotal: monto,
        pedidoAnticipoId: pedido.id,
        carpetaId: pedido.carpetaId,
        usuarioCreacionId: ctx.usuarioId,
      })
      .returning();
    if (!doc) throw new Error("No se pudo crear el anticipo");
    const glosaLinea = `Anticipo ${pedido.numeroInterno ?? ""}`.trim();
    await tx.insert(documentosCompraLineas).values({
      documentoCompraId: doc.id,
      numeroLinea: 0,
      glosa: glosaLinea,
      cuentaImputacionId: cuentaAnticipo,
      cantidad: "1",
      precioUnitario: monto,
      montoNeto: monto,
      esExento: true,
      montoImpuesto: "0",
      cantidadPendiente: "0",
    });

    const glosa = `${glosaLinea} — ${proveedor.razonSocial}`;
    const base = { centroCostoId: null, terceroId: proveedor.id, glosa };
    const filas: FilaAsiento[] = [
      { ...base, cuentaId: cuentaAnticipo, debe: input.monto, haber: 0 },
      { ...base, cuentaId: cuentaPuente, debe: 0, haber: input.monto, monetaria: true },
    ];
    const errores: string[] = [];
    if (moneda.extranjera) await aplicarMonedaExtranjera(tx, empresaId, doc.monedaId, tc, moneda, filas, errores);
    const cuentas = await tx
      .select()
      .from(planCuentas)
      .where(and(eq(planCuentas.empresaId, empresaId), inArray(planCuentas.id, [cuentaAnticipo, cuentaPuente])));
    for (const f of filas) {
      const c = cuentas.find((x) => x.id === f.cuentaId);
      if (!c) throw new Error("Una cuenta del asiento no pertenece a esta empresa.");
      if (!c.activa || !c.nivelImputable) errores.push(`La cuenta ${c.codigoCuenta} está inactiva o no es imputable.`);
      if (c.id === cuentaAnticipo && c.clase !== "Activo") {
        errores.push(`La cuenta de anticipos (${c.codigoCuenta}) debe ser de Activo.`);
      }
      if (c.id === cuentaPuente && (c.clase !== "Pasivo" || c.tipoCuenta !== "Proveedor")) {
        errores.push(`La cuenta puente del proveedor (${c.codigoCuenta}) debe ser de tipo Pasivo/Proveedor.`);
      }
      if (moneda.extranjera && f.monetaria && (c.modoMoneda === "Funcional" || c.modoMoneda === "Local")) {
        errores.push(`La cuenta ${c.codigoCuenta} del proveedor solo admite la moneda funcional: asígnale al proveedor una cuenta por pagar con modo de moneda "Cualquiera" (por ejemplo, Proveedores Extranjeros).`);
      }
    }
    if (errores.length) throw new Error(errores[0]);

    const { asiento, correlativo } = await persistirAsientoCompra(tx, empresaId, {
      doc,
      fechaContab: input.fecha,
      glosaCabecera: moneda.extranjera ? glosaConMoneda(glosa, moneda, input.monto, tc) : glosa,
      filas,
    }, ctx);
    const [final] = await tx
      .update(documentosCompra)
      .set({ estado: "contabilizado", asientoId: asiento.id, usuarioContabilizacionId: ctx.usuarioId, updatedAt: new Date() })
      .where(eq(documentosCompra.id, doc.id))
      .returning();
    await registrarAuditoria(tx, {
      empresaId,
      ctx,
      tabla: "documentos_compra",
      registroId: doc.id,
      etiqueta: etiquetaDoc(final!),
      accion: "crear",
      despues: { ...final!, asientoCorrelativo: correlativo },
    });
    return final!;
  });
}

// ── Declaración de ingreso (DIN) ──

/** Cuenta de IVA crédito: la del impuesto de la empresa o la regla general. */
async function ivaCreditoImportacion(tx: Tx, empresaId: string) {
  const candidatos = await tx
    .select({ id: impuestos.id, cuenta: impuestos.cuentaContableId })
    .from(impuestos)
    .where(and(eq(impuestos.empresaId, empresaId), eq(impuestos.tipo, "IVA Crédito"), eq(impuestos.activo, true)))
    .orderBy(asc(impuestos.codigo));
  const impuesto = candidatos.find((c) => c.cuenta) ?? candidatos[0];
  const cuentaId = impuesto?.cuenta ?? (await resolverCuentaGeneral(tx, empresaId, "impuesto", "iva_credito"));
  return { impuestoId: impuesto?.id ?? null, cuentaId };
}

/**
 * Registra y contabiliza una declaración de ingreso: el derecho y otros cargos van a costos por
 * distribuir, el IVA a crédito fiscal y el total queda por pagar. Montos en moneda funcional.
 */
export async function crearDin(empresaId: string, entrada: CrearDinInput, ctx: AuditoriaCtx) {
  const input = crearDinSchema.parse(entrada);
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    const [empresa] = await tx.select({ monedaId: empresas.monedaFuncionalId }).from(empresas).where(eq(empresas.id, empresaId));
    if (!empresa) throw new Error("La empresa no existe.");
    const [funcional] = await tx.select({ codigo: monedas.codigo }).from(monedas).where(eq(monedas.id, empresa.monedaId!));
    if (funcional?.codigo !== "CLP") {
      throw new Error("La declaración de ingreso viene en pesos: por ahora solo se registra en empresas con moneda funcional CLP.");
    }
    const [proveedor] = await tx
      .select()
      .from(terceros)
      .where(and(eq(terceros.id, input.terceroId), eq(terceros.empresaId, empresaId)));
    if (!proveedor || proveedor.tipoTercero !== "Proveedor" || !proveedor.activo || proveedor.bloqueado) {
      throw new Error("Elige un proveedor activo a quien pagar la declaración.");
    }
    if (input.carpetaId) await exigirCarpetaAbierta(tx, empresaId, input.carpetaId);

    const periodo = await periodoDe(empresaId, input.fecha, tx);
    if (!periodo) throw new Error("No hay un periodo contable para la fecha de contabilización. Genera el ejercicio.");
    if (PERIODO_BLOQUEA_COMPRA.has(periodo.estado)) {
      throw new Error(`El periodo ${periodo.anio}-${String(periodo.mes).padStart(2, "0")} está bloqueado para compras.`);
    }

    const [tipo] = await tx.select({ id: tiposDocumento.id }).from(tiposDocumento).where(eq(tiposDocumento.codigoSii, "914"));
    if (!tipo) throw new Error("Falta el tipo de documento 914.");
    // Una declaración se registra una sola vez, se pague a quien se pague. La anulada libera su número.
    const previas = await tx
      .select({ id: documentosCompra.id, estado: documentosCompra.estado, numeroInterno: documentosCompra.numeroInterno })
      .from(documentosCompra)
      .where(and(eq(documentosCompra.empresaId, empresaId), eq(documentosCompra.docTipo, "din"), eq(documentosCompra.folio, input.folio)));
    const viva = previas.find((d) => d.estado !== "anulado");
    if (viva) throw new Error(`La declaración ${input.folio} ya está registrada (${viva.numeroInterno}).`);
    for (const d of previas) {
      const folio = `${input.folio} (anulada ${d.numeroInterno})`;
      await tx.update(documentosCompra).set({ folio }).where(eq(documentosCompra.id, d.id));
      await registrarAuditoria(tx, {
        empresaId, ctx, tabla: "documentos_compra", registroId: d.id, etiqueta: d.numeroInterno ?? "DIN",
        accion: "editar", antes: { folio: input.folio }, despues: { folio },
      });
    }

    const enPesos = await decimalesDe(tx, empresa.monedaId);
    exigirDecimales(input.derecho, enPesos, "Derecho");
    exigirDecimales(input.otros, enPesos, "Otros cargos");
    exigirDecimales(input.iva, enPesos, "IVA");
    const costo = sinRuido(input.derecho + input.otros);
    const total = sinRuido(costo + input.iva);
    let cuentaCosto: string | null = null;
    if (costo > 0) {
      cuentaCosto = await resolverCuentaGeneral(tx, empresaId, "compra", "costos_importacion");
      if (!cuentaCosto) throw new Error("Configura la cuenta de costos de importación por distribuir en Determinación de cuentas.");
    }
    const iva = await ivaCreditoImportacion(tx, empresaId);
    if (input.iva > 0 && !iva.cuentaId) throw new Error("Falta la cuenta de IVA crédito fiscal en Determinación de cuentas.");

    const grupo = proveedor.grupoId
      ? (await tx.select().from(tercerosGrupos).where(and(eq(tercerosGrupos.id, proveedor.grupoId), eq(tercerosGrupos.empresaId, empresaId))))[0]
      : undefined;
    const cuentaPuente =
      proveedor.cuentaContableAsociadaId ??
      grupo?.cuentaContableAsociadaId ??
      (await resolverCuentaGeneral(tx, empresaId, "compra", "cuenta_por_pagar"));
    if (!cuentaPuente) {
      throw new Error("El proveedor no tiene cuenta puente, su grupo tampoco, y no hay regla GENERAL de cuenta por pagar.");
    }

    await sembrarSeriesCompra(tx, empresaId);
    const numeroInterno = await siguienteCodigo(tx, empresaId, "compra", "din");
    const [doc] = await tx
      .insert(documentosCompra)
      .values({
        empresaId,
        docTipo: "din",
        modalidad: "Servicio",
        numeroInterno,
        tipoDocumentoId: tipo.id,
        terceroId: proveedor.id,
        folio: input.folio,
        fechaEmision: input.fecha,
        fechaContabilizacion: input.fecha,
        fechaVencimiento: input.fechaVencimiento ?? input.fecha,
        monedaId: empresa.monedaId,
        tipoCambio: "1",
        montoExento: costo.toString(),
        montoImpuesto: input.iva.toString(),
        montoTotal: total.toString(),
        glosa: input.glosa || null,
        carpetaId: input.carpetaId ?? null,
        usuarioCreacionId: ctx.usuarioId,
      })
      .returning();
    if (!doc) throw new Error("No se pudo crear la declaración");
    await tx.insert(compraDin).values({
      documentoId: doc.id,
      cifUsd: input.cifUsd?.toString() ?? null,
      cif: input.cif.toString(),
      derecho: input.derecho.toString(),
      otros: input.otros.toString(),
    });
    const glosaLinea = `DIN ${input.folio}`;
    const cuentaLinea = cuentaCosto ?? iva.cuentaId!;
    await tx.insert(documentosCompraLineas).values({
      documentoCompraId: doc.id,
      numeroLinea: 0,
      glosa: "Derechos, otros cargos e IVA de importación",
      cuentaImputacionId: cuentaLinea,
      impuestoId: input.iva > 0 ? iva.impuestoId : null,
      cantidad: "1",
      precioUnitario: costo.toString(),
      montoNeto: costo.toString(),
      esExento: true,
      montoImpuesto: input.iva.toString(),
      cantidadPendiente: "0",
    });

    const glosa = `${glosaLinea} — ${proveedor.razonSocial}`;
    const base = { centroCostoId: null, terceroId: proveedor.id, glosa };
    const filas: FilaAsiento[] = [];
    if (costo > 0) filas.push({ ...base, cuentaId: cuentaCosto!, debe: costo, haber: 0 });
    if (input.iva > 0) filas.push({ ...base, cuentaId: iva.cuentaId!, debe: input.iva, haber: 0 });
    filas.push({ ...base, cuentaId: cuentaPuente, debe: 0, haber: total });

    const cuentas = await tx
      .select()
      .from(planCuentas)
      .where(and(eq(planCuentas.empresaId, empresaId), inArray(planCuentas.id, filas.map((f) => f.cuentaId))));
    for (const f of filas) {
      const c = cuentas.find((x) => x.id === f.cuentaId);
      if (!c) throw new Error("Una cuenta del asiento no pertenece a esta empresa.");
      if (!c.activa || !c.nivelImputable) throw new Error(`La cuenta ${c.codigoCuenta} está inactiva o no es imputable.`);
      if (c.clase === CLASE_DE_ORDEN) throw new Error(`La cuenta ${c.codigoCuenta} es de orden: un documento no puede contabilizar en ella.`);
      if (c.id === cuentaCosto && c.clase !== "Activo") throw new Error(`La cuenta de costos de importación (${c.codigoCuenta}) debe ser de Activo.`);
      if (c.id === cuentaPuente && (c.clase !== "Pasivo" || c.tipoCuenta !== "Proveedor")) {
        throw new Error(`La cuenta puente del proveedor (${c.codigoCuenta}) debe ser de tipo Pasivo/Proveedor.`);
      }
    }

    const { asiento, correlativo } = await persistirAsientoCompra(tx, empresaId, {
      doc,
      fechaContab: input.fecha,
      glosaCabecera: glosa,
      filas,
    }, ctx);
    const [final] = await tx
      .update(documentosCompra)
      .set({ estado: "contabilizado", asientoId: asiento.id, usuarioContabilizacionId: ctx.usuarioId, updatedAt: new Date() })
      .where(eq(documentosCompra.id, doc.id))
      .returning();
    await registrarAuditoria(tx, {
      empresaId,
      ctx,
      tabla: "documentos_compra",
      registroId: doc.id,
      etiqueta: etiquetaDoc(final!),
      accion: "crear",
      despues: { ...final!, asientoCorrelativo: correlativo },
    });
    return final!;
  });
}

// ── Entrada de Mercadería (GRPO): stock + costo + asiento Existencias / GR-IR ──

// ── Moneda extranjera ──

const FALTA_TIPO_CAMBIO = "Indica el tipo de cambio del documento antes de contabilizar.";
const tipoCambioValido = (tc: number) => tc > 0 && Math.abs(tc - 1) > 0.000001;

const glosaConMoneda = (glosa: string, moneda: ContextoMoneda, total: number, tc: number) =>
  `${glosa} (${moneda.codigo} ${total.toLocaleString("es-CL")} a ${tc.toLocaleString("es-CL")})`;

/**
 * Parte del valor en pesos de una línea recibida que corresponde a la cantidad facturada.
 * Se calcula por diferencia de acumulados para que las facturas parciales sumen exactamente
 * lo recibido y GR-IR quede en cero.
 */
async function funcionalRecibido(
  tx: Tx,
  facturaId: string,
  lineaBaseId: string,
  base: { cantidad: number; montoNeto: number; tipoCambio: number },
  cantidad: number,
  moneda: ContextoMoneda,
) {
  const previas = await tx
    .select({ id: documentosCompra.id, cantidad: documentosCompraLineas.cantidad })
    .from(documentosCompraLineas)
    .innerJoin(documentosCompra, eq(documentosCompraLineas.documentoCompraId, documentosCompra.id))
    .where(and(
      eq(documentosCompraLineas.documentoBaseLineaId, lineaBaseId),
      eq(documentosCompra.docTipo, "factura"),
      eq(documentosCompra.estado, "contabilizado"),
    ));
  const antes = previas.filter((p) => p.id !== facturaId).reduce((a, p) => a + Number(p.cantidad), 0);
  const total = convertir(base.montoNeto, base.tipoCambio, moneda.decimales);
  const hasta = (q: number) => redondearA((total * q) / base.cantidad, moneda.decimales);
  return hasta(antes + cantidad) - hasta(antes);
}

async function aplicarMonedaExtranjera(
  tx: Tx,
  empresaId: string,
  monedaDocumentoId: string,
  tipoCambio: number,
  moneda: ContextoMoneda,
  filas: FilaConMoneda[],
  errores: string[],
) {
  // Si ya no cuadra en la moneda del documento, no se disfraza como diferencia de cambio.
  if (Math.abs(filas.reduce((a, f) => a + f.debe - f.haber, 0)) > 0.01) {
    errores.push("Asiento descuadrado en la moneda del documento.");
    return;
  }
  const cuentaDiferenciaCambio = await resolverCuentaGeneral(tx, empresaId, "compra", "diferencia_cambio");
  const ids = [...new Set(filas.map((f) => f.cuentaId))];
  const cuentas = ids.length
    ? await tx
        .select({ id: planCuentas.id, modoMoneda: planCuentas.modoMoneda })
        .from(planCuentas)
        .where(and(eq(planCuentas.empresaId, empresaId), inArray(planCuentas.id, ids)))
    : [];
  const error = convertirAFuncional(filas, {
    moneda,
    monedaDocumentoId,
    tipoCambio,
    soloFuncional: new Set(
      cuentas.filter((c) => c.modoMoneda === "Funcional" || c.modoMoneda === "Local").map((c) => c.id),
    ),
    cuentaDiferenciaCambio,
  });
  if (error) errores.push(error);
}

/** Construye el asiento de una Entrada de Mercadería (sin escribir). */
async function construirAsientoEntradaMercaderia(
  tx: Tx,
  empresaId: string,
  docId: string,
): Promise<AsientoCompraConstruido & { lineasInventario: { lineaId: string; almacenId: string | null; productoId: string; cantidad: number; costoUnitario: number; cuentaId: string; centroCostoId: string | null }[] }> {
  const errores: string[] = [];
  const [doc] = await tx
    .select()
    .from(documentosCompra)
    .where(and(eq(documentosCompra.id, docId), eq(documentosCompra.empresaId, empresaId)));
  if (!doc) throw new Error("El documento no existe");
  if (doc.docTipo !== "entrada_mercaderia") throw new Error("No es una entrada de mercadería");

  const fechaContab = doc.fechaContabilizacion ?? doc.fechaEmision;
  const periodo = await periodoDe(empresaId, fechaContab, tx);
  if (!periodo) {
    errores.push("No hay un periodo contable para la fecha de contabilización. Genera el ejercicio.");
  } else if (PERIODO_BLOQUEA_COMPRA.has(periodo.estado)) {
    errores.push(
      `El periodo ${periodo.anio}-${String(periodo.mes).padStart(2, "0")} está bloqueado para compras.`,
    );
  }

  const moneda = await contextoMoneda(tx, empresaId, doc.monedaId);
  const tc = Number(doc.tipoCambio);
  if (moneda.extranjera && !tipoCambioValido(tc)) errores.push(FALTA_TIPO_CAMBIO);
  if (!moneda.extranjera && Math.abs(tc - 1) > 0.000001) {
    errores.push("El tipo de cambio de una entrada en moneda funcional debe ser 1.");
  }

  const lineas = await tx
    .select()
    .from(documentosCompraLineas)
    .where(eq(documentosCompraLineas.documentoCompraId, docId))
    .orderBy(asc(documentosCompraLineas.numeroLinea));

  const idsProd = [...new Set(lineas.map((l) => l.productoId).filter((x): x is string => !!x))];
  const prods = idsProd.length
    ? await tx
        .select({
          id: productos.id,
          esInventario: productos.esInventario,
          esCompra: productos.esCompra,
          estado: productos.estado,
          codigo: productos.codigo,
        })
        .from(productos)
        .where(and(eq(productos.empresaId, empresaId), inArray(productos.id, idsProd)))
    : [];
  const productoPorId = new Map(prods.map((p) => [p.id, p]));
  const lineasInventario: {
    lineaId: string;
    almacenId: string | null;
    productoId: string;
    cantidad: number;
    costoUnitario: number;
    cuentaId: string;
    centroCostoId: string | null;
  }[] = [];
  /** Valor de cada línea en la moneda del documento (para el asiento en moneda extranjera). */
  const montosOrigen: number[] = [];

  for (const l of lineas) {
    const producto = l.productoId ? productoPorId.get(l.productoId) : undefined;
    if (!producto || producto.estado !== "Activo" || !producto.esCompra || !producto.esInventario) {
      errores.push(
        `La línea ${l.numeroLinea + 1} debe corresponder a un producto de inventario activo y comprable.`,
      );
      continue;
    }
    const cantidad = Number(l.cantidad);
    // El costo de inventario queda en moneda funcional a la tasa de la recepción.
    const montoNeto = Number(l.montoNeto);
    montosOrigen.push(montoNeto);
    lineasInventario.push({
      lineaId: l.id,
      almacenId: l.almacenId,
      productoId: producto.id,
      cantidad,
      costoUnitario: costoUnitarioNetoEntrada(
        cantidad,
        moneda.extranjera ? convertir(montoNeto, tc, moneda.decimales) : montoNeto,
      ),
      cuentaId: l.cuentaImputacionId,
      centroCostoId: l.centroCostoId,
    });
  }
  if (lineas.length === 0) errores.push("La entrada de mercadería no tiene líneas.");

  const cuentaGrIr = await resolverCuentaGeneral(tx, empresaId, "compra", "gr_ir");
  if (!cuentaGrIr) {
    errores.push("Configura la cuenta puente GR-IR en Determinación de cuentas.");
  }

  const [tercero] = await tx.select().from(terceros).where(and(
    eq(terceros.id, doc.terceroId),
    eq(terceros.empresaId, empresaId),
  ));
  const [empresa] = await tx
    .select({ monedaFuncionalId: empresas.monedaFuncionalId })
    .from(empresas)
    .where(eq(empresas.id, empresaId));
  const glosaCabecera =
    `Entrada ${doc.numeroInterno ?? ""} — ${tercero?.razonSocial ?? ""}`.trim() || "Entrada de mercadería";

  const filas: FilaAsiento[] = [];
  const existenciasPorClave = new Map<
    string,
    { cuentaId: string; centroCostoId: string | null; monto: number; funcional: number }
  >();
  let totalExistencias = 0;
  let totalFuncional = 0;
  for (const [i, l] of lineasInventario.entries()) {
    const funcional = redondear(l.cantidad * l.costoUnitario, 4);
    const monto = moneda.extranjera ? montosOrigen[i]! : funcional;
    totalExistencias += monto;
    totalFuncional += funcional;
    const clave = `${l.cuentaId}::${l.centroCostoId ?? ""}`;
    const acc =
      existenciasPorClave.get(clave) ??
      { cuentaId: l.cuentaId, centroCostoId: l.centroCostoId, monto: 0, funcional: 0 };
    acc.monto += monto;
    acc.funcional += funcional;
    existenciasPorClave.set(clave, acc);
  }
  for (const g of existenciasPorClave.values()) {
    filas.push({
      cuentaId: g.cuentaId,
      centroCostoId: g.centroCostoId,
      terceroId: null,
      glosa: glosaCabecera,
      debe: g.monto,
      haber: 0,
      ...(moneda.extranjera && { debeFuncional: redondearA(g.funcional, moneda.decimales), haberFuncional: 0 }),
    });
  }
  if (cuentaGrIr && totalExistencias > 0) {
    filas.push({
      cuentaId: cuentaGrIr,
      centroCostoId: null,
      terceroId: null,
      glosa: "Provisión GR-IR",
      debe: 0,
      haber: redondear(totalExistencias, 4),
      ...(moneda.extranjera && { debeFuncional: 0, haberFuncional: redondearA(totalFuncional, moneda.decimales) }),
    });
  }

  if (moneda.extranjera) await aplicarMonedaExtranjera(tx, empresaId, doc.monedaId, tc, moneda, filas, errores);

  // Validación de cuentas usadas (RN-01 imputable / RN-06 moneda).
  const cuentaIds = [...new Set(filas.map((f) => f.cuentaId))];
  if (cuentaIds.length) {
    const rows = await tx
      .select({
        id: planCuentas.id,
        codigo: planCuentas.codigoCuenta,
        clase: planCuentas.clase,
        nivelImputable: planCuentas.nivelImputable,
        modoMoneda: planCuentas.modoMoneda,
        monedaFijaId: planCuentas.monedaFijaId,
        activa: planCuentas.activa,
      })
      .from(planCuentas)
      .where(and(eq(planCuentas.empresaId, empresaId), inArray(planCuentas.id, cuentaIds)));
    const cta = new Map(rows.map((r) => [r.id, r]));
    for (const f of filas) {
      const c = cta.get(f.cuentaId);
      if (!c) {
        errores.push("Una cuenta del asiento no pertenece a esta empresa.");
        continue;
      }
      if (!c.activa) errores.push(`La cuenta ${c.codigo} está inactiva.`);
      if (!c.nivelImputable) errores.push(`La cuenta ${c.codigo} no es imputable.`);
      if (c.clase === CLASE_DE_ORDEN) errores.push(`La cuenta ${c.codigo} es de orden: un documento no puede contabilizar en ella.`);
      const monedaFila = f.monedaId ?? doc.monedaId;
      if (c.modoMoneda === "Funcional" || c.modoMoneda === "Local") {
        if (empresa && monedaFila !== empresa.monedaFuncionalId) {
          errores.push(`La cuenta ${c.codigo} solo admite la moneda funcional.`);
        }
      } else if (c.modoMoneda === "Extranjera fija" && monedaFila !== c.monedaFijaId) {
        errores.push(`La cuenta ${c.codigo} está fijada a otra moneda.`);
      }
    }
  }

  const totalDebe = filas.reduce((a, f) => a + (f.debeFuncional ?? f.debe), 0);
  const totalHaber = filas.reduce((a, f) => a + (f.haberFuncional ?? f.haber), 0);
  const cuadra = Math.abs(totalDebe - totalHaber) <= 0.01;
  if (filas.length > 0 && !cuadra) {
    errores.push(`Asiento descuadrado: debe ${pesos(totalDebe)} ≠ haber ${pesos(totalHaber)}`);
  }

  return {
    doc,
    fechaContab,
    glosaCabecera: moneda.extranjera
      ? glosaConMoneda(glosaCabecera, moneda, Number(doc.montoTotal), tc)
      : glosaCabecera,
    filas,
    errores,
    totalDebe,
    totalHaber,
    cuadra,
    lineasInventario,
  };
}

export async function vistaPreviaAsientoCompra(empresaId: string, docId: string) {
  return db.transaction(async (tx) => {
    const [doc] = await tx
      .select({ docTipo: documentosCompra.docTipo })
      .from(documentosCompra)
      .where(and(eq(documentosCompra.id, docId), eq(documentosCompra.empresaId, empresaId)));
    if (!doc) throw new Error("El documento no existe");
    const built = doc.docTipo === "entrada_mercaderia"
      ? await construirAsientoEntradaMercaderia(tx, empresaId, docId)
      : await construirAsientoCompra(tx, empresaId, docId);
    const cuentaIds = [...new Set(built.filas.map((f) => f.cuentaId))];
    const centroIds = [
      ...new Set(built.filas.map((f) => f.centroCostoId).filter((x): x is string => !!x)),
    ];
    const cuentasMap = new Map<string, string>();
    if (cuentaIds.length) {
      const rows = await tx
        .select({
          id: planCuentas.id,
          codigo: planCuentas.codigoCuenta,
          nombre: planCuentas.nombreCuenta,
        })
        .from(planCuentas)
        .where(inArray(planCuentas.id, cuentaIds));
      for (const r of rows) cuentasMap.set(r.id, `${r.codigo} — ${r.nombre}`);
    }
    const centrosMap = new Map<string, string>();
    if (centroIds.length) {
      const rows = await tx
        .select({ id: centrosCosto.id, codigo: centrosCosto.codigo, nombre: centrosCosto.nombre })
        .from(centrosCosto)
        .where(inArray(centrosCosto.id, centroIds));
      for (const r of rows) centrosMap.set(r.id, `${r.codigo} — ${r.nombre}`);
    }
    return {
      modo: "previa" as const,
      glosa: built.glosaCabecera,
      fecha: built.fechaContab,
      lineas: built.filas.map((f) => ({
        cuenta: cuentasMap.get(f.cuentaId) ?? f.cuentaId,
        centroCosto: f.centroCostoId ? (centrosMap.get(f.centroCostoId) ?? null) : null,
        glosa: f.glosa,
        debe: f.debeFuncional ?? f.debe,
        haber: f.haberFuncional ?? f.haber,
      })),
      totalDebe: built.totalDebe,
      totalHaber: built.totalHaber,
      cuadra: built.cuadra,
      errores: built.errores,
    };
  });
}

export async function obtenerAsientoCompraContabilizado(asientoId: string, empresaId: string) {
  const [cab] = await db
    .select()
    .from(asientosContables)
    .where(and(eq(asientosContables.id, asientoId), eq(asientosContables.empresaId, empresaId)));
  if (!cab) return null;
  const rows = await db
    .select({
      glosa: asientosLineas.glosa,
      debe: asientosLineas.montoDebeFuncional,
      haber: asientosLineas.montoHaberFuncional,
      cuentaCodigo: planCuentas.codigoCuenta,
      cuentaNombre: planCuentas.nombreCuenta,
      centroCodigo: centrosCosto.codigo,
      centroNombre: centrosCosto.nombre,
      terceroCodigo: terceros.codigo,
      terceroNombre: terceros.razonSocial,
    })
    .from(asientosLineas)
    .leftJoin(planCuentas, eq(asientosLineas.cuentaId, planCuentas.id))
    .leftJoin(centrosCosto, eq(asientosLineas.centroCostoId, centrosCosto.id))
    .leftJoin(terceros, eq(asientosLineas.terceroId, terceros.id))
    .where(eq(asientosLineas.asientoId, asientoId));

  const lineas = rows.map((r) => ({
    cuenta: r.terceroNombre
      ? `${r.terceroCodigo ?? ""} ${r.terceroNombre}`.trim()
      : `${r.cuentaCodigo ?? ""} — ${r.cuentaNombre ?? ""}`.trim(),
    centroCosto:
      r.centroCodigo != null ? `${r.centroCodigo} — ${r.centroNombre ?? ""}`.trim() : null,
    glosa: r.glosa,
    debe: Number(r.debe),
    haber: Number(r.haber),
  }));
  const totalDebe = lineas.reduce((a, l) => a + l.debe, 0);
  const totalHaber = lineas.reduce((a, l) => a + l.haber, 0);
  return {
    modo: "real" as const,
    asientoId: cab.id,
    correlativo: cab.correlativo ?? 0, // asiento de documento: siempre contabilizado, siempre numerado
    fecha: cab.fecha,
    glosa: cab.glosa,
    tipo: cab.tipo,
    origen: cab.origen,
    estado: cab.estado,
    lineas,
    totalDebe,
    totalHaber,
    cuadra: Math.abs(totalDebe - totalHaber) <= 0.01,
    errores: [] as string[],
  };
}

async function contabilizarDocumentoCompraTx(
  tx: Tx,
  id: string,
  empresaId: string,
  ctx: AuditoriaCtx,
) {
    const [prev] = await tx
      .select()
      .from(documentosCompra)
      .where(and(eq(documentosCompra.id, id), eq(documentosCompra.empresaId, empresaId)))
      .for("update");
    if (!prev) throw new Error("El documento no existe");
    if (prev.estado !== "borrador") throw new Error("El documento ya no está en borrador");
    if (!GENERA_ASIENTO.has(prev.docTipo)) throw new Error("Este tipo de documento no se contabiliza");

    await validarTipoDocumentoCompra(tx, prev.tipoDocumentoId, prev.docTipo);
    const [proveedor] = await tx.select({
      tipo: terceros.tipoTercero,
      activo: terceros.activo,
      bloqueado: terceros.bloqueado,
    }).from(terceros).where(and(
      eq(terceros.id, prev.terceroId),
      eq(terceros.empresaId, empresaId),
    ));
    if (!proveedor || proveedor.tipo !== "Proveedor") {
      throw new Error("El proveedor no pertenece a esta empresa.");
    }
    if (!proveedor.activo || proveedor.bloqueado) {
      throw new Error("El proveedor está inactivo o bloqueado.");
    }
    if (ES_FACTURA_COMPRA.has(prev.docTipo)) {
      if (!prev.folio?.trim()) throw new Error("Indica el folio SII antes de contabilizar.");
      if (Number(prev.tipoCambio) <= 0) throw new Error("El tipo de cambio debe ser mayor a 0.");
      if (Number(prev.montoTotal) <= 0) throw new Error("El total del documento debe ser mayor a 0.");
    }
    if (prev.docTipo === "nota_credito" || prev.docTipo === "nota_debito") {
      if (!prev.documentoBaseId) throw new Error("La nota debe indicar la factura que corrige.");
      const [base] = await tx.select({
        docTipo: documentosCompra.docTipo,
        estado: documentosCompra.estado,
        terceroId: documentosCompra.terceroId,
        monedaId: documentosCompra.monedaId,
      }).from(documentosCompra).where(and(
        eq(documentosCompra.id, prev.documentoBaseId),
        eq(documentosCompra.empresaId, empresaId),
      ));
      if (!base || base.docTipo !== "factura" || base.estado !== "contabilizado") {
        throw new Error("El documento de referencia debe ser una factura contabilizada de esta empresa.");
      }
      if (base.terceroId !== prev.terceroId || base.monedaId !== prev.monedaId) {
        throw new Error("La factura de referencia debe corresponder al mismo proveedor y moneda.");
      }
      if (prev.docTipo === "nota_credito") {
        const saldo = await saldoNotaCreditoDeFacturaCompra(tx, empresaId, prev.documentoBaseId, id);
        if (saldo != null && Number(prev.montoTotal) > saldo + (await holguraDe(tx, prev.monedaId))) {
          throw new Error(`La nota de crédito ($${pesos(Number(prev.montoTotal))}) supera el saldo disponible de la factura ($${pesos(saldo)}).`);
        }
      }
    }

    // ── Entrada de Mercadería: mueve stock + costo, asiento Existencias / GR-IR ──
    if (prev.docTipo === "entrada_mercaderia") {
      const built = await construirAsientoEntradaMercaderia(tx, empresaId, id);
      if (built.errores.length) throw new Error(built.errores[0]);
      for (const l of built.lineasInventario) {
        const almacen = await resolverAlmacen(tx, empresaId, l.almacenId);
        await tx.update(documentosCompraLineas).set({ almacenId: almacen.id }).where(eq(documentosCompraLineas.id, l.lineaId));
        await aplicarEntradaStock(tx, empresaId, l.productoId, {
          almacenId: almacen.id,
          cantidad: l.cantidad,
          costoUnitario: l.costoUnitario,
          fecha: built.fechaContab,
          origenTabla: "documentos_compra",
          origenId: id,
          glosa: built.glosaCabecera,
        });
      }
      const { asiento: asi, correlativo: corr } = await persistirAsientoCompra(tx, empresaId, built, ctx, {
        tipo: "traspaso",
        origen: "entrada mercadería",
      });
      await tx
        .update(stockMovimientos)
        .set({ asientoId: asi.id })
        .where(
          and(
            eq(stockMovimientos.empresaId, empresaId),
            eq(stockMovimientos.origenTabla, "documentos_compra"),
            eq(stockMovimientos.origenId, id),
            eq(stockMovimientos.tipo, "entrada"),
          ),
        );
      const [docEm] = await tx
        .update(documentosCompra)
        .set({
          estado: "contabilizado",
          asientoId: asi.id,
          usuarioContabilizacionId: ctx?.usuarioId ?? null,
          updatedAt: new Date(),
        })
        .where(and(eq(documentosCompra.id, id), eq(documentosCompra.empresaId, empresaId)))
        .returning();
      if (ctx) {
        await registrarAuditoria(tx, {
          empresaId,
          ctx,
          tabla: "documentos_compra",
          registroId: id,
          etiqueta: etiquetaDoc(docEm!),
          accion: "cambio_estado",
          antes: { estado: "borrador" },
          despues: { estado: "contabilizado", asiento: corr },
        });
      }
      return docEm!;
    }

    const { asiento, correlativo, devoluciones, fechaContab, glosa } = await generarAsientoCompra(tx, empresaId, id, ctx);
    for (const d of devoluciones) {
      // La línea queda con la cuenta y el almacén usados: de ahí se descuenta lo ya devuelto.
      await tx.update(documentosCompraLineas)
        .set({ cuentaImputacionId: d.cuentaId, almacenId: d.almacenId })
        .where(eq(documentosCompraLineas.id, d.lineaId));
      const { costoTotal } = await aplicarSalidaStock(tx, empresaId, d.productoId, {
        almacenId: d.almacenId,
        cantidad: d.cantidad,
        fecha: fechaContab,
        origenTabla: "documentos_compra",
        origenId: id,
        asientoId: asiento.id,
        glosa,
      });
      // El asiento ya se armó con este costo: si el kardex diera otro, no se graba ninguno.
      if (Math.abs(costoTotal - d.costo) > 0.0001) throw new Error("El costo del inventario cambió mientras se contabilizaba. Vuelve a intentarlo.");
    }
    const [doc] = await tx
      .update(documentosCompra)
      .set({
        estado: "contabilizado",
        asientoId: asiento.id,
        usuarioContabilizacionId: ctx?.usuarioId ?? null,
        updatedAt: new Date(),
      })
      .where(and(eq(documentosCompra.id, id), eq(documentosCompra.empresaId, empresaId)))
      .returning();
    if (!doc) throw new Error("No se pudo contabilizar el documento");

    // Activo Fijo — Fase 1: una línea imputada a una cuenta tipoCuenta = "ActivoFijo"
    // da de alta automáticamente un activo en estado Nuevo, enlazado a esta factura. El
    // usuario completa clase y valoraciones después; cero cambios de esquema en esta tabla.
    const lineasDoc = await tx
      .select({
        numeroLinea: documentosCompraLineas.numeroLinea,
        glosa: documentosCompraLineas.glosa,
        cuentaImputacionId: documentosCompraLineas.cuentaImputacionId,
      })
      .from(documentosCompraLineas)
      .where(eq(documentosCompraLineas.documentoCompraId, id));
    const cuentaIdsLineas = [...new Set(lineasDoc.map((l) => l.cuentaImputacionId))];
    if (cuentaIdsLineas.length) {
      const cuentasActivoFijo = await tx
        .select({ id: planCuentas.id })
        .from(planCuentas)
        .where(and(inArray(planCuentas.id, cuentaIdsLineas), eq(planCuentas.tipoCuenta, "ActivoFijo")));
      const esActivoFijo = new Set(cuentasActivoFijo.map((c) => c.id));
      for (const l of lineasDoc) {
        if (!esActivoFijo.has(l.cuentaImputacionId)) continue;
        await crearActivoDesdeCompra(
          tx,
          empresaId,
          {
            descripcion: l.glosa || `Activo fijo — línea ${l.numeroLinea + 1} de ${doc.numeroInterno ?? doc.folio ?? ""}`.trim(),
            documentoOrigenId: doc.id,
            documentoOrigenTabla: "documentos_compra",
            fechaAdquisicion: doc.fechaEmision,
          },
          ctx,
        );
      }
    }

    // Si vino de un pedido y este ya no tiene pendiente → cerrarlo.
    if (doc.documentoBaseId) {
      const [base] = await tx
        .select({ id: documentosCompra.id, estado: documentosCompra.estado })
        .from(documentosCompra)
        .where(eq(documentosCompra.id, doc.documentoBaseId));
      if (base && base.estado === "abierto") {
        const pend = await tx
          .select({ p: documentosCompraLineas.cantidadPendiente })
          .from(documentosCompraLineas)
          .where(eq(documentosCompraLineas.documentoCompraId, base.id));
        if (pend.reduce((a, r) => a + Number(r.p), 0) <= 0.000001) {
          await tx
            .update(documentosCompra)
            .set({ estado: "cerrado", updatedAt: new Date() })
            .where(eq(documentosCompra.id, base.id));
        }
      }
    }

    if (ctx) {
      await registrarAuditoria(tx, {
        empresaId,
        ctx,
        tabla: "documentos_compra",
        registroId: doc.id,
        etiqueta: etiquetaDoc(doc),
        accion: "cambio_estado",
        antes: { estado: "borrador" },
        despues: { estado: "contabilizado", asiento: correlativo },
      });
    }
    return doc;
}

export async function contabilizarDocumentoCompra(
  id: string,
  empresaId: string,
  ctx: AuditoriaCtx,
) {
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    return contabilizarDocumentoCompraTx(tx, id, empresaId, ctx);
  });
}

/** Guarda y contabiliza una factura de compra dentro de una sola transacción. */
export async function guardarYContabilizarFacturaCompra(
  id: string,
  empresaId: string,
  input: GuardarDocumentoCompraInput,
  ctx: AuditoriaCtx,
  opciones: { totalEsperado?: number; tolerancia?: number } = {},
) {
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    const guardado = await guardarDocumentoCompraTx(tx, id, empresaId, input, ctx);
    if (guardado.docTipo !== "factura") throw new Error("El documento no es una factura de compra.");
    if (opciones.totalEsperado != null) {
      const diferencia = Math.abs(Number(guardado.montoTotal) - opciones.totalEsperado);
      if (diferencia > (opciones.tolerancia ?? 1)) {
        throw new Error(
          `El total calculado ($${pesos(Number(guardado.montoTotal))}) difiere del total del DTE ($${pesos(opciones.totalEsperado)}).`,
        );
      }
    }
    return contabilizarDocumentoCompraTx(tx, id, empresaId, ctx);
  });
}

/** Lleva un documento guardado a su estado siguiente: abre el pedido o contabiliza lo que genera asiento. */
async function finalizarDocumentoCompraTx(tx: Tx, id: string, empresaId: string, docTipo: DocumentoCompraTipo, ctx: AuditoriaCtx) {
  if (docTipo === "pedido") {
    await abrirPedidoCompraTx(tx, id, empresaId, ctx);
    return { abierto: true, contabilizado: false };
  }
  if (!GENERA_ASIENTO.has(docTipo)) throw new Error("Este tipo de documento no se finaliza.");
  await contabilizarDocumentoCompraTx(tx, id, empresaId, ctx);
  return { abierto: false, contabilizado: true };
}

export type ResultadoFinalizacion = { abierto: boolean; contabilizado: boolean };

/** Guarda el borrador y, si `finalizar`, lo abre (pedido) o contabiliza (resto) en la misma transacción. */
export async function guardarDocumentoCompraYFinalizar(
  id: string,
  empresaId: string,
  input: GuardarDocumentoCompraInput,
  ctx: AuditoriaCtx,
  finalizar: boolean,
): Promise<ResultadoFinalizacion> {
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    const guardado = await guardarDocumentoCompraTx(tx, id, empresaId, input, ctx);
    if (!finalizar) return { abierto: false, contabilizado: false };
    return finalizarDocumentoCompraTx(tx, id, empresaId, guardado.docTipo, ctx);
  });
}

/**
 * Crea el documento recién al guardar por primera vez (sin borradores vacíos) y, si `finalizar`,
 * lo abre o contabiliza. Todo en una transacción: si algo falla no queda nada guardado.
 */
export async function crearYGuardarDocumentoCompra(
  empresaId: string,
  input: GuardarDocumentoCompraInput,
  ctx: AuditoriaCtx,
  finalizar: boolean,
): Promise<{ docId: string } & ResultadoFinalizacion> {
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    const doc = await crearDocumentoCompraTx(
      tx,
      empresaId,
      {
        docTipo: input.docTipo,
        tipoDocumentoId: input.tipoDocumentoId,
        terceroId: input.terceroId,
        documentoBaseId: input.documentoBaseId,
      },
      ctx,
    );
    await guardarDocumentoCompraTx(tx, doc.id, empresaId, input, ctx);
    const estado = finalizar
      ? await finalizarDocumentoCompraTx(tx, doc.id, empresaId, input.docTipo, ctx)
      : { abierto: false, contabilizado: false };
    return { docId: doc.id, ...estado };
  });
}

export async function anularDocumentoCompra(
  id: string,
  empresaId: string,
  motivo: string,
  fechaReversa: string,
  ctx: AuditoriaCtx,
) {
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    const [doc] = await tx.select().from(documentosCompra).where(and(
      eq(documentosCompra.id, id),
      eq(documentosCompra.empresaId, empresaId),
    )).for("update");
    if (!doc) throw new Error("El documento no existe en esta empresa");
    if (doc.estado === "anulado") throw new Error("El documento ya está anulado");
    if (doc.estado === "borrador") {
      throw new Error("Para un documento pendiente usa Descartar.");
    }
    await exigirSinPrecioEntrega(tx, empresaId, [id]);
    if (await tienePagosAplicados(tx, empresaId, "compra", id)) {
      throw new Error("El documento tiene pagos aplicados: anula primero el pago.");
    }
    const dependientes = await tx
      .select({
        numeroInterno: documentosCompra.numeroInterno,
        estado: documentosCompra.estado,
      })
      .from(documentosCompra)
      .where(and(
        eq(documentosCompra.empresaId, empresaId),
        or(eq(documentosCompra.documentoBaseId, id), eq(documentosCompra.pedidoAnticipoId, id)),
      ));
    if (doc.docTipo === "anticipo" && (await aplicacionesVigentes(tx, empresaId, "anticipoId", [id])).length) {
      throw new Error("No se puede anular: el anticipo está descontado en una factura. Anula primero la factura.");
    }
    const dependienteActivo = dependientes.find((d) => d.estado !== "anulado");
    if (dependienteActivo) {
      throw new Error(
        `No se puede anular: el documento posterior ${dependienteActivo.numeroInterno ?? "sin número"} sigue activo. Anúlalo o descártalo primero.`,
      );
    }

    const fechaDocumento = doc.fechaContabilizacion ?? doc.fechaEmision;
    if (doc.asientoId && fechaReversa < fechaDocumento) {
      throw new Error("La fecha de reversa no puede ser anterior a la contabilización.");
    }

    let movimientosEntrada: { id: string }[] = [];
    if (doc.docTipo === "entrada_mercaderia") {
      const misLineas = await tx.select({
        cantidad: documentosCompraLineas.cantidad,
        pendiente: documentosCompraLineas.cantidadPendiente,
      }).from(documentosCompraLineas).where(eq(documentosCompraLineas.documentoCompraId, id));
      if (misLineas.some((l) => Number(l.pendiente) < Number(l.cantidad) - 0.000001)) {
        throw new Error("No se puede anular: hay mercadería ya facturada. Anula primero la factura.");
      }
      movimientosEntrada = await tx.select({ id: stockMovimientos.id }).from(stockMovimientos).where(and(
        eq(stockMovimientos.empresaId, empresaId),
        eq(stockMovimientos.origenTabla, "documentos_compra"),
        eq(stockMovimientos.origenId, id),
        eq(stockMovimientos.tipo, "entrada"),
      ));
    }

    let asientoReversaId: string | null = null;
    let correlativoReversa: number | null = null;
    if (doc.asientoId) await exigirSinConciliar(tx, doc.asientoId);
    if (doc.asientoId) {
      const periodo = await periodoDe(empresaId, fechaReversa, tx);
      if (!periodo) throw new Error("No hay un período contable para la fecha de reversa.");
      if (PERIODO_BLOQUEA_COMPRA.has(periodo.estado)) {
        throw new Error("El período de la reversa está bloqueado para compras; reábrelo para anular.");
      }
      const original = await tx.select().from(asientosLineas).where(eq(asientosLineas.asientoId, doc.asientoId));
      const [cab] = await tx.select().from(asientosContables).where(and(
        eq(asientosContables.id, doc.asientoId),
        eq(asientosContables.empresaId, empresaId),
      ));
      const anio = Number(fechaReversa.slice(0, 4));
      const correlativo = await siguienteCorrelativoAsiento(tx, empresaId, anio);
      const [reversa] = await tx.insert(asientosContables).values({
        empresaId,
        usuarioId: ctx.usuarioId,
        correlativo,
        fecha: fechaReversa,
        glosa: `Reversa: ${cab?.glosa ?? etiquetaDoc(doc)}`,
        tipo: "ajuste",
        origen: "anulación compra",
        estado: "contabilizado",
        documentoOrigenId: id,
        documentoOrigenTabla: "documentos_compra",
      }).returning();
      if (!reversa) throw new Error("No se pudo crear el asiento de reversa");
      await tx.insert(asientosLineas).values(original.map((l) => ({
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
        documentoReferenciaId: id,
      })));
      await registrarAuditoriaCreacionAsiento(tx, empresaId, reversa.id, { ...ctx, motivo });
      for (const movimiento of movimientosEntrada) {
        await aplicarReversaEntrada(tx, empresaId, movimiento.id, fechaReversa, reversa.id);
      }
      // La mercadería devuelta con una nota de crédito vuelve al stock, al costo con que salió.
      if (doc.docTipo === "nota_credito") {
        const devueltos = await tx.select({ id: stockMovimientos.id, productoId: stockMovimientos.productoId }).from(stockMovimientos).where(and(
          eq(stockMovimientos.empresaId, empresaId),
          eq(stockMovimientos.origenTabla, "documentos_compra"),
          eq(stockMovimientos.origenId, id),
          eq(stockMovimientos.tipo, "salida"),
        ));
        if (devueltos.length) {
          await exigirFechaAlDia(tx, empresaId, devueltos.map((m) => m.productoId), fechaReversa);
        }
        for (const movimiento of devueltos) {
          await aplicarReversaSalida(tx, empresaId, movimiento.id, fechaReversa, reversa.id);
        }
      }
      asientoReversaId = reversa.id;
      correlativoReversa = correlativo;
    }

    // Libera la reserva que este documento mantenía sobre su pedido o recepción.
    await devolverReservaDocumentoBase(tx, empresaId, doc);

    const [actualizado] = await tx.update(documentosCompra).set({
      estado: "anulado",
      asientoReversaId,
      motivoAnulacion: motivo,
      // Un saldo inicial anulado deja libre su folio, para poder cargarlo de nuevo bien.
      ...(doc.esApertura ? { folio: null, glosa: `${doc.glosa ?? "Saldo inicial"} · folio ${doc.folio} anulado` } : {}),
      updatedAt: new Date(),
    }).where(and(eq(documentosCompra.id, id), eq(documentosCompra.empresaId, empresaId))).returning();
      // El DTE de la bandeja que apuntaba a este saldo queda descartado: no se contabiliza solo.
      if (doc.esApertura) {
        await tx.update(siiDtesPendientes).set({ estado: "descartado", documentoId: null, resueltoEn: new Date() })
          .where(and(eq(siiDtesPendientes.empresaId, empresaId), eq(siiDtesPendientes.documentoId, id)));
      }
    await registrarAuditoria(tx, {
      empresaId,
      ctx: { ...ctx, motivo },
      tabla: "documentos_compra",
      registroId: id,
      etiqueta: etiquetaDoc(doc),
      accion: "cambio_estado",
      antes: { estado: doc.estado },
      despues: { estado: "anulado", fechaReversa, asientoReversa: correlativoReversa },
    });
    return actualizado!;
  });
}

export async function descartarBorradorDocumentoCompra(
  id: string,
  empresaId: string,
  motivo: string,
  ctx: AuditoriaCtx,
) {
  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    const [doc] = await tx.select().from(documentosCompra).where(and(
      eq(documentosCompra.id, id),
      eq(documentosCompra.empresaId, empresaId),
    )).for("update");
    if (!doc) throw new Error("El documento no existe en esta empresa.");
    if (doc.estado !== "borrador") throw new Error("Solo se puede descartar un documento pendiente.");
    await devolverReservaDocumentoBase(tx, empresaId, doc);
    const [actualizado] = await tx.update(documentosCompra).set({
      estado: "anulado",
      motivoAnulacion: motivo,
      updatedAt: new Date(),
    }).where(and(eq(documentosCompra.id, id), eq(documentosCompra.empresaId, empresaId))).returning();
    await registrarAuditoria(tx, {
      empresaId,
      ctx: { ...ctx, motivo },
      tabla: "documentos_compra",
      registroId: id,
      etiqueta: etiquetaDoc(doc),
      accion: "cambio_estado",
      antes: { estado: "borrador" },
      despues: { estado: "anulado" },
    });
    return actualizado!;
  });
}

/**
 * Fechas editables de una factura ya contabilizada: vencimiento y contabilización. Mover la
 * fecha de contabilización mueve también la fecha del asiento; el correlativo del asiento es
 * anual, así que solo se admite dentro del mismo año y entre períodos abiertos.
 */
export async function actualizarFechasDocumentoCompra(
  id: string,
  empresaId: string,
  input: { fechaVencimiento: string; fechaContabilizacion: string },
  ctx?: AuditoriaCtx,
) {
  const [antes] = await db
    .select()
    .from(documentosCompra)
    .where(and(eq(documentosCompra.id, id), eq(documentosCompra.empresaId, empresaId)));
  if (!antes) throw new Error("El documento no existe en esta empresa");
  if (antes.estado !== "contabilizado" || !antes.asientoId) {
    throw new Error("Solo se editan las fechas de un documento contabilizado");
  }
  if (input.fechaVencimiento < antes.fechaEmision) {
    throw new Error("La fecha de vencimiento no puede ser anterior a la de emisión");
  }
  const actual = antes.fechaContabilizacion ?? antes.fechaEmision;
  const mueveAsiento = input.fechaContabilizacion !== actual;
  if (mueveAsiento) {
    if (input.fechaContabilizacion.slice(0, 4) !== actual.slice(0, 4)) {
      throw new Error("La fecha de contabilización debe quedar en el mismo año (el correlativo del asiento es anual)");
    }
    for (const [fecha, cual] of [[actual, "actual"], [input.fechaContabilizacion, "nueva"]] as const) {
      const per = await periodoDe(empresaId, fecha);
      if (!per) throw new Error(`No hay un período contable para la fecha de contabilización ${cual}.`);
      if (PERIODO_BLOQUEA_COMPRA.has(per.estado)) {
        throw new Error(
          `El período ${per.anio}-${String(per.mes).padStart(2, "0")} (fecha ${cual}) está bloqueado para compras.`,
        );
      }
    }
  }

  return db.transaction(async (tx) => {
    await bloquearOperaciones(tx, empresaId);
    const [ahora] = await tx.select().from(documentosCompra).where(eq(documentosCompra.id, id));
    if (ahora?.fechaContabilizacion !== antes.fechaContabilizacion || ahora?.estado !== antes.estado || ahora?.asientoId !== antes.asientoId) {
      throw new Error("El documento cambió mientras lo editabas. Actualiza la pantalla e inténtalo de nuevo.");
    }
    // Anticipos que toca el cambio de fecha, y cómo estaban cubiertos antes de moverlo.
    const aplicados = await tx.select({ id: compraAnticiposAplicaciones.anticipoId }).from(compraAnticiposAplicaciones)
      .where(eq(compraAnticiposAplicaciones.facturaId, id));
    const anticipoIds = antes.docTipo === "anticipo" ? [id] : aplicados.map((x) => x.id);
    const cubiertoAntes = await descubiertoDeAnticipos(tx, empresaId, anticipoIds);
    if (mueveAsiento) {
      await exigirSinPrecioEntrega(tx, empresaId, [id]);
      await exigirSinConciliar(tx, antes.asientoId!);
      await tx
        .update(asientosContables)
        .set({ fecha: input.fechaContabilizacion, updatedAt: new Date() })
        .where(and(eq(asientosContables.id, antes.asientoId!), eq(asientosContables.empresaId, empresaId)));
    }
    const [doc] = await tx
      .update(documentosCompra)
      .set({
        fechaVencimiento: input.fechaVencimiento,
        fechaContabilizacion: input.fechaContabilizacion,
        updatedAt: new Date(),
      })
      .where(and(eq(documentosCompra.id, id), eq(documentosCompra.empresaId, empresaId)))
      .returning();
    if (!doc) throw new Error("No se pudo actualizar el documento");
    if (mueveAsiento && agravaDescubierto(cubiertoAntes, await descubiertoDeAnticipos(tx, empresaId, anticipoIds))) {
      throw new Error("Con esa fecha la factura descontaría un anticipo que todavía no estaba pagado.");
    }
    if (ctx) {
      await registrarAuditoria(tx, {
        empresaId,
        ctx,
        tabla: "documentos_compra",
        registroId: doc.id,
        etiqueta: etiquetaDoc(doc),
        accion: "editar",
        antes: { fechaVencimiento: antes.fechaVencimiento, fechaContabilizacion: antes.fechaContabilizacion },
        despues: { fechaVencimiento: doc.fechaVencimiento, fechaContabilizacion: doc.fechaContabilizacion },
      });
    }
    return doc;
  });
}
