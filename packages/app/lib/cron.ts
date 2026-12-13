import { timingSafeEqual } from "node:crypto";

/** Compara el secreto en tiempo constante: la latencia no debe delatarlo byte a byte. */
function coincide(header: string | null, secreto: string): boolean {
  const esperado = Buffer.from(`Bearer ${secreto}`);
  const recibido = Buffer.from(header ?? "");
  if (recibido.length !== esperado.length) return false;
  return timingSafeEqual(recibido, esperado);
}

/**
 * Las tareas programadas no tienen sesión: se protegen con `CRON_SECRET` en el header
 * `Authorization: Bearer <secreto>`. Devuelve la respuesta de rechazo, o null si puede seguir.
 */
export function rechazarCron(request: Request): Response | null {
  const secreto = process.env.CRON_SECRET;
  if (!secreto) return Response.json({ error: "CRON_SECRET no está configurado." }, { status: 500 });
  if (!coincide(request.headers.get("authorization"), secreto)) {
    return Response.json({ error: "No autorizado." }, { status: 401 });
  }
  return null;
}
