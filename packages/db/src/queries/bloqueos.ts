import { sql } from "drizzle-orm";
import type { Tx } from "../client";

/**
 * Una operación contable o de stock a la vez por empresa (compras, ventas, pagos, repartos,
 * traslados y carpetas). Se toma antes que cualquier otro bloqueo, así ninguna puede quedar
 * esperando a otra que la espera a ella, y lo que se valida no cambia hasta confirmar.
 */
export async function bloquearOperaciones(tx: Tx, empresaId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`operaciones:${empresaId.toLowerCase()}`}, 0))`);
}
