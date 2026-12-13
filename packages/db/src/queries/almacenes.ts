import { crearAlmacenSchema, editarAlmacenSchema, type CrearAlmacenInput, type EditarAlmacenInput } from "@erp/shared";
import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "../client";
import type { Tx } from "../client";
import { almacenes, empresas, productos, stockMovimientos } from "../schema";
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

/** Lo que cada movimiento suma o resta a las existencias de su almacén. */
export const cantidadConSigno = sql`case ${stockMovimientos.tipo} when 'entrada' then ${stockMovimientos.cantidad} when 'salida' then -${stockMovimientos.cantidad} else 0 end`;

/**
 * El almacén de un movimiento: el pedido o, si no viene, el principal. Debe ser de la empresa y
 * estar activo. Lo deja bloqueado para que no se desactive mientras se contabiliza.
 */
export async function resolverAlmacen(tx: Tx, empresaId: string, almacenId: string | null | undefined) {
  const [almacen] = await tx
    .select()
    .from(almacenes)
    .where(and(eq(almacenes.empresaId, empresaId), almacenId ? eq(almacenes.id, almacenId) : eq(almacenes.esPrincipal, true)))
    .for("share");
  if (!almacen) throw new Error(almacenId ? "El almacén no existe en esta empresa." : "La empresa no tiene un almacén principal.");
  if (almacen.estado !== "Activo") throw new Error(`El almacén ${almacen.codigo} está inactivo: reactívalo o elige otro.`);
  return almacen;
}

/** Los almacenes que vienen en las líneas de un documento deben ser de la empresa y estar activos. */
export async function validarAlmacenes(tx: Tx, empresaId: string, ids: (string | null | undefined)[]) {
  for (const id of new Set(ids.filter((x): x is string => !!x))) await resolverAlmacen(tx, empresaId, id);
}

/** Serializa los cambios de almacenes de una empresa, para que no queden dos principales. */
export async function bloquearEmpresa(tx: Tx, empresaId: string) {
  // "no key update": no choca con los insert de otras tablas que referencian a la empresa.
  await tx.select({ id: empresas.id }).from(empresas).where(eq(empresas.id, empresaId)).for("no key update");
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
    const [antes] = await tx.select().from(almacenes).where(propio).for("update");
    if (!antes) throw new Error("El almacén no existe en esta empresa.");
    if (antes.esPrincipal && !input.esPrincipal) {
      throw new Error("Siempre debe haber un almacén principal: marca otro como principal.");
    }
    if (input.esPrincipal && input.estado !== "Activo") throw new Error("El almacén principal debe estar activo.");
    if (input.estado === "Inactivo" && antes.estado === "Activo") {
      const [conStock] = await tx
        .select({ codigo: productos.codigo })
        .from(stockMovimientos)
        .innerJoin(productos, eq(productos.id, stockMovimientos.productoId))
        .where(and(eq(stockMovimientos.empresaId, empresaId), eq(stockMovimientos.almacenId, almacenId)))
        .groupBy(productos.codigo)
        .having(sql`abs(sum(${cantidadConSigno})) > 0.000001`)
        .limit(1);
      if (conStock) throw new Error(`No se puede desactivar: el almacén todavía tiene stock (${conStock.codigo}).`);
    }
    if (input.esPrincipal && !antes.esPrincipal) await quitarPrincipal(tx, empresaId);
    const [almacen] = await tx.update(almacenes).set({ ...valores(input), updatedAt: new Date() }).where(propio).returning();
    if (!almacen) throw new Error("No se pudo actualizar el almacén");
    await registrarAuditoria(tx, { empresaId, ctx, tabla: "almacenes", registroId: almacen.id, etiqueta: etiquetaAlmacen(almacen), accion: "editar", antes, despues: almacen });
    return almacen;
  });
}
