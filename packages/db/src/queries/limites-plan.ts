import { LIMITES_PLAN, nombreDePlan } from "@erp/shared";
import { eq, sql } from "drizzle-orm";
import { dbPlataforma, firmaActual } from "../client";
import type { Tx } from "../client";
import { empresas } from "../schema";
import { firmasContables } from "../plataforma/schema";

/** El plan de una firma (vive en la base de plataforma) y lo que permite. */
export async function limitesDeFirma(firmaId: string) {
  const [firma] = await dbPlataforma.select({ plan: firmasContables.planContratado }).from(firmasContables).where(eq(firmasContables.id, firmaId));
  if (!firma) throw new Error("La firma no existe.");
  return { plan: firma.plan, ...LIMITES_PLAN[firma.plan] };
}

/**
 * Cuenta todas las empresas, también las inactivas: hoy esa marca no impide trabajar en ellas.
 */
export async function contarEmpresas(exec: Pick<Tx, "select">): Promise<number> {
  const [fila] = await exec.select({ n: sql<number>`count(*)::int` }).from(empresas);
  return fila!.n;
}

/**
 * Rechaza la empresa que pasaría el límite del plan de la firma en curso. El candado de la tabla
 * (deja leerla y usarla, no insertar ni modificarla) hace que dos altas se revisen de a una. Tiene
 * que ser lo primero de la transacción: así, también en `repeatable read`, la cuenta ve lo que
 * confirmó el alta anterior. El plan se lee antes de abrirla.
 */
export async function exigirCupoDeEmpresas(tx: Tx, limites: Awaited<ReturnType<typeof limitesDeFirma>>) {
  await tx.execute(sql`lock table ${empresas} in share row exclusive mode`);
  if ((await contarEmpresas(tx)) >= limites.empresas) {
    throw new Error(`El plan ${nombreDePlan(limites.plan)} permite hasta ${limites.empresas} empresas. Para crear otra, hay que cambiar de plan.`);
  }
}

export const limitesDeFirmaActual = async () => limitesDeFirma(await firmaActual());
