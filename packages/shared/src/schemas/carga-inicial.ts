import { z } from "zod";
import { NATURALEZA_CUENTA, TIPO_CUENTA, TIPO_TERCERO, PRODUCTO_TIPO, CLASIFICACION_CORRIENTE } from "../enums";

/**
 * Carga inicial de maestros desde Excel. Las columnas viven aquí para que la plantilla, la lectura
 * del archivo y la validación en la base hablen de lo mismo.
 */
export const MAESTROS_CARGA = ["cuentas", "terceros", "productos"] as const;
export type MaestroCarga = (typeof MAESTROS_CARGA)[number];

export const MAX_FILAS_CARGA = 2000;
/** El cuerpo de una Server Action admite 1 MB y el archivo viaja en base64 (un tercio más). */
export const MAX_BYTES_CARGA = 700 * 1024;

export type ColumnaCarga = {
  clave: string;
  titulo: string;
  tipo: "texto" | "numero" | "si-no";
  obligatoria?: boolean;
  ayuda: string;
};

const opciones = (lista: readonly string[]) => lista.join(", ");

export const COLUMNAS_CARGA: Record<MaestroCarga, readonly ColumnaCarga[]> = {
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

export const filasCargaSchema = z
  .array(z.object({ fila: z.number().int().positive(), valores: z.record(z.string(), z.string()) }))
  .min(1, "El archivo no tiene filas con datos")
  .max(MAX_FILAS_CARGA, `Se pueden cargar hasta ${MAX_FILAS_CARGA} filas por archivo`);
export type FilaCarga = z.infer<typeof filasCargaSchema>[number];
