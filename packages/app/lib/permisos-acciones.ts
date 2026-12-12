import type { Permiso } from "@erp/shared";

/**
 * Permiso que exige cada Server Action con `requirePermiso` (antes, `requireRolEnEmpresa` por rol).
 * Su test lee el código de las acciones y comprueba que cada una exige el permiso de aquí y que
 * los perfiles base conservan el acceso que daban los roles.
 *
 * `cambiarEstadoPeriodoAction` exige además `contabilidad.periodos.reabrir` cuando reabre un período.
 */
export const PERMISO_DE_ACCION: Record<string, Permiso> = {
  // Ventas
  guardarDocumentoVentaAction: "ventas.documentos.crear",
  crearYGuardarDocumentoVentaAction: "ventas.documentos.crear",
  emitirNotaCreditoDesdeFacturaAction: "ventas.documentos.crear",
  reintentarFacturaPendienteAction: "ventas.documentos.crear",
  actualizarFechasDocumentoVentaAction: "ventas.documentos.editar",
  descartarFacturaPendienteAction: "ventas.documentos.editar",
  anularDocumentoVentaAction: "ventas.documentos.anular",
  verAsientoVentaAction: "ventas.documentos.consultar",
  historialDocumentoVentaAction: "ventas.documentos.consultar",

  // Compras
  guardarDocumentoCompraAction: "compras.documentos.crear",
  crearYGuardarDocumentoCompraAction: "compras.documentos.crear",
  traerDesdeDocumentoAction: "compras.documentos.crear",
  crearAnticipoCompraAction: "compras.documentos.crear",
  crearCarpetaImportacionAction: "compras.documentos.crear",
  crearDinAction: "compras.documentos.crear",
  cambiarEstadoCarpetaAction: "compras.documentos.editar",
  asignarCarpetaAction: "compras.documentos.editar",
  vistaPreviaPrecioEntregaAction: "compras.documentos.crear",
  crearPrecioEntregaAction: "compras.documentos.crear",
  anularPrecioEntregaAction: "compras.documentos.anular",
  anticiposDisponiblesAction: "compras.documentos.crear",
  reintentarFacturaCompraPendienteAction: "compras.documentos.crear",
  actualizarFechasDocumentoCompraAction: "compras.documentos.editar",
  cerrarPedidoCompraAction: "compras.documentos.editar",
  descartarDocumentoCompraPendienteAction: "compras.documentos.editar",
  registrarAceptacionReclamoAction: "compras.documentos.editar",
  anularDocumentoCompraAction: "compras.documentos.anular",
  verAsientoCompraAction: "compras.documentos.consultar",
  historialDocumentoCompraAction: "compras.documentos.consultar",
  verEventosDocumentoCompraAction: "compras.documentos.consultar",

  // Contabilidad
  guardarAsientoManualAction: "contabilidad.asientos.crear",
  eliminarBorradorAsientoAction: "contabilidad.asientos.editar",
  anularAsientoAction: "contabilidad.asientos.anular",
  ejecutarReversionesAction: "contabilidad.asientos.anular",
  crearCuentaAction: "contabilidad.plan-cuentas.editar",
  editarCuentaAction: "contabilidad.plan-cuentas.editar",
  crearCentroCostoAction: "contabilidad.centros-costo.editar",
  editarCentroCostoAction: "contabilidad.centros-costo.editar",
  crearCategoriaAction: "contabilidad.categorias.editar",
  editarCategoriaAction: "contabilidad.categorias.editar",
  guardarReglaDeterminacionAction: "contabilidad.determinacion.editar",
  completarReglasSugeridasAction: "contabilidad.determinacion.editar",
  generarEjercicioAction: "contabilidad.periodos.gestionar",
  cambiarEstadoPeriodoAction: "contabilidad.periodos.gestionar",
  cerrarEjercicioAction: "contabilidad.cierre.ejecutar",
  reabrirEjercicioAction: "contabilidad.cierre.ejecutar",
  mapaRelacionesAction: "contabilidad.relaciones.consultar",

  // Tesorería
  documentosAbiertosAction: "tesoreria.pagos.crear",
  registrarPagoAction: "tesoreria.pagos.crear",
  anularPagoAction: "tesoreria.pagos.anular",
  historialPagoAction: "tesoreria.pagos.consultar",
  depositarChequesAction: "tesoreria.cheques.gestionar",
  anularDepositoAction: "tesoreria.cheques.gestionar",
  protestarChequeAction: "tesoreria.cheques.gestionar",
  historialDepositoAction: "tesoreria.cheques.consultar",
  historialChequeAction: "tesoreria.cheques.consultar",
  guardarCuentaBancariaAction: "tesoreria.configuracion.editar",
  guardarMetodoPagoAction: "tesoreria.configuracion.editar",

  // Bancos
  previsualizarCartolaAction: "bancos.cartolas.importar",
  confirmarImportacionCartolaAction: "bancos.cartolas.importar",
  agregarMovimientoManualAction: "bancos.cartolas.importar",
  listarCartolasAction: "bancos.cartolas.consultar",
  obtenerCartolaAction: "bancos.cartolas.consultar",
  guardarFormatoCartolaAction: "bancos.formatos.editar",
  listarFormatosCartolaAction: "bancos.formatos.consultar",

  // Socios de negocio
  crearTerceroAction: "socios.terceros.editar",
  editarTerceroAction: "socios.terceros.editar",
  crearContactoAction: "socios.terceros.editar",
  editarContactoAction: "socios.terceros.editar",
  eliminarContactoAction: "socios.terceros.editar",
  crearDireccionAction: "socios.terceros.editar",
  editarDireccionAction: "socios.terceros.editar",
  eliminarDireccionAction: "socios.terceros.editar",
  crearCuentaBancariaAction: "socios.terceros.editar",
  editarCuentaBancariaAction: "socios.terceros.editar",
  eliminarCuentaBancariaAction: "socios.terceros.editar",
  crearGrupoTerceroAction: "socios.grupos.editar",
  editarGrupoTerceroAction: "socios.grupos.editar",
  eliminarGrupoTerceroAction: "socios.grupos.editar",

  // Inventario
  crearProductoAction: "inventario.productos.editar",
  editarProductoAction: "inventario.productos.editar",
  crearProductoGrupoAction: "inventario.grupos.editar",
  editarProductoGrupoAction: "inventario.grupos.editar",
  crearAlmacenAction: "inventario.almacenes.editar",
  editarAlmacenAction: "inventario.almacenes.editar",

  // Activo fijo
  crearActivoFijoAction: "activos-fijos.activos.editar",
  editarActivoFijoAction: "activos-fijos.activos.editar",
  capitalizarActivoAction: "activos-fijos.activos.editar",
  registrarMejoraAction: "activos-fijos.activos.editar",
  activarObraEnCursoAction: "activos-fijos.activos.editar",
  transferirCentroCostoAction: "activos-fijos.activos.editar",
  transferirClaseAction: "activos-fijos.activos.editar",
  ejecutarDepreciacionAction: "activos-fijos.activos.procesar",
  registrarDepreciacionManualAction: "activos-fijos.activos.procesar",
  bajarActivoAction: "activos-fijos.activos.procesar",
  anularDocumentoActivoFijoAction: "activos-fijos.activos.anular",
  pronosticoDepreciacionAction: "activos-fijos.activos.consultar",
  historialActivoFijoAction: "activos-fijos.activos.consultar",
  crearClaseActivoFijoAction: "activos-fijos.configuracion.editar",
  editarClaseActivoFijoAction: "activos-fijos.configuracion.editar",
  guardarCuentasClaseAction: "activos-fijos.configuracion.editar",
  crearVidaUtilSiiAction: "activos-fijos.configuracion.editar",
  guardarFactorCorreccionMonetariaAction: "activos-fijos.configuracion.editar",
  aplicarCorreccionMonetariaAction: "activos-fijos.tributario.procesar",
  calcularDdanAction: "activos-fijos.tributario.procesar",
  cerrarEjercicioActivoFijoAction: "activos-fijos.cierre.ejecutar",
  reabrirEjercicioActivoFijoAction: "activos-fijos.cierre.ejecutar",

  // Integraciones
  obtenerEstadoSiiAction: "integraciones.sii.consultar",
  guardarCredencialesSiiAction: "integraciones.sii.configurar",
  probarConexionSiiAction: "integraciones.sii.configurar",
  probarDescargaXmlDteAction: "integraciones.sii.configurar",
  cargarBandejaAction: "integraciones.sii-bandeja.consultar",
  descargarXmlAhoraAction: "integraciones.sii-bandeja.gestionar",
  cambiarEstadoBandejaAction: "integraciones.sii-bandeja.gestionar",

  // Administración de la empresa
  editarEmpresaAction: "config.empresa.editar",
  editarVisualizacionAction: "config.empresa.editar",
  crearMonedaAction: "config.monedas.editar",
  editarMonedaAction: "config.monedas.editar",
  eliminarMonedaAction: "config.monedas.editar",
  guardarTiposCambioAction: "config.monedas.editar",
  crearImpuestoAction: "config.impuestos.editar",
  editarImpuestoAction: "config.impuestos.editar",
  eliminarImpuestoAction: "config.impuestos.editar",
};
