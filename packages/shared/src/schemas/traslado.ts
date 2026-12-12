import { z } from "zod";
import { fechaISO, uuid } from "./primitives";

/** Traslado de mercadería entre almacenes (Inventario → Traslados). */
export const trasladoSchema = z
  .object({
    fecha: fechaISO,
    almacenOrigenId: uuid,
    almacenDestinoId: uuid,
    /** Folio de la guía de despacho que acompaña la mercadería; la guía se emite fuera del sistema. */
    folioGuia: z.string().trim().max(40).nullish(),
    glosa: z.string().trim().max(300).nullish(),
    lineas: z
      .array(z.object({ productoId: uuid, cantidad: z.number().positive("La cantidad debe ser mayor a 0") }))
      .min(1, "Agrega al menos un producto")
      .max(200),
  })
  .refine((v) => v.almacenOrigenId !== v.almacenDestinoId, {
    path: ["almacenDestinoId"],
    message: "El destino debe ser distinto del origen",
  });
export type TrasladoInput = z.infer<typeof trasladoSchema>;

export const anularTrasladoSchema = z.object({
  motivo: z.string().trim().min(1, "Indica el motivo").max(500),
  fechaReversa: fechaISO,
});
export type AnularTrasladoInput = z.infer<typeof anularTrasladoSchema>;
