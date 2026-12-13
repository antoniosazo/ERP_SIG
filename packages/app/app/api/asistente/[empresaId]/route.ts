import Anthropic from "@anthropic-ai/sdk";
import {
  conFirma,
  devolverConsultaAsistente,
  guardarRespuestaAsistente,
  LIMITE_CONSULTAS_DIA,
  LIMITE_CONSULTAS_SEMANA,
  reservarConsultaAsistente,
} from "@erp/db";
import { GRUPOS } from "@/components/panel/panel-nav";
import { detalleDelSistema, INSTRUCCIONES } from "@/lib/asistente/conocimiento";
import { leerMensajes, nombreDePantalla, pantallasVisibles } from "@/lib/asistente/contexto";
import { herramientasPara } from "@/lib/asistente/herramientas";
import { fueraDeHorario } from "@/lib/asistente/horario";
import { responder } from "@/lib/asistente/responder";
import { obtenerAccesoEmpresa } from "@/lib/auth-helpers";

export const maxDuration = 300;

export async function POST(request: Request, { params }: { params: Promise<{ empresaId: string }> }) {
  if (!process.env.ANTHROPIC_API_KEY) return new Response("El asistente no está activado.", { status: 404 });
  const origen = request.headers.get("origin");
  if (origen && new URL(origen).host !== request.headers.get("host")) return new Response(null, { status: 403 });

  const { empresaId } = await params;
  const acceso = await obtenerAccesoEmpresa(empresaId);
  if (!acceso) return new Response("Sin acceso a la empresa.", { status: 403 });

  const cuerpo = (await request.json().catch(() => null)) as { mensajes?: unknown; ruta?: unknown } | null;
  const mensajes = leerMensajes(cuerpo?.mensajes);
  if (!mensajes) return new Response("Solicitud inválida.", { status: 400 });

  // Lo rechazado hasta aquí, y fuera de horario, no descuenta consultas.
  if (fueraDeHorario(new Date())) {
    return new Response("El asistente atiende de 7:00 a 24:00 (hora de Chile). Vuelve a preguntar desde las 7:00.", { status: 503 });
  }
  const cupo = await reservarConsultaAsistente(acceso.session.user.id, acceso.session.user.firmaContableId);
  if (!cupo.ok) {
    return new Response(
      cupo.limite === "mes"
        ? `Tu firma usó las ${cupo.maximo} consultas de este mes que incluye su plan. Se renuevan el día 1.`
        : cupo.limite === "dia"
        ? `Llegaste al máximo de ${LIMITE_CONSULTAS_DIA} consultas por día. Podrás volver a preguntar mañana desde las 7:00.`
        : `Llegaste al máximo de ${LIMITE_CONSULTAS_SEMANA} consultas por semana. Podrás volver a preguntar el lunes desde las 7:00.`,
      { status: 429 },
    );
  }

  const pantallas = pantallasVisibles(GRUPOS, acceso.permisos);
  // Las consultas corren mientras se transmite la respuesta: la firma se fija aquí, con la sesión.
  const firmaId = acceso.session.user.firmaContableId;
  const herramientas = herramientasPara(acceso.permisos).map((h) => ({
    nombre: h.nombre,
    descripcion: h.descripcion,
    consultar: () => conFirma(firmaId, () => h.consultar(empresaId)),
  }));

  const codificador = new TextEncoder();
  const cuerpoRespuesta = new ReadableStream<Uint8Array>({
    async start(control) {
      let respondio = false;
      let respuesta = "";
      const pantalla = nombreDePantalla(cuerpo?.ruta, empresaId, pantallas);
      const escribir = (texto: string) => {
        respondio = true;
        respuesta += texto;
        control.enqueue(codificador.encode(texto));
      };
      try {
        await responder({
          instrucciones: INSTRUCCIONES,
          detalle: `Empresa abierta: ${acceso.empresa.razonSocial}.\n${detalleDelSistema(acceso.session.user.esSuperAdmin)}`,
          mensajes,
          pantalla,
          pantallas: pantallas.map((p) => p.nombre),
          herramientas,
          escribir,
          senal: request.signal,
        });
      } catch (error) {
        if (!request.signal.aborted) console.error("asistente:", error instanceof Anthropic.APIError ? `${error.status} ${error.message}` : error);
        if (!respondio && !request.signal.aborted) await devolverConsultaAsistente(cupo.id).catch(() => {});
        if (!request.signal.aborted) escribir(
          error instanceof Anthropic.RateLimitError
            ? "Hay muchas consultas en este momento. Intenta en un minuto."
            : "El asistente no está disponible en este momento.",
        );
      }
      // Se guarda antes de cerrar para que la persona ya pueda valorarla.
      if (respondio) {
        await guardarRespuestaAsistente(cupo.id, {
          firmaContableId: firmaId,
          empresa: acceso.empresa.razonSocial,
          pantalla,
          pregunta: mensajes.at(-1)!.texto,
          respuesta,
        }).catch((error) => console.error("asistente: no se guardó la consulta:", error instanceof Error ? error.name : error));
      }
      if (request.signal.aborted) return;
      control.close();
    },
  });
  return new Response(cuerpoRespuesta, {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Consulta-Id": cupo.id },
  });
}
