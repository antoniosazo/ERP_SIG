import type { DeterminacionContexto, DeterminacionRol } from "@erp/shared";

/** Reglas generales de imputación, con el nombre que ve la persona. */
export const FILAS_DETERMINACION: { contexto: DeterminacionContexto; rol: DeterminacionRol; label: string; ayuda: string }[] = [
  { contexto: "venta", rol: "cuenta_por_cobrar", label: "Cuenta por cobrar (general)", ayuda: "Fallback cuando el cliente no tiene cuenta puente." },
  { contexto: "venta", rol: "ingreso", label: "Ingreso por ventas (general)", ayuda: "Cuenta de ingreso por defecto." },
  { contexto: "venta", rol: "ingreso_exento", label: "Ingreso exento (general)", ayuda: "Ingreso para líneas exentas." },
  { contexto: "venta", rol: "descuento_venta", label: "Descuentos sobre ventas", ayuda: "Contrapartida de descuentos comerciales." },
  { contexto: "venta", rol: "costo_venta", label: "Costo de venta (general)", ayuda: "Cuenta de resultado del asiento de costo al vender inventario." },
  { contexto: "compra", rol: "cuenta_por_pagar", label: "Cuenta por pagar (general)", ayuda: "Fallback cuando el proveedor no tiene cuenta puente." },
  { contexto: "compra", rol: "gasto", label: "Gasto de compra por defecto", ayuda: "Cuenta de imputación por defecto para líneas de compra." },
  { contexto: "compra", rol: "inventario", label: "Existencias (general)", ayuda: "Cuenta de existencias: cargo en la Entrada de Mercadería y haber del costo de venta." },
  { contexto: "compra", rol: "gr_ir", label: "Cuenta puente GR-IR", ayuda: "Transitorio de pasivo entre la recepción y la factura de compra." },
  { contexto: "compra", rol: "costos_importacion", label: "Costos de importación por distribuir", ayuda: "Activo donde se juntan derechos, flete, seguro y gastos de cada importación hasta repartirlos en el inventario." },
  { contexto: "compra", rol: "anticipo_proveedor", label: "Anticipos a proveedores", ayuda: "Activo donde queda lo anticipado hasta que llega la factura. Sin esta cuenta no se puede pedir un anticipo." },
  { contexto: "compra", rol: "diferencia_cambio", label: "Diferencia de cambio", ayuda: "Ganancia o pérdida al facturar, pagar o cobrar en moneda extranjera a una tasa distinta (incluye los cobros de ventas)." },
  { contexto: "impuesto", rol: "iva_debito", label: "IVA débito fiscal", ayuda: "Fallback cuando el impuesto de venta no tiene cuenta asignada." },
  { contexto: "impuesto", rol: "iva_credito", label: "IVA crédito fiscal", ayuda: "Fallback cuando el impuesto de compra no tiene cuenta asignada." },
  { contexto: "general", rol: "apertura", label: "Cuenta puente de apertura", ayuda: "Contrapartida de los saldos iniciales que se cargan al empezar. Al terminar la apertura debe quedar en cero." },
  { contexto: "general", rol: "resultado_ejercicio", label: "Resultado del ejercicio", ayuda: "Cuenta de Patrimonio donde el cierre de ejercicio traspasa la utilidad o pérdida del año." },
  { contexto: "general", rol: "activo_fijo", label: "Activo fijo (general)", ayuda: "Fallback cuando la clase del activo no tiene su propia cuenta configurada." },
  { contexto: "general", rol: "depreciacion_acumulada", label: "Depreciación acumulada (general)", ayuda: "Fallback cuando la clase del activo no tiene su propia cuenta configurada." },
  { contexto: "general", rol: "gasto_depreciacion", label: "Gasto por depreciación (general)", ayuda: "Fallback cuando la clase del activo no tiene su propia cuenta configurada." },
  { contexto: "general", rol: "cuenta_compensacion_capitalizacion", label: "Compensación de capitalización", ayuda: "Contrapartida de una capitalización manual (sin factura de compra)." },
];
