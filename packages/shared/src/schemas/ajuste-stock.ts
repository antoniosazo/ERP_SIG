import { z } from "zod";
import { AJUSTE_STOCK_CLASE } from "../enums";
import { fechaISO, uuid } from "./primitives";

/** Lo que la base puede guardar: con más decimales, el saldo y el movimiento redondearían distinto. */
const conDecimales = (n: number) => (x: number) => Number(x.toFixed(n)) === x;

/** Entrada o Salida de mercancías por ajuste (Inventario → Entrada / Salida de mercancías). */
export const ajusteStockSchema = z
  .object({
    clase: z.enum(AJUSTE_STOCK_CLASE),
    fecha: fechaISO,
    conceptoId: uuid,
    glosa: z.string().trim().max(300).nullish(),
    lineas: z
      .array(
        z.object({
          productoId: uuid,
          /** Si no viene, el almacén principal. */
          almacenId: uuid.nullish(),
          cantidad: z.number().positive("La cantidad debe ser mayor a 0").refine(conDecimales(6), "La cantidad admite hasta 6 decimales"),
          /** Solo en las entradas: en una salida el costo es el promedio vigente. */
          costoUnitario: z.number().positive("El costo unitario debe ser mayor a 0").refine(conDecimales(4), "El costo unitario admite hasta 4 decimales").nullish(),
          /** Contrapartida del inventario; la propone el concepto. */
          cuentaId: uuid,
          centroCostoId: uuid.nullish(),
        }),
      )
      .min(1, "Agrega al menos un producto")
      .max(200),
  })
  .superRefine((v, ctx) => {
    v.lineas.forEach((l, i) => {
      if (v.clase === "entrada" && l.costoUnitario == null) {
        ctx.addIssue({ code: "custom", path: ["lineas", i, "costoUnitario"], message: "Indica el costo unitario de cada producto" });
      }
    });
  });
export type AjusteStockInput = z.infer<typeof ajusteStockSchema>;

export const anularAjusteStockSchema = z.object({
  motivo: z.string().trim().min(1, "Indica el motivo").max(500),
  fechaReversa: fechaISO,
});
export type AnularAjusteStockInput = z.infer<typeof anularAjusteStockSchema>;

export const conceptoAjusteSchema = z.object({
  clase: z.enum(AJUSTE_STOCK_CLASE),
  nombre: z.string().trim().min(1, "Indica el nombre").max(80),
  /** Cuenta que se propone en las líneas; se puede cambiar en cada una. */
  cuentaId: uuid.nullish(),
  activo: z.boolean().default(true),
});
export type ConceptoAjusteInput = z.infer<typeof conceptoAjusteSchema>;
