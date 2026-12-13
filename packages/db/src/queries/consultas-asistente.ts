import { and, desc, eq, gte, ilike, isNotNull, lt, or, sql } from "drizzle-orm";
import { LIMITE_CONSULTAS_DIA, LIMITE_CONSULTAS_SEMANA } from "@erp/shared";
import { dbPlataforma } from "../client";
import { limitesDeFirma } from "./limites-plan";
import { consultasAsistente, firmasContables, usuarios } from "../plataforma/schema";

export { LIMITE_CONSULTAS_DIA, LIMITE_CONSULTAS_SEMANA };

const inicioEnChile = (unidad: "day" | "week" | "month", ahora: Date) =>
  sql`date_trunc(${sql.raw(`'${unidad}'`)}, ${ahora.toISOString()}::timestamptz at time zone 'America/Santiago')`;

/** Consultas que la firma lleva usadas en el mes calendario en curso. */
export async function consultasDelMes(firmaContableId: string, ahora = new Date(), exec: Pick<typeof dbPlataforma, "select"> = dbPlataforma): Promise<number> {
  const [fila] = await exec
    .select({ n: sql<number>`count(*)::int` })
    .from(consultasAsistente)
    .where(and(
      eq(consultasAsistente.firmaContableId, firmaContableId),
      sql`${consultasAsistente.creadaEn} at time zone 'America/Santiago' >= ${inicioEnChile("month", ahora)}`,
      sql`${consultasAsistente.creadaEn} at time zone 'America/Santiago' < ${inicioEnChile("month", ahora)} + interval '1 month'`,
    ));
  return fila!.n;
}

export type CupoConsulta =
  | { ok: true; id: string }
  | { ok: false; limite: "dia" | "semana" }
  | { ok: false; limite: "mes"; maximo: number };

/**
 * Descuenta una consulta del cupo de la cuenta y del de la firma, o la rechaza si ya llegó a un
 * límite. El día, la semana (de lunes a domingo) y el mes son los de Chile. Los candados (primero la
 * firma, después la cuenta) evitan que dos preguntas simultáneas pasen a la vez.
 */
export async function reservarConsultaAsistente(usuarioId: string, firmaContableId: string, ahora = new Date()): Promise<CupoConsulta> {
  const { consultasTeoMes } = await limitesDeFirma(firmaContableId);
  return dbPlataforma.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${firmaContableId}, 1))`);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${usuarioId}, 0))`);
    const local = sql`${consultasAsistente.creadaEn} at time zone 'America/Santiago'`;
    if ((await consultasDelMes(firmaContableId, ahora, tx)) >= consultasTeoMes) return { ok: false, limite: "mes", maximo: consultasTeoMes };
    const desde = (unidad: "day" | "week") => inicioEnChile(unidad, ahora);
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
      // La firma se anota al reservar: así el cupo cuenta las consultas que aún no responden.
      .values({ usuarioId, firmaContableId, creadaEn: ahora })
      .returning({ id: consultasAsistente.id });
    return { ok: true, id: fila!.id };
  });
}

/** Devuelve el cupo cuando el asistente falló sin llegar a responder. */
export async function devolverConsultaAsistente(id: string): Promise<void> {
  await dbPlataforma.delete(consultasAsistente).where(eq(consultasAsistente.id, id));
}

export const DIAS_CONSULTAS_GUARDADAS = 90;

/** Borra las consultas que ya cumplieron el plazo. Devuelve cuántas eran. */
export async function borrarConsultasAntiguas(ahora = new Date()): Promise<number> {
  const filas = await dbPlataforma
    .delete(consultasAsistente)
    .where(lt(consultasAsistente.creadaEn, new Date(ahora.getTime() - DIAS_CONSULTAS_GUARDADAS * 86_400_000)))
    .returning({ id: consultasAsistente.id });
  return filas.length;
}

/** Completa la consulta ya reservada con lo que se preguntó y se respondió. */
export async function guardarRespuestaAsistente(
  id: string,
  datos: { firmaContableId: string; empresa: string; pantalla: string; pregunta: string; respuesta: string },
  ahora = new Date(),
): Promise<void> {
  await dbPlataforma.update(consultasAsistente).set(datos).where(eq(consultasAsistente.id, id));
  await borrarConsultasAntiguas(ahora);
}

/** Cada persona solo puede valorar sus propias consultas. */
export async function votarConsultaAsistente(id: string, usuarioId: string, voto: 1 | -1): Promise<boolean> {
  const filas = await dbPlataforma
    .update(consultasAsistente)
    .set({ voto })
    .where(and(eq(consultasAsistente.id, id), eq(consultasAsistente.usuarioId, usuarioId)))
    .returning({ id: consultasAsistente.id });
  return filas.length > 0;
}

export type FiltroConsultas = "todas" | "no-sirvieron" | "posible-falta";

/** Frases con las que Teo suele decir que algo no está: es una pista, no una clasificación. */
const FRASES_DE_FALTA = ["no está disponible", "no existe", "no tengo esa información", "no lo sé", "todavía no"];

/** Para el superadministrador: lo que se le ha preguntado a Teo, lo más nuevo primero. */
export async function listarConsultasAsistente(filtro: FiltroConsultas = "todas", limite = 100) {
  await borrarConsultasAntiguas();
  const condicion =
    filtro === "no-sirvieron"
      ? eq(consultasAsistente.voto, -1)
      : filtro === "posible-falta"
        ? or(...FRASES_DE_FALTA.map((f) => ilike(consultasAsistente.respuesta, `%${f}%`)))
        : undefined;
  return dbPlataforma
    .select({
      id: consultasAsistente.id,
      creadaEn: consultasAsistente.creadaEn,
      usuario: usuarios.nombre,
      firma: firmasContables.razonSocial,
      empresa: consultasAsistente.empresa,
      pantalla: consultasAsistente.pantalla,
      pregunta: consultasAsistente.pregunta,
      respuesta: consultasAsistente.respuesta,
      voto: consultasAsistente.voto,
    })
    .from(consultasAsistente)
    .innerJoin(usuarios, eq(usuarios.id, consultasAsistente.usuarioId))
    .leftJoin(firmasContables, eq(firmasContables.id, consultasAsistente.firmaContableId))
    .where(and(isNotNull(consultasAsistente.pregunta), condicion))
    .orderBy(desc(consultasAsistente.creadaEn))
    .limit(limite);
}
