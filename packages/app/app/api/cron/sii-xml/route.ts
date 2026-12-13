import { conFirma, listarEmpresasConXmlSii, listarFirmasContables } from "@erp/db";
import { rechazarCron } from "@/lib/cron";
import { descargarXmlABandeja } from "@/lib/sii/descarga-xml";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Ventana de la corrida horaria: cubre DTE que el SII publica con días de atraso. */
const DIAS_VENTANA = 10;

/**
 * Tarea horaria: baja los XML de compras y ventas de cada empresa con SII Gratuito y los
 * deja en la bandeja de validación. No hay sesión de usuario: se protege con `CRON_SECRET`
 * (header `Authorization: Bearer <secreto>`), que el programador externo debe enviar.
 */
export async function GET(request: Request) {
  const rechazo = rechazarCron(request);
  if (rechazo) return rechazo;

  const resultados: { firmaId: string; empresaId: string; rut: string; ok: boolean; detalle: string }[] = [];
  const firmas = (await listarFirmasContables()).filter((f) => f.estado === "Activa" && f.estadoBase === "lista");
  // Una firma y una empresa a la vez: el SII limita las sesiones concurrentes por RUT y los
  // portales legacy no toleran ráfagas. Cada firma corre en su propia base.
  for (const firma of firmas) {
    await conFirma(firma.id, async () => {
      for (const e of await listarEmpresasConXmlSii()) {
        const tieneCredencial = e.metodoAuth === "certificado" ? e.tieneCertificado : e.tieneClave;
        if (!tieneCredencial) continue;
        const r = await descargarXmlABandeja(e.empresaId, DIAS_VENTANA);
        resultados.push({ firmaId: firma.id, empresaId: e.empresaId, rut: e.rut, ok: r.ok, detalle: r.ok ? r.detalle : r.error });
      }
    });
  }
  return Response.json({ firmas: firmas.length, empresas: resultados.length, resultados });
}
