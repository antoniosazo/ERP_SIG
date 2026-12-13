import { PERIODO_ESTADOS_BLOQUEADOS } from "@erp/shared";
import type { CambiarEstadoPeriodoInput } from "@erp/shared";
import { and, asc, eq } from "drizzle-orm";
import { db } from "../client";
import type { Tx } from "../client";
import { cierresEjercicio, periodosContables } from "../schema";
import { registrarAuditoria } from "./auditoria";
import { bloquearOperaciones } from "./bloqueos";

/** Dado un `YYYY-MM-DD`, calcula el rango [inicio, fin] del mes calendario que lo contiene. */
export function rangoDelMes(fechaISO: string): { anio: number; mes: number; fechaInicio: string; fechaFin: string } {
  const [anioStr, mesStr] = fechaISO.split("-");
  if (!anioStr || !mesStr) throw new Error(`Fecha inválida: ${fechaISO}`);
  const anio = Number(anioStr);
  const mes = Number(mesStr);
  const fechaInicio = `${anioStr}-${mesStr}-01`;
  // Date.UTC(anio, mes, 0) = día 0 del mes siguiente (0-indexado) = último día del mes actual.
  const ultimoDia = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
  const fechaFin = `${anioStr}-${mesStr}-${String(ultimoDia).padStart(2, "0")}`;
  return { anio, mes, fechaInicio, fechaFin };
}

/** Periodo contable de una empresa que cubre la fecha dada (mismo mes), o `null`. */
/** Dentro de una transacción se pasa su `tx`: pedir otra conexión puede agotar el pool y colgarlo todo. */
export async function periodoDe(empresaId: string, fechaISO: string, exec: Pick<typeof db, "select"> | Tx = db) {
  const { anio, mes } = rangoDelMes(fechaISO);
  const [periodo] = await exec
    .select()
    .from(periodosContables)
    .where(
      and(
        eq(periodosContables.empresaId, empresaId),
        eq(periodosContables.anio, anio),
        eq(periodosContables.mes, mes),
      ),
    );
  return periodo ?? null;
}

/** Periodos contables de una empresa, ordenados cronológicamente. */
export async function listarPeriodos(empresaId: string, exec: Pick<typeof db, "select"> | Tx = db) {
  return exec
    .select()
    .from(periodosContables)
    .where(eq(periodosContables.empresaId, empresaId))
    .orderBy(asc(periodosContables.anio), asc(periodosContables.mes));
}

/**
 * Genera los 12 meses de un ejercicio (año calendario) para una empresa. Los meses que
 * ya existan se saltan (índice único empresa+año+mes). Devuelve cuántos creó.
 * Los periodos nacen `Bloqueado`: el contador los abre cuando va a trabajar ese mes.
 */
export async function generarEjercicio(empresaId: string, anio: number): Promise<number> {
  const filas = Array.from({ length: 12 }, (_, i) => {
    const { mes, fechaInicio, fechaFin } = rangoDelMes(`${anio}-${String(i + 1).padStart(2, "0")}-01`);
    return {
      empresaId,
      anio,
      mes,
      fechaInicio,
      fechaFin,
      estado: "Bloqueado" as const,
    };
  });

  const creadas = await db
    .insert(periodosContables)
    .values(filas)
    .onConflictDoNothing({
      target: [periodosContables.empresaId, periodosContables.anio, periodosContables.mes],
    })
    .returning({ id: periodosContables.id });

  return creadas.length;
}

function mesAnteriorDe(anio: number, mes: number): { anio: number; mes: number } {
  return mes === 1 ? { anio: anio - 1, mes: 12 } : { anio, mes: mes - 1 };
}

export async function exigirPeriodoAbierto(tx: Tx, empresaId: string, fecha: string) {
  const periodo = await periodoDe(empresaId, fecha, tx);
  if (!periodo) throw new Error("No hay un período contable para esa fecha. Genera el ejercicio.");
  if ((PERIODO_ESTADOS_BLOQUEADOS as readonly string[]).includes(periodo.estado)) {
    throw new Error(`El período ${periodo.anio}-${String(periodo.mes).padStart(2, "0")} está bloqueado.`);
  }
}

/**
 * Cambia el "Status del período" (estilo SAP B1) aplicando las reglas del diseño (3.12):
 * cierres secuenciales (no se puede bloquear/cerrar un mes si el anterior sigue
 * `Desbloqueado`) y motivo obligatorio al reabrir. Registra `fechaCierre`,
 * `usuarioCierreId` y `motivoReapertura` en la misma fila (bitácora formal = pendiente).
 */
export async function cambiarEstadoPeriodo(
  periodoId: string,
  empresaId: string,
  {
    estado,
    motivo,
    usuarioId,
    usuarioNombre,
  }: CambiarEstadoPeriodoInput & { usuarioId?: string; usuarioNombre?: string },
) {
  return db.transaction(async (tx) => {
    // El mismo bloqueo que toman el cierre del ejercicio y las operaciones: el mes no cambia
    // mientras una está registrando, ni mientras se está cerrando su año.
    await bloquearOperaciones(tx, empresaId);
    const [periodo] = await tx
      .select()
      .from(periodosContables)
      .where(and(eq(periodosContables.id, periodoId), eq(periodosContables.empresaId, empresaId)))
      .for("update");
    if (!periodo) throw new Error("El periodo no existe en esta empresa");

    if (periodo.estado === estado) return periodo;

    // Lo que se registre en un ejercicio cerrado queda fuera de su asiento de cierre.
    if (estado !== "Bloqueado") {
      const [cierre] = await tx
        .select({ estado: cierresEjercicio.estado })
        .from(cierresEjercicio)
        .where(and(eq(cierresEjercicio.empresaId, empresaId), eq(cierresEjercicio.anio, periodo.anio)));
      if (cierre?.estado === "contabilizado") {
        throw new Error(`El ejercicio ${periodo.anio} está cerrado: sus meses solo pueden estar bloqueados. Reábrelo primero en Cierre de ejercicio.`);
      }
    }

    const cierra = estado !== "Desbloqueado";
    // "Reabrir" (exige motivo) solo aplica a un periodo que se cerró de verdad; abrir por
    // primera vez uno recién generado (nace `Bloqueado`, sin `fechaCierre`) no lo es.
    const reabre = estado === "Desbloqueado" && periodo.fechaCierre !== null;

    if (reabre && !motivo?.trim()) {
      throw new Error("Debes indicar un motivo para reabrir un periodo");
    }

    if (cierra) {
      const anterior = mesAnteriorDe(periodo.anio, periodo.mes);
      const [previo] = await tx
        .select({ estado: periodosContables.estado, anio: periodosContables.anio, mes: periodosContables.mes })
        .from(periodosContables)
        .where(
          and(
            eq(periodosContables.empresaId, empresaId),
            eq(periodosContables.anio, anterior.anio),
            eq(periodosContables.mes, anterior.mes),
          ),
        );
      if (previo && previo.estado === "Desbloqueado") {
        throw new Error(
          `No puedes cerrar ${periodo.anio}-${String(periodo.mes).padStart(2, "0")} mientras ` +
            `${previo.anio}-${String(previo.mes).padStart(2, "0")} siga desbloqueado (los cierres son secuenciales)`,
        );
      }
    }

    const [actualizado] = await tx
      .update(periodosContables)
      .set({
        estado,
        fechaCierre: cierra ? new Date() : null,
        usuarioCierreId: usuarioId ?? null,
        motivoReapertura: reabre ? motivo!.trim() : periodo.motivoReapertura,
        updatedAt: new Date(),
      })
      .where(and(eq(periodosContables.id, periodoId), eq(periodosContables.empresaId, empresaId)))
      .returning();
    if (!actualizado) throw new Error("No se pudo actualizar el periodo");

    if (usuarioId) {
      await registrarAuditoria(tx, {
        empresaId,
        ctx: { usuarioId, usuarioNombre: usuarioNombre ?? "—", motivo: motivo?.trim() },
        tabla: "periodos_contables",
        registroId: actualizado.id,
        etiqueta: `${actualizado.anio}-${String(actualizado.mes).padStart(2, "0")}`,
        accion: "cambio_estado",
        antes: { estado: periodo.estado },
        despues: { estado: actualizado.estado },
      });
    }
    return actualizado;
  });
}
