import { z } from "zod";
import { fechaISO, uuid } from "./primitives";

/**
 * Revalorización de inventario por cambio de precio (Inventario → Revalorización): se indica el
 * costo unitario nuevo de cada producto y la diferencia sobre el stock se contabiliza.
 */
export const revalorizacionSchema = z.object({
  fecha: fechaISO,
  glosa: z.string().trim().max(300).nullish(),
  lineas: z
    .array(
      z.object({
        productoId: uuid,
        costoNuevo: z
          .number()
          .nonnegative("El costo nuevo no puede ser negativo")
          .refine((x) => Number(x.toFixed(4)) === x, "El costo admite hasta 4 decimales"),
      }),
    )
    .min(1, "Agrega al menos un producto")
    .max(200)
    .refine((l) => new Set(l.map((x) => x.productoId)).size === l.length, "Cada producto va una sola vez"),
});
export type RevalorizacionInput = z.infer<typeof revalorizacionSchema>;
