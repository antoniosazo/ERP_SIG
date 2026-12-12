"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { SendIcon, ThumbsDownIcon, ThumbsUpIcon } from "lucide-react";
import { modoEmbebido, suscribirModo } from "@/components/panel/workspace";
import { TeoAvatar, type TeoEstado } from "@/components/teo/teo-avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { votarRespuestaTeoAction } from "@/lib/actions/teo";
import { MAX_PREGUNTA, type Mensaje } from "@/lib/asistente/contexto";
import { cn } from "@/lib/utils";

/** `id`: la consulta guardada, para poder valorar la respuesta. */
type MensajeChat = Mensaje & { id?: string; voto?: 1 | -1 };

const SALUDO = "Hola, soy Teo, tu asistente de Tesela, tu asistente contable. ¿En qué te ayudo?";

/**
 * Botón flotante y panel de chat de Teo. Las consultas son sobre la empresa abierta: sin clave de
 * la API (`activo`) o fuera de una empresa, el campo queda deshabilitado. La conversación vive
 * mientras no se recargue la página. Las pantallas reservan espacio abajo (`pb-28`) para que el
 * botón no tape acciones.
 */
export function TeoChat({ activo }: { activo: boolean }) {
  const [abierto, setAbierto] = useState(false);
  const [chat, setChat] = useState<{ empresaId: string; mensajes: MensajeChat[] }>({ empresaId: "", mensajes: [] });
  const [pregunta, setPregunta] = useState("");
  const [estado, setEstado] = useState<TeoEstado>("reposo");
  const fin = useRef<HTMLDivElement>(null);
  // Dentro de una pestaña del panel (iframe) no se repite: lo dibuja la ventana principal.
  const embebido = useSyncExternalStore(suscribirModo, modoEmbebido, () => true);
  const ruta = usePathname();
  const empresaId = /^\/panel\/([^/]+)/.exec(ruta)?.[1];
  if (embebido) return null;

  // Cada conversación es de una empresa: en otra no se muestra ni se reenvía.
  const mensajes = chat.empresaId === empresaId ? chat.mensajes : [];
  const disponible = activo && !!empresaId;
  const respondiendo = estado === "pensando";

  async function enviar() {
    const texto = pregunta.trim();
    if (!texto || respondiendo || !empresaId) return;
    const historial: MensajeChat[] = [...mensajes, { rol: "usuario", texto }];
    setPregunta("");
    setEstado("pensando");
    let respuesta = "";
    let id: string | undefined;
    let final: TeoEstado = "listo";
    const mostrar = () => {
      setChat({ empresaId, mensajes: [...historial, { rol: "asistente", texto: respuesta.trim() || "…", id }] });
      requestAnimationFrame(() => fin.current?.scrollIntoView({ block: "end" }));
    };
    mostrar();
    try {
      const r = await fetch(`/api/asistente/${empresaId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mensajes: historial, ruta: window.location.pathname }),
      });
      // Sesión o firma vencida redirige a una página: eso no es una respuesta del asistente.
      // En texto plano llegan la respuesta y también los rechazos (límite u horario), que se muestran.
      if (!r.body || r.redirected || !r.headers.get("content-type")?.toLowerCase().startsWith("text/plain")) throw new Error();
      if (!r.ok) final = "revisar";
      id = r.headers.get("x-consulta-id") ?? undefined;
      const lector = r.body.pipeThrough(new TextDecoderStream()).getReader();
      for (;;) {
        const { done, value } = await lector.read();
        if (done) break;
        respuesta += value;
        mostrar();
      }
    } catch {
      final = "revisar";
      respuesta ||= "No se pudo consultar a Teo. Vuelve a intentarlo.";
      mostrar();
    }
    setEstado(final);
  }

  async function votar(consultaId: string, voto: 1 | -1) {
    const marcar = (valor?: 1 | -1) =>
      setChat((c) => ({ ...c, mensajes: c.mensajes.map((m) => (m.id === consultaId ? { ...m, voto: valor } : m)) }));
    marcar(voto);
    const r = await votarRespuestaTeoAction(consultaId, voto).catch(() => ({ ok: false }));
    if (!r.ok) marcar(undefined);
  }

  return (
    <Sheet open={abierto} onOpenChange={setAbierto}>
      <SheetTrigger
        aria-label="Abrir el chat de Teo"
        title="Teo"
        className={cn(
          "fixed right-4 z-30 flex size-16 items-center justify-center rounded-full border-2 border-primary bg-card outline-none transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring lg:size-20",
          // Resplandor con el color del sistema y vaivén, que se detiene si se pide menos movimiento.
          "shadow-[0_0_18px_4px_color-mix(in_oklab,var(--primary)_55%,transparent)] motion-safe:animate-[teo-flota_3s_ease-in-out_infinite]",
          // El panel de una empresa tiene barra de pestañas abajo en celular y tablet.
          empresaId ? "bottom-20 lg:bottom-4" : "bottom-4",
        )}
      >
        <TeoAvatar estado={estado} tamaño={64} className="size-12 lg:size-16" />
      </SheetTrigger>
      <SheetContent side="right" aria-describedby={undefined} className="w-full max-w-full gap-0 p-0 sm:w-[26rem]">
        <SheetHeader className="flex-row items-center gap-3 border-b border-border p-4 pr-14">
          <TeoAvatar estado={estado} tamaño={40} />
          <SheetTitle>Teo</SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite">
          <p className="w-fit max-w-[90%] rounded-lg bg-muted px-3 py-2 text-sm">{SALUDO}</p>
          {mensajes.map((m, i) => (
            <div key={i} className="space-y-1">
              <p
                className={cn(
                  "w-fit max-w-[90%] rounded-lg px-3 py-2 text-sm whitespace-pre-wrap",
                  m.rol === "usuario" ? "ml-auto bg-primary/10" : "bg-muted",
                )}
              >
                {m.texto}
              </p>
              {m.id && !(respondiendo && i === mensajes.length - 1) && (
                <div className="flex gap-1">
                  {([1, -1] as const).map((voto) => (
                    <Button
                      key={voto}
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => void votar(m.id!, voto)}
                      aria-label={voto === 1 ? "Me sirvió" : "No me sirvió"}
                      aria-pressed={m.voto === voto}
                      className={cn("size-7", m.voto === voto ? "text-primary" : "text-muted-foreground")}
                    >
                      {voto === 1 ? <ThumbsUpIcon className="size-3.5" aria-hidden="true" /> : <ThumbsDownIcon className="size-3.5" aria-hidden="true" />}
                    </Button>
                  ))}
                </div>
              )}
            </div>
          ))}
          <div ref={fin} />
        </div>
        <div className="space-y-2 border-t border-border p-4">
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void enviar();
            }}
          >
            {disponible ? (
              <Textarea
                value={pregunta}
                onChange={(e) => setPregunta(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void enviar();
                  }
                }}
                maxLength={MAX_PREGUNTA}
                rows={2}
                placeholder="Escribe tu pregunta"
                aria-label="Tu pregunta"
                aria-describedby="teo-nota"
                className="min-h-0 flex-1 resize-none"
              />
            ) : (
              <Input disabled placeholder="Escribe tu pregunta" aria-label="Tu pregunta" aria-describedby="teo-nota" />
            )}
            <Button type="submit" size="icon" disabled={!disponible || respondiendo || !pregunta.trim()} aria-label="Enviar">
              <SendIcon className="size-4" aria-hidden="true" />
            </Button>
          </form>
          <p id="teo-nota" className="text-xs text-muted-foreground">
            {!activo
              ? "Próximamente"
              : !empresaId
                ? "Abre una empresa para preguntarme."
                : "Respondo sobre contabilidad, norma chilena y Tesela ERP. No cambio datos y puedo equivocarme: confirma lo tributario con tu contador. Hasta 20 consultas al día y 100 a la semana, de 7:00 a 24:00. Lo que escribas y la configuración que consulte se envían a Claude (Anthropic). Tus preguntas se guardan 90 días para mejorar a Teo: no escribas claves."}
          </p>
        </div>
      </SheetContent>
    </Sheet>
  );
}
