import { crearAlmacenSchema, editarAlmacenSchema, type CrearAlmacenInput, type EditarAlmacenInput } from "@erp/shared";
import { and, asc, eq } from "drizzle-orm";
import { db } from "../client";
import type { Tx } from "../client";
import { almacenes, empresas } from "../schema";
import { registrarAuditoria, type AuditoriaCtx } from "./auditoria";

const etiquetaAlmacen = (a: { codigo: string; nombre: string }) => `${a.codigo} — ${a.nombre}`;

export async function listarAlmacenes(empresaId: string) {
  return db.select().from(almacenes).where(eq(almacenes.empresaId, empresaId)).orderBy(asc(almacenes.codigo));
}

/** El almacén con que nace cada empresa (idempotente). */
export async function sembrarAlmacenPrincipal(tx: Tx, empresaId: string): Promise<void> {
  await tx
    .insert(almacenes)
    .values({ empresaId, codigo: "PRINCIPAL", nombre: "Almacén principal", esPrincipal: true })
    .onConflictDoNothing();
}

/** Serializa los cambios de almacenes de una empresa, para que no queden dos principales. */
async function bloquearEmpresa(tx: Tx, empresaId: string) {
  await tx.select({ id: empresas.id }).from(empresas).where(eq(empresas.id, empresaId)).for("update");
}

async function quitarPrincipal(tx: Tx, empresaId: string) {
  await tx
    .update(almacenes)
    .set({ esPrincipal: false, updatedAt: new Date() })
    .where(and(eq(almacenes.empresaId, empresaId), eq(almacenes.esPrincipal, true)));
}

function valores(input: CrearAlmacenInput) {
  return {
    codigo: input.codigo,
    nombre: input.nombre,
    direccion: input.direccion || null,
    comuna: input.comuna || null,
    encargado: input.encargado || null,
    esPrincipal: input.esPrincipal,
    estado: input.estado,
  };
}

export async function crearAlmacen(empresaId: string, entrada: CrearAlmacenInput, ctx: AuditoriaCtx) {
  const input = crearAlmacenSchema.parse(entrada);
  if (input.esPrincipal && input.estado !== "Activo") throw new Error("El almacén principal debe estar activo.");
  return db.transaction(async (tx) => {
    await bloquearEmpresa(tx, empresaId);
    if (input.esPrincipal) await quitarPrincipal(tx, empresaId);
    const [almacen] = await tx.insert(almacenes).values({ empresaId, ...valores(input) }).returning();
    if (!almacen) throw new Error("No se pudo crear el almacén");
    await registrarAuditoria(tx, { empresaId, ctx, tabla: "almacenes", registroId: almacen.id, etiqueta: etiquetaAlmacen(almacen), accion: "crear", despues: almacen });
    return almacen;
  });
}

export async function actualizarAlmacen(almacenId: string, empresaId: string, entrada: EditarAlmacenInput, ctx: AuditoriaCtx) {
  const input = editarAlmacenSchema.parse(entrada);
  return db.transaction(async (tx) => {
    await bloquearEmpresa(tx, empresaId);
    const propio = and(eq(almacenes.id, almacenId), eq(almacenes.empresaId, empresaId));
    const [antes] = await tx.select().from(almacenes).where(propio);
    if (!antes) throw new Error("El almacén no existe en esta empresa.");
    if (antes.esPrincipal && !input.esPrincipal) {
      throw new Error("Siempre debe haber un almacén principal: marca otro como principal.");
    }
    if (input.esPrincipal && input.estado !== "Activo") throw new Error("El almacén principal debe estar activo.");
    if (input.esPrincipal && !antes.esPrincipal) await quitarPrincipal(tx, empresaId);
    const [almacen] = await tx.update(almacenes).set({ ...valores(input), updatedAt: new Date() }).where(propio).returning();
    if (!almacen) throw new Error("No se pudo actualizar el almacén");
    await registrarAuditoria(tx, { empresaId, ctx, tabla: "almacenes", registroId: almacen.id, etiqueta: etiquetaAlmacen(almacen), accion: "editar", antes, despues: almacen });
    return almacen;
  });
}
