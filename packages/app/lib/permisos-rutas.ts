import type { Permiso } from "@erp/shared";

/**
 * Permiso para entrar a cada pantalla del panel, por prefijo de ruta (lo que va después de
 * `/panel/[empresaId]`). Gana el prefijo más largo. Lo usan las páginas (`exigirVerRuta`) y el
 * menú lateral y el buscador, para no ofrecer lo que la persona no puede abrir.
 * Sin entrada (Resumen, Capacitación): la ve cualquiera con acceso a la empresa.
 */
const RUTAS: readonly (readonly [string, Permiso])[] = [
  ["/configuracion/empresa", "config.empresa.ver"],
  ["/configuracion/visualizacion", "config.empresa.ver"],
  ["/configuracion/carga-inicial", "config.empresa.ver"],
  ["/configuracion/auditoria", "config.auditoria.ver"],
  ["/configuracion/usuarios", "config.usuarios.gestionar"],
  ["/configuracion/monedas", "config.monedas.ver"],
  ["/configuracion/tipos-cambio", "config.monedas.ver"],
  ["/configuracion/impuestos", "config.impuestos.ver"],
  ["/configuracion/periodos", "contabilidad.periodos.ver"],
  ["/configuracion/plan-cuentas", "contabilidad.plan-cuentas.ver"],
  ["/configuracion/determinacion-cuentas", "contabilidad.determinacion.ver"],
  ["/configuracion/categorias", "contabilidad.categorias.ver"],
  ["/configuracion/centros-costo", "contabilidad.centros-costo.ver"],
  ["/configuracion/cierre-ejercicio", "contabilidad.cierre.ver"],
  ["/configuracion/cuentas-bancarias", "tesoreria.configuracion.ver"],
  ["/configuracion/metodos-pago", "tesoreria.configuracion.ver"],
  ["/configuracion/cartolas-formatos", "bancos.formatos.ver"],
  ["/configuracion/sii", "integraciones.sii.ver"],
  ["/contabilidad/asientos", "contabilidad.asientos.ver"],
  ["/contabilidad/asientos/nuevo", "contabilidad.asientos.crear"],
  ["/informes/balance", "contabilidad.informes.ver"],
  ["/informes/estado-resultados", "contabilidad.informes.ver"],
  ["/informes/activos-fijos", "activos-fijos.activos.ver"],
  ["/informes/activos-fijos-conciliacion", "activos-fijos.activos.ver"],
  ["/maestros/terceros", "socios.terceros.ver"],
  ["/maestros/grupos-terceros", "socios.grupos.ver"],
  ["/inventario/productos", "inventario.productos.ver"],
  ["/inventario/grupos-productos", "inventario.grupos.ver"],
  ["/inventario/stock", "inventario.stock.ver"],
  ["/inventario/almacenes", "inventario.almacenes.ver"],
  ["/inventario/traslados", "inventario.traslados.ver"],
  ["/inventario/entradas", "inventario.entradas.ver"],
  ["/inventario/salidas", "inventario.salidas.ver"],
  ["/inventario/conceptos-ajuste", "inventario.conceptos.ver"],
  ["/inventario/revalorizaciones", "inventario.revalorizaciones.ver"],
  ["/activos-fijos/activos", "activos-fijos.activos.ver"],
  ["/activos-fijos/documentos", "activos-fijos.activos.ver"],
  ["/activos-fijos/depreciacion", "activos-fijos.activos.ver"],
  ["/activos-fijos/clases", "activos-fijos.configuracion.ver"],
  ["/activos-fijos/vidas-utiles", "activos-fijos.configuracion.ver"],
  ["/activos-fijos/correccion-monetaria", "activos-fijos.tributario.ver"],
  ["/activos-fijos/cierre", "activos-fijos.cierre.ver"],
  ["/tesoreria/pagos-recibidos", "tesoreria.pagos.ver"],
  ["/tesoreria/pagos-efectuados", "tesoreria.pagos.ver"],
  ["/tesoreria/pagos-recibidos/nuevo", "tesoreria.pagos.crear"],
  ["/tesoreria/pagos-efectuados/nuevo", "tesoreria.pagos.crear"],
  ["/tesoreria/cheques", "tesoreria.cheques.ver"],
  ["/tesoreria/depositos", "tesoreria.cheques.ver"],
  ["/tesoreria/cartolas", "bancos.cartolas.ver"],
  ["/tesoreria/conciliacion", "bancos.conciliacion.ver"],
  ["/ventas/bandeja-sii", "integraciones.sii-bandeja.ver"],
  ["/compras/bandeja-sii", "integraciones.sii-bandeja.ver"],
  ["/ventas", "ventas.documentos.ver"],
  ["/compras", "compras.documentos.ver"],
];

const POR_LARGO = [...RUTAS].sort((a, b) => b[0].length - a[0].length);

/** Permiso que exige una ruta del panel (relativa a `/panel/[empresaId]`), o null si no exige ninguno. */
export function permisoDeRuta(ruta: string): Permiso | null {
  for (const [prefijo, permiso] of POR_LARGO) {
    if (ruta === prefijo || ruta.startsWith(`${prefijo}/`)) return permiso;
  }
  return null;
}

/** Rutas sin permiso propio a propósito: el test exige que toda otra página tenga uno. */
export const RUTAS_LIBRES = ["", "/capacitacion"] as const;
