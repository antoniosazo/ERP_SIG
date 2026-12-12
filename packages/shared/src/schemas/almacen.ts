import { z } from "zod";

/** Maestro de almacenes por empresa (Inventario → Almacenes). */
const camposAlmacen = {
  codigo: z.string().trim().min(1, "Código requerido").max(30),
  nombre: z.string().trim().min(1, "Nombre requerido").max(200),
  direccion: z.string().trim().max(200).nullish(),
  comuna: z.string().trim().max(100).nullish(),
  encargado: z.string().trim().max(100).nullish(),
  esPrincipal: z.boolean().default(false),
  estado: z.enum(["Activo", "Inactivo"]).default("Activo"),
};

export const crearAlmacenSchema = z.object(camposAlmacen);
export type CrearAlmacenInput = z.infer<typeof crearAlmacenSchema>;

export const editarAlmacenSchema = z.object(camposAlmacen);
export type EditarAlmacenInput = z.infer<typeof editarAlmacenSchema>;
