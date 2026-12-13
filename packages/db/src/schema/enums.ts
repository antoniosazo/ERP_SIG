import { pgEnum } from "drizzle-orm/pg-core";
import {
  AJUSTE_STOCK_CLASE,
  ACTIVO_FIJO_DOC_ESTADO,
  ACTIVO_FIJO_DOC_TIPO,
  ACTIVO_FIJO_ESTADO,
  ACTIVO_FIJO_METODO_DEP,
  ACTIVO_FIJO_REGIMEN_DEPRECIACION,
  ACTIVO_FIJO_REGLA_BAJA,
  ACTIVO_FIJO_REGLA_INICIO,
  ACTIVO_FIJO_TIPO,
  ASIENTO_ESTADO,
  ASIENTO_TIPO,
  AUDITORIA_ACCION,
  CATEGORIA_APLICA_A,
  CLASE_CUENTA,
  CLASIFICACION_CORRIENTE,
  CUENTA_BANCARIA_TIPO,
  CARTOLA_TIPO_ARCHIVO,
  CARTOLA_CODIFICACION,
  CARTOLA_FORMATO_FECHA,
  CARTOLA_FORMATO_NUMERO,
  CARTOLA_REGLA_SIGNO,
  CARTOLA_CAMPO_DESTINO,
  CARTOLA_ORIGEN,
  CARTOLA_ESTADO,
  CARTOLA_MOVIMIENTO_ESTADO,
  DIRECCION_TIPO,
  DOCUMENTO_COMPRA_ESTADO,
  CARPETA_IMPORTACION_ESTADO,
  CRITERIO_REPARTO,
  PRECIO_ENTREGA_ESTADO,
  DOCUMENTO_COMPRA_TIPO,
  CHEQUE_ESTADO,
  CHEQUE_TIPO,
  DOCUMENTO_MODALIDAD,
  METODO_PAGO_SENTIDO,
  PAGO_ESTADO,
  PAGO_TIPO,
  METODO_PAGO_TIPO,
  DOCUMENTO_VENTA_CLASE,
  DOCUMENTO_VENTA_ESTADO,
  EMPRESA_ESTADO,
  IMPUESTO_TIPO,
  IVA_RECUPERABLE,
  SERIE_AMBITO,
  LIBRO_CONTABLE,
  MONEDA_TIPO,
  METODO_VALORACION,
  SII_AMBIENTE,
  SII_METODO_AUTH,
  STOCK_MOVIMIENTO_TIPO,
  TIPO_FACTURADOR,
  NATURALEZA_CUENTA,
  PERIODO_ESTADO,
  PRODUCTO_TIPO,
  TIPO_CUENTA,
  CUENTA_MODO_MONEDA,
  DETERMINACION_CONTEXTO,
  DETERMINACION_ROL,
  ROL,
  TIPO_CAMBIO_ORIGEN,
  TIPO_OPERACION_DOCUMENTO,
  TIPO_TERCERO,
} from "@erp/shared";

export const empresaEstadoEnum = pgEnum("empresa_estado", [...EMPRESA_ESTADO]);
export const monedaTipoEnum = pgEnum("moneda_tipo", [...MONEDA_TIPO]);
export const tipoCambioOrigenEnum = pgEnum("tipo_cambio_origen", [...TIPO_CAMBIO_ORIGEN]);
export const periodoEstadoEnum = pgEnum("periodo_estado", [...PERIODO_ESTADO]);
export const claseCuentaEnum = pgEnum("clase_cuenta", [...CLASE_CUENTA]);
export const naturalezaCuentaEnum = pgEnum("naturaleza_cuenta", [...NATURALEZA_CUENTA]);
export const tipoCuentaEnum = pgEnum("tipo_cuenta", [...TIPO_CUENTA]);
export const clasificacionCorrienteEnum = pgEnum("clasificacion_corriente", [
  ...CLASIFICACION_CORRIENTE,
]);
export const tipoOperacionDocumentoEnum = pgEnum("tipo_operacion_documento", [
  ...TIPO_OPERACION_DOCUMENTO,
]);
export const tipoTerceroEnum = pgEnum("tipo_tercero", [...TIPO_TERCERO]);
export const categoriaAplicaAEnum = pgEnum("categoria_aplica_a", [...CATEGORIA_APLICA_A]);
export const ivaRecuperableEnum = pgEnum("iva_recuperable", [...IVA_RECUPERABLE]);
export const asientoTipoEnum = pgEnum("asiento_tipo", [...ASIENTO_TIPO]);
export const asientoEstadoEnum = pgEnum("asiento_estado", [...ASIENTO_ESTADO]);
export const libroContableEnum = pgEnum("libro_contable", [...LIBRO_CONTABLE]);
export const rolEnum = pgEnum("rol", [...ROL]);
export const auditoriaAccionEnum = pgEnum("auditoria_accion", [...AUDITORIA_ACCION]);
export const impuestoTipoEnum = pgEnum("impuesto_tipo", [...IMPUESTO_TIPO]);
export const direccionTipoEnum = pgEnum("direccion_tipo", [...DIRECCION_TIPO]);
export const cuentaBancariaTipoEnum = pgEnum("cuenta_bancaria_tipo", [...CUENTA_BANCARIA_TIPO]);
export const cartolaTipoArchivoEnum = pgEnum("cartola_tipo_archivo", [...CARTOLA_TIPO_ARCHIVO]);
export const cartolaCodificacionEnum = pgEnum("cartola_codificacion", [...CARTOLA_CODIFICACION]);
export const cartolaFormatoFechaEnum = pgEnum("cartola_formato_fecha", [...CARTOLA_FORMATO_FECHA]);
export const cartolaFormatoNumeroEnum = pgEnum("cartola_formato_numero", [...CARTOLA_FORMATO_NUMERO]);
export const cartolaReglaSignoEnum = pgEnum("cartola_regla_signo", [...CARTOLA_REGLA_SIGNO]);
export const cartolaCampoDestinoEnum = pgEnum("cartola_campo_destino", [...CARTOLA_CAMPO_DESTINO]);
export const cartolaOrigenEnum = pgEnum("cartola_origen", [...CARTOLA_ORIGEN]);
export const cartolaEstadoEnum = pgEnum("cartola_estado", [...CARTOLA_ESTADO]);
export const cartolaMovimientoEstadoEnum = pgEnum("cartola_movimiento_estado", [
  ...CARTOLA_MOVIMIENTO_ESTADO,
]);
export const serieAmbitoEnum = pgEnum("serie_ambito", [...SERIE_AMBITO]);
export const documentoVentaClaseEnum = pgEnum("documento_venta_clase", [...DOCUMENTO_VENTA_CLASE]);
export const documentoVentaEstadoEnum = pgEnum("documento_venta_estado", [
  ...DOCUMENTO_VENTA_ESTADO,
]);
export const carpetaImportacionEstadoEnum = pgEnum("carpeta_importacion_estado", [...CARPETA_IMPORTACION_ESTADO]);

export const criterioRepartoEnum = pgEnum("criterio_reparto", [...CRITERIO_REPARTO]);
export const precioEntregaEstadoEnum = pgEnum("precio_entrega_estado", [...PRECIO_ENTREGA_ESTADO]);

export const documentoCompraTipoEnum = pgEnum("documento_compra_tipo", [
  ...DOCUMENTO_COMPRA_TIPO,
]);
export const documentoCompraEstadoEnum = pgEnum("documento_compra_estado", [
  ...DOCUMENTO_COMPRA_ESTADO,
]);
export const productoTipoEnum = pgEnum("producto_tipo", [...PRODUCTO_TIPO]);
export const metodoValoracionEnum = pgEnum("metodo_valoracion", [...METODO_VALORACION]);
export const stockMovimientoTipoEnum = pgEnum("stock_movimiento_tipo", [
  ...STOCK_MOVIMIENTO_TIPO,
]);
export const ajusteStockClaseEnum = pgEnum("ajuste_stock_clase", [...AJUSTE_STOCK_CLASE]);
export const siiAmbienteEnum = pgEnum("sii_ambiente", [...SII_AMBIENTE]);
export const siiMetodoAuthEnum = pgEnum("sii_metodo_auth", [...SII_METODO_AUTH]);
export const tipoFacturadorEnum = pgEnum("tipo_facturador", [...TIPO_FACTURADOR]);
export const cuentaModoMonedaEnum = pgEnum("cuenta_modo_moneda", [...CUENTA_MODO_MONEDA]);
export const determinacionContextoEnum = pgEnum("determinacion_contexto", [
  ...DETERMINACION_CONTEXTO,
]);
export const determinacionRolEnum = pgEnum("determinacion_rol", [...DETERMINACION_ROL]);

export const documentoModalidadEnum = pgEnum("documento_modalidad", [...DOCUMENTO_MODALIDAD]);

export const metodoPagoTipoEnum = pgEnum("metodo_pago_tipo", [...METODO_PAGO_TIPO]);
export const metodoPagoSentidoEnum = pgEnum("metodo_pago_sentido", [...METODO_PAGO_SENTIDO]);

export const pagoTipoEnum = pgEnum("pago_tipo", [...PAGO_TIPO]);
export const pagoEstadoEnum = pgEnum("pago_estado", [...PAGO_ESTADO]);

export const chequeTipoEnum = pgEnum("cheque_tipo", [...CHEQUE_TIPO]);
export const chequeEstadoEnum = pgEnum("cheque_estado", [...CHEQUE_ESTADO]);

export const activoFijoEstadoEnum = pgEnum("activo_fijo_estado", [...ACTIVO_FIJO_ESTADO]);
export const activoFijoTipoEnum = pgEnum("activo_fijo_tipo", [...ACTIVO_FIJO_TIPO]);
export const activoFijoMetodoDepEnum = pgEnum("activo_fijo_metodo_dep", [...ACTIVO_FIJO_METODO_DEP]);
export const activoFijoReglaInicioEnum = pgEnum("activo_fijo_regla_inicio", [...ACTIVO_FIJO_REGLA_INICIO]);
export const activoFijoReglaBajaEnum = pgEnum("activo_fijo_regla_baja", [...ACTIVO_FIJO_REGLA_BAJA]);
export const activoFijoDocTipoEnum = pgEnum("activo_fijo_doc_tipo", [...ACTIVO_FIJO_DOC_TIPO]);
export const activoFijoDocEstadoEnum = pgEnum("activo_fijo_doc_estado", [...ACTIVO_FIJO_DOC_ESTADO]);
export const activoFijoRegimenDepreciacionEnum = pgEnum("activo_fijo_regimen_depreciacion", [
  ...ACTIVO_FIJO_REGIMEN_DEPRECIACION,
]);
