/**
 * Ayuda para los errores de compras y ventas que se resuelven configurando algo. Se reconocen por
 * un fragmento del mensaje, así sirven igual para un error suelto, varios unidos o el que quedó
 * guardado en la bandeja SII. Si cambias uno de esos mensajes, actualiza aquí su fragmento.
 */
import type { Permiso } from "./permisos";

export type AyudaError = {
  id: string;
  patron: RegExp;
  pasos: string;
  /** Relativa a `/panel/[empresaId]`. */
  ruta: string;
  pantalla: string;
  /** Permiso para poder hacer el cambio en esa pantalla. */
  permiso: Permiso;
};

function cuenta(id: string, patron: RegExp, pasos: string): AyudaError {
  return {
    id,
    patron,
    pasos,
    ruta: "/configuracion/determinacion-cuentas",
    pantalla: "Determinación de cuentas",
    permiso: "contabilidad.determinacion.editar",
  };
}

function periodo(id: string, patron: RegExp, pasos: string): AyudaError {
  return {
    id,
    patron,
    pasos,
    ruta: "/configuracion/periodos",
    pantalla: "Períodos contables",
    permiso: "contabilidad.periodos.gestionar",
  };
}

export const AYUDAS_ERROR: readonly AyudaError[] = [
  cuenta(
    "cuenta-gasto",
    /Sin cuenta de gasto/,
    "En «Gasto de compra por defecto», elige la cuenta donde registras los gastos. Si un proveedor va a otra cuenta, asígnale una categoría contable en su ficha. Después vuelve a cargar el documento.",
  ),
  cuenta(
    "cuenta-ingreso",
    /Sin cuenta de ingreso/,
    "En «Ingreso por ventas (general)», elige la cuenta de ventas. Después vuelve a cargar el documento.",
  ),
  cuenta(
    "cuenta-por-pagar",
    /regla GENERAL de cuenta por pagar/,
    "En «Cuenta por pagar (general)», elige la cuenta de proveedores.",
  ),
  cuenta(
    "cuenta-por-cobrar",
    /regla GENERAL de cuenta por cobrar/,
    "En «Cuenta por cobrar (general)», elige la cuenta de clientes.",
  ),
  cuenta("gr-ir", /cuenta puente GR-IR/, "En «Cuenta puente GR-IR», elige la cuenta transitoria de pasivo."),
  cuenta("diferencia-cambio", /cuenta de diferencia de cambio/, "En «Diferencia de cambio», elige la cuenta de resultado."),
  cuenta("costos-importacion", /costos de importación por distribuir/, "En «Costos de importación por distribuir», elige una cuenta de activo."),
  cuenta("iva-importacion", /Falta la cuenta de IVA crédito fiscal/, "En «IVA crédito fiscal», elige la cuenta."),
  cuenta("anticipo-proveedor", /cuenta de anticipos a proveedores/, "En «Anticipos a proveedores», elige una cuenta de activo."),
  cuenta("existencias", /cuenta de Existencias/, "En «Existencias (general)», elige la cuenta de inventario."),
  cuenta("costo-venta", /cuenta de Costo de venta/, "En «Costo de venta (general)», elige la cuenta de costo."),
  cuenta(
    "cuenta-impuesto",
    /impuesto usado no tiene cuenta contable/,
    "Completa «IVA crédito fiscal» (compras) o «IVA débito fiscal» (ventas). Si es otro impuesto, asígnale su cuenta en Impuestos.",
  ),
  {
    id: "diferencia-precio",
    patron: /cuenta de diferencia de precio/,
    pasos: "Abre el grupo del artículo y completa su cuenta de diferencia de precio.",
    ruta: "/inventario/grupos-productos",
    pantalla: "Grupos de artículos",
    permiso: "inventario.grupos.editar",
  },
  periodo(
    "sin-periodo",
    /No hay un per[ií]odo contable/,
    "Genera el ejercicio del año de esa fecha, o corrige la fecha del documento.",
  ),
  periodo(
    "periodo-bloqueado",
    /El per[ií]odo (\d{4}-\d{2}|de la reversa) está bloqueado/,
    "Desbloquea ese período, o usa una fecha de un período abierto.",
  ),
];

/** Ayudas que corresponden a uno o varios mensajes de error, sin repetir. */
export function ayudasDeError(...mensajes: (string | null | undefined)[]): AyudaError[] {
  return AYUDAS_ERROR.filter((a) => mensajes.some((m) => !!m && a.patron.test(m)));
}
