import { z } from "zod";
import { uuid } from "./primitives";

/** Grupos a conciliar: movimientos de cartola contra líneas contables. */
export const calcesSchema = z
  .array(z.object({ movimientoIds: z.array(uuid).max(500), lineaIds: z.array(uuid).max(500) }))
  .min(1)
  .max(500);
