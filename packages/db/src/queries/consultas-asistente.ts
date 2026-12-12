import { and, eq, gte, sql } from "drizzle-orm";
import { dbPlataforma } from "../client";
import { consultasAsistente } from "../plataforma/schema";

export const LIMITE_CONSULTAS_DIA = 20;
export const LIMITE_CONSULTAS_SEMANA = 100;

export type CupoConsulta = { ok: true; id: string } | { ok: false; limite: "dia" | "semana" };

/**
 * Descuenta una consulta del cupo de la cuenta, o la rechaza si ya llegó a un límite. El día y la
 * semana (de lunes a domingo) son los de Chile. El candado evita que dos pestañas pasen a la vez.
 */
export async function reservarConsultaAsistente(usuarioId: string, ahora = new Date()): Promise<CupoConsulta> {
  return dbPlataforma.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${usuarioId}, 0))`);
    const local = sql`${consultasAsistente.creadaEn} at time zone 'America/Santiago'`;
    const desde = (unidad: "day" | "week") =>
      sql`date_trunc(${sql.raw(`'${unidad}'`)}, ${ahora.toISOString()}::timestamptz at time zone 'America/Santiago')`;
    const [usadas] = await tx
      .select({
        dia: sql<number>`count(*) filter (where ${local} >= ${desde("day")})::int`,
        semana: sql<number>`count(*)::int`,
      })
      .from(consultasAsistente)
      .where(
        and(
          eq(consultasAsistente.usuarioId, usuarioId),
          // Margen holgado para que use el índice; el corte exacto es el de la línea siguiente.
          gte(consultasAsistente.creadaEn, new Date(ahora.getTime() - 9 * 86_400_000)),
          sql`${local} >= ${desde("week")}`,
        ),
      );
    if (usadas!.semana >= LIMITE_CONSULTAS_SEMANA) return { ok: false, limite: "semana" };
    if (usadas!.dia >= LIMITE_CONSULTAS_DIA) return { ok: false, limite: "dia" };
    const [fila] = await tx
      .insert(consultasAsistente)
      .values({ usuarioId, creadaEn: ahora })
      .returning({ id: consultasAsistente.id });
    return { ok: true, id: fila!.id };
  });
}

/** Devuelve el cupo cuando el asistente falló sin llegar a responder. */
export async function devolverConsultaAsistente(id: string): Promise<void> {
  await dbPlataforma.delete(consultasAsistente).where(eq(consultasAsistente.id, id));
}
