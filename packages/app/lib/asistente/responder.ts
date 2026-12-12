import Anthropic from "@anthropic-ai/sdk";
import type { Mensaje } from "@/lib/asistente/contexto";

export const MODELO = "claude-opus-5-5";
const MAX_VUELTAS = 4;

export type HerramientaLista = { nombre: string; descripcion: string; consultar: () => Promise<string> };

/** Conversa con Claude, ejecutando las consultas que pida, y entrega el texto a medida que llega. */
export async function responder({
  instrucciones,
  detalle = "",
  mensajes,
  pantalla,
  pantallas,
  herramientas,
  escribir,
  senal,
  cliente = new Anthropic(),
}: {
  instrucciones: string;
  /** Lo que depende de quién pregunta: va fuera del bloque en caché. */
  detalle?: string;
  mensajes: Mensaje[];
  pantalla: string;
  pantallas: string[];
  herramientas: HerramientaLista[];
  escribir: (texto: string) => void;
  senal?: AbortSignal;
  cliente?: Anthropic;
}): Promise<void> {
  const historial: Anthropic.Beta.BetaMessageParam[] = mensajes.map((m, i) => ({
    role: m.rol === "usuario" ? "user" : "assistant",
    content: i === mensajes.length - 1 ? `[Pantalla abierta: ${pantalla}]\n${m.texto}` : m.texto,
  }));

  for (let vuelta = 0; vuelta < MAX_VUELTAS; vuelta++) {
    const stream = cliente.beta.messages.stream(
      {
        model: MODELO,
        max_tokens: 8000,
        output_config: { effort: "medium" },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: [
          { type: "text", text: instrucciones, cache_control: { type: "ephemeral" } },
          {
            type: "text",
            text: `Fecha de hoy en Chile: ${new Date().toLocaleDateString("es-CL", { timeZone: "America/Santiago", dateStyle: "long" })}.\nPantallas que esta persona puede abrir:\n${pantallas.join("\n")}\n\n${detalle}`,
          },
        ],
        tools: herramientas.map((h) => ({
          name: h.nombre,
          description: h.descripcion,
          input_schema: { type: "object" as const, properties: {} },
        })),
        messages: historial,
      },
      { signal: senal },
    );
    stream.on("text", escribir);
    const respuesta = await stream.finalMessage();

    if (respuesta.stop_reason === "refusal") return escribir("No puedo ayudar con esa consulta.");
    if (respuesta.stop_reason === "max_tokens") return escribir("\n\n(La respuesta quedó cortada.)");
    if (respuesta.stop_reason !== "tool_use") return;

    historial.push({ role: "assistant", content: respuesta.content });
    const resultados: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const bloque of respuesta.content) {
      if (bloque.type !== "tool_use") continue;
      // Solo se ejecutan las herramientas que se le ofrecieron a esta persona.
      const herramienta = herramientas.find((h) => h.nombre === bloque.name);
      let contenido = "No disponible.";
      let fallo = !herramienta;
      if (herramienta) {
        try {
          contenido = await herramienta.consultar();
        } catch {
          contenido = "No se pudo consultar.";
          fallo = true;
        }
      }
      resultados.push({ type: "tool_result", tool_use_id: bloque.id, content: contenido, is_error: fallo });
    }
    historial.push({ role: "user", content: resultados });
    escribir("\n");
  }
  escribir("No logré terminar la consulta. Intenta con una pregunta más concreta.");
}
