import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { boolean, date, index, integer, numeric, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { idColumn, montoColumn, timestampsColumns } from "./columns.helpers";
import { documentoCompraEstadoEnum, documentoCompraTipoEnum, documentoModalidadEnum } from "./enums";
import { asientosContables } from "./asientos-contables";
import { carpetasImportacion } from "./carpetas-importacion";
import { empresas } from "./empresas";
import { monedas } from "./monedas";
import { terceros } from "./terceros";
import { tiposDocumento } from "./tipos-documento";
import { usuarios } from "./usuarios";

/**
 * Módulo de Compras — cabecera. Un solo modelo para todo el flujo documental
 * (`docTipo`: pedido / entrada de mercadería / factura / NC / ND), espejo de
 * `documentos_venta`. `numeroInterno` = serie `compra/<docTipo>`. Las facturas/NC/ND
 * generan asiento al contabilizar; el pedido solo controla el saldo pendiente por línea
 * (`documentos_compra_lineas.cantidadPendiente`).
 */
export const documentosCompra = pgTable(
  "documentos_compra",
  {
    id: idColumn(),
    empresaId: uuid("empresa_id")
      .notNull()
      .references(() => empresas.id, { onDelete: "cascade" }),
    docTipo: documentoCompraTipoEnum("doc_tipo").notNull(),
    modalidad: documentoModalidadEnum("modalidad").notNull().default("Artículo"),
    numeroInterno: text("numero_interno"),
    /** Tipo SII del documento; nulo en el pedido (OC), que no es documento tributario. */
    tipoDocumentoId: uuid("tipo_documento_id").references(() => tiposDocumento.id, {
      onDelete: "restrict",
    }),
    terceroId: uuid("tercero_id")
      .notNull()
      .references(() => terceros.id, { onDelete: "restrict" }),
    folio: text("folio"),
    fechaEmision: date("fecha_emision").notNull(),
    fechaVencimiento: date("fecha_vencimiento"),
    fechaContabilizacion: date("fecha_contabilizacion"),
    numAtCard: text("num_at_card"),
    monedaId: uuid("moneda_id")
      .notNull()
      .references(() => monedas.id, { onDelete: "restrict" }),
    tipoCambio: numeric("tipo_cambio", { precision: 18, scale: 6 }).notNull().default("1"),
    descuentoGlobalPct: numeric("descuento_global_pct", { precision: 5, scale: 2 })
      .notNull()
      .default("0"),
    condicionPagoDias: integer("condicion_pago_dias"),
    montoNeto: montoColumn("monto_neto").notNull().default("0"),
    montoExento: montoColumn("monto_exento").notNull().default("0"),
    montoImpuesto: montoColumn("monto_impuesto").notNull().default("0"),
    montoIvaNoRecuperable: montoColumn("monto_iva_no_recuperable").notNull().default("0"),
    montoTotal: montoColumn("monto_total").notNull().default("0"),
    glosa: text("glosa"),
    estado: documentoCompraEstadoEnum("estado").notNull().default("borrador"),
    /** Documento de origen (p. ej. el pedido del que se trajo esta factura). */
    documentoBaseId: uuid("documento_base_id").references(
      (): AnyPgColumn => documentosCompra.id,
      { onDelete: "set null" },
    ),
    /** Orden de compra por la que se pidió un anticipo (no consume sus cantidades). */
    pedidoAnticipoId: uuid("pedido_anticipo_id").references((): AnyPgColumn => documentosCompra.id, {
      onDelete: "set null",
    }),
    carpetaId: uuid("carpeta_id").references(() => carpetasImportacion.id, { onDelete: "set null" }),
    asientoId: uuid("asiento_id").references(() => asientosContables.id, { onDelete: "set null" }),
    asientoReversaId: uuid("asiento_reversa_id").references(() => asientosContables.id, { onDelete: "set null" }),
    usuarioCreacionId: uuid("usuario_creacion_id").references(() => usuarios.id, {
      onDelete: "set null",
    }),
    usuarioContabilizacionId: uuid("usuario_contabilizacion_id").references(() => usuarios.id, {
      onDelete: "set null",
    }),
    motivoAnulacion: text("motivo_anulacion"),
    /** Saldo anterior al sistema (carga inicial): sin líneas ni IVA; no es una venta ni una compra del período. */
    esApertura: boolean("es_apertura").notNull().default(false),
    /** Estado del documento en el Registro de Compras del SII (importación RCV). */
    estadoRcv: text("estado_rcv"),
    siiTrackId: text("sii_track_id"),
    ...timestampsColumns,
  },
  (t) => [
    index("documentos_compra_empresa_tipo_estado_idx").on(t.empresaId, t.docTipo, t.estado),
    index("documentos_compra_empresa_tercero_idx").on(t.empresaId, t.terceroId),
    uniqueIndex("documentos_compra_empresa_prov_tipo_folio_unique")
      .on(t.empresaId, t.terceroId, t.tipoDocumentoId, t.folio)
      .where(sql`${t.folio} is not null`),
  ],
);

/**
 * Anticipos descontados en una factura. Solo cuentan los de facturas contabilizadas: al anular
 * la factura quedan libres. Los montos funcionales se fijan al contabilizar.
 */
export const compraAnticiposAplicaciones = pgTable("compra_anticipos_aplicaciones", {
  id: idColumn(),
  facturaId: uuid("factura_id")
    .notNull()
    .references(() => documentosCompra.id, { onDelete: "cascade" }),
  anticipoId: uuid("anticipo_id")
    .notNull()
    .references(() => documentosCompra.id, { onDelete: "restrict" }),
  /** En la moneda de ambos documentos. */
  monto: montoColumn("monto").notNull(),
  /** Lo que descarga de la cuenta por pagar (a la tasa de la factura). */
  montoProveedorFuncional: montoColumn("monto_proveedor_funcional"),
  /** Lo que descarga de la cuenta de anticipos (a la tasa del anticipo). */
  montoAnticipoFuncional: montoColumn("monto_anticipo_funcional"),
});

/** Datos propios de una declaración de ingreso (el IVA y el total van en la cabecera). */
export const compraDin = pgTable("compra_din", {
  documentoId: uuid("documento_id")
    .primaryKey()
    .references(() => documentosCompra.id, { onDelete: "cascade" }),
  cifUsd: montoColumn("cif_usd"),
  cif: montoColumn("cif").notNull().default("0"),
  derecho: montoColumn("derecho").notNull().default("0"),
  otros: montoColumn("otros").notNull().default("0"),
});
