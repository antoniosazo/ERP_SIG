import { z } from "zod";
import { NATURALEZA_CUENTA, TIPO_CUENTA, TIPO_TERCERO, PRODUCTO_TIPO, CLASIFICACION_CORRIENTE } from "../enums";

/**
 * Carga inicial de maestros desde Excel. Las columnas viven aquí para que la plantilla, la lectura
 * del archivo y la validación en la base hablen de lo mismo.
 */
export const MAESTROS_CARGA = ["cuentas", "terceros", "productos"] as const;
export type MaestroCarga = (typeof MAESTROS_CARGA)[number];

/** Facturas pendientes al empezar a usar el sistema. */
export const SALDOS_CARGA = ["porCobrar", "porPagar"] as const;
export type SaldoCarga = (typeof SALDOS_CARGA)[number];
export type TipoCarga = MaestroCarga | SaldoCarga | "inventario" | "balance";

export const MAX_FILAS_CARGA = 2000;
/** El cuerpo de una Server Action admite 1 MB y el archivo viaja en base64 (un tercio más). */
export const MAX_BYTES_CARGA = 700 * 1024;

export type ColumnaCarga = {
  clave: string;
  titulo: string;
  tipo: "texto" | "numero" | "si-no" | "fecha";
  obligatoria?: boolean;
  ayuda: string;
};

const opciones = (lista: readonly string[]) => lista.join(", ");

const columnasDeSaldos = (tipos: string): readonly ColumnaCarga[] => [
  { clave: "rut", titulo: "RUT", tipo: "texto", obligatoria: true, ayuda: "De un socio ya cargado. Extranjeros: 55555555-5" },
  { clave: "nombre", titulo: "Nombre", tipo: "texto", ayuda: "Solo para extranjeros: razón social o identificación del socio" },
  { clave: "tipoDocumento", titulo: "Tipo de documento", tipo: "texto", obligatoria: true, ayuda: `Código SII: ${tipos}` },
  { clave: "folio", titulo: "Folio", tipo: "texto", obligatoria: true, ayuda: "El número real del documento" },
  { clave: "fechaEmision", titulo: "Fecha de emisión", tipo: "fecha", obligatoria: true, ayuda: "dd-mm-aaaa" },
  { clave: "fechaVencimiento", titulo: "Fecha de vencimiento", tipo: "fecha", ayuda: "Vacío: según los días de pago del socio" },
  { clave: "saldo", titulo: "Saldo pendiente", tipo: "numero", obligatoria: true, ayuda: "Lo que falta por pagar, no el total original. En la moneda del documento, con punto de miles y coma decimal" },
  { clave: "moneda", titulo: "Moneda", tipo: "texto", ayuda: "Vacío: la de la empresa. Ej.: USD" },
  { clave: "tipoCambio", titulo: "Tipo de cambio", tipo: "numero", ayuda: "Solo moneda extranjera: el de la fecha del documento" },
  { clave: "glosa", titulo: "Glosa", tipo: "texto", ayuda: "" },
];

export const COLUMNAS_CARGA: Record<TipoCarga, readonly ColumnaCarga[]> = {
  inventario: [
    { clave: "codigo", titulo: "Código del producto", tipo: "texto", obligatoria: true, ayuda: "De un producto de inventario ya cargado" },
    { clave: "nombre", titulo: "Nombre", tipo: "texto", ayuda: "Solo para guiarte al llenar: no se usa" },
    { clave: "almacen", titulo: "Almacén", tipo: "texto", ayuda: "Código del almacén. Vacío: el principal" },
    { clave: "cantidad", titulo: "Cantidad", tipo: "numero", obligatoria: true, ayuda: "Lo que hay en la fecha de apertura. Coma decimal, hasta 6 decimales" },
    { clave: "costoUnitario", titulo: "Costo unitario", tipo: "numero", obligatoria: true, ayuda: "Neto, sin IVA, en la moneda de la empresa. Hasta 4 decimales" },
  ],
  balance: [
    { clave: "codigo", titulo: "Código de cuenta", tipo: "texto", obligatoria: true, ayuda: "El del plan de cuentas de la empresa" },
    { clave: "nombre", titulo: "Nombre", tipo: "texto", ayuda: "Solo para guiarte al llenar: no se usa" },
    { clave: "saldoDeudor", titulo: "Saldo deudor", tipo: "numero", obligatoria: true, ayuda: "Llena este o el acreedor, a la fecha de apertura" },
    { clave: "saldoAcreedor", titulo: "Saldo acreedor", tipo: "numero", obligatoria: true, ayuda: "Sin signo negativo" },
    { clave: "rut", titulo: "RUT", tipo: "texto", ayuda: "Solo si la cuenta exige socio (una fila por socio)" },
    { clave: "centroCosto", titulo: "Centro de costo", tipo: "texto", ayuda: "Código. Solo si la cuenta lo exige" },
    { clave: "saldoMoneda", titulo: "Saldo en moneda", tipo: "numero", ayuda: "Solo cuentas en moneda extranjera: el saldo en esa moneda" },
  ],
  porCobrar: columnasDeSaldos("33 (factura), 34 (exenta), 46, 56 (nota de débito)"),
  porPagar: columnasDeSaldos("33, 34, 46, 56 (nota de débito), HON, EXT, EXT-ND"),
  cuentas: [
    { clave: "codigo", titulo: "Código", tipo: "texto", obligatoria: true, ayuda: "El de la cuenta padre, un punto y un número de hasta 6 cifras. Ej.: 1.1.1.5" },
    { clave: "nombre", titulo: "Nombre", tipo: "texto", obligatoria: true, ayuda: "Nombre de la cuenta" },
    { clave: "naturaleza", titulo: "Naturaleza", tipo: "texto", ayuda: `${opciones(NATURALEZA_CUENTA)}. Vacío: la de la cuenta padre` },
    { clave: "tipoCuenta", titulo: "Tipo de cuenta", tipo: "texto", ayuda: `${opciones(TIPO_CUENTA)}. Vacío: Otra` },
    { clave: "clasificacion", titulo: "Clasificación", tipo: "texto", ayuda: `${opciones(CLASIFICACION_CORRIENTE)}. Vacío: la de la cuenta padre` },
    { clave: "imputable", titulo: "Imputable", tipo: "si-no", ayuda: "Sí si recibe asientos. Vacío: Sí" },
    { clave: "centroCosto", titulo: "Exige centro de costo", tipo: "si-no", ayuda: "Vacío: No" },
    { clave: "analisisTerceros", titulo: "Exige socio", tipo: "si-no", ayuda: "Vacío: No" },
  ],
  terceros: [
    { clave: "rut", titulo: "RUT", tipo: "texto", obligatoria: true, ayuda: "Con guion y dígito verificador. Extranjeros: 55555555-5" },
    { clave: "razonSocial", titulo: "Razón social", tipo: "texto", obligatoria: true, ayuda: "" },
    { clave: "tipo", titulo: "Tipo", tipo: "texto", obligatoria: true, ayuda: opciones(TIPO_TERCERO) },
    { clave: "nombreFantasia", titulo: "Nombre de fantasía", tipo: "texto", ayuda: "" },
    { clave: "giro", titulo: "Giro", tipo: "texto", ayuda: "" },
    { clave: "email", titulo: "Email", tipo: "texto", ayuda: "" },
    { clave: "telefono", titulo: "Teléfono", tipo: "texto", ayuda: "" },
    { clave: "direccion", titulo: "Dirección", tipo: "texto", ayuda: "" },
    { clave: "grupo", titulo: "Grupo", tipo: "texto", ayuda: "Código o nombre de un grupo de socios ya creado" },
    { clave: "condicionPagoDias", titulo: "Días de pago", tipo: "numero", ayuda: "De 0 a 365. Vacío: 0" },
    { clave: "limiteCredito", titulo: "Límite de crédito", tipo: "numero", ayuda: "Punto de miles y coma decimal. Vacío: 0" },
    { clave: "cuentaContable", titulo: "Cuenta contable", tipo: "texto", ayuda: "Código de la cuenta de clientes o proveedores. Vacío: la del grupo o la general" },
    { clave: "idExtranjero", titulo: "Identificación extranjera", tipo: "texto", ayuda: "Solo extranjeros" },
  ],
  productos: [
    { clave: "codigo", titulo: "Código", tipo: "texto", ayuda: "El que usa hoy la empresa. Vacío: se asigna solo" },
    { clave: "nombre", titulo: "Nombre", tipo: "texto", obligatoria: true, ayuda: "" },
    { clave: "tipo", titulo: "Tipo", tipo: "texto", ayuda: `${opciones(PRODUCTO_TIPO)}. Vacío: Producto` },
    { clave: "grupo", titulo: "Grupo", tipo: "texto", obligatoria: true, ayuda: "Nombre de un grupo de productos ya creado" },
    { clave: "unidadMedida", titulo: "Unidad", tipo: "texto", ayuda: "Ej.: UN, KG (máximo 10 letras)" },
    { clave: "precio", titulo: "Precio de venta", tipo: "numero", ayuda: "Neto, con punto de miles y coma decimal. Vacío: 0" },
    { clave: "codigoBarras", titulo: "Código de barras", tipo: "texto", ayuda: "" },
    { clave: "seVende", titulo: "Se vende", tipo: "si-no", ayuda: "Vacío: Sí" },
    { clave: "seCompra", titulo: "Se compra", tipo: "si-no", ayuda: "Vacío: lo mismo que Inventariable" },
    { clave: "inventariable", titulo: "Inventariable", tipo: "si-no", ayuda: "Obligatorio en productos: Sí si se controla su stock. Los servicios no lo llevan" },
  ],
};

/** Para comparar textos escritos a mano: sin mayúsculas, tildes ni espacios sobrantes. */
export const textoLlano = (v: string) => v.normalize("NFD").replace(/\p{Diacritic}/gu, "").trim().replace(/\s+/g, " ").toLowerCase();

/** Lo que además del archivo necesita una carga de saldos. */
export const aperturaSchema = z.object({
  fechaApertura: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Indica la fecha de apertura")
    .refine((v) => new Date(`${v}T00:00:00Z`).toJSON()?.startsWith(v) === true, "La fecha de apertura no existe"),
  cuentaAperturaId: z.string().uuid("Elige la cuenta puente de apertura"),
});
export type AperturaCarga = z.infer<typeof aperturaSchema>;

export const filasCargaSchema = z
  .array(z.object({ fila: z.number().int().positive(), valores: z.record(z.string(), z.string()) }))
  .min(1, "El archivo no tiene filas con datos")
  .max(MAX_FILAS_CARGA, `Se pueden cargar hasta ${MAX_FILAS_CARGA} filas por archivo`);
export type FilaCarga = z.infer<typeof filasCargaSchema>[number];
