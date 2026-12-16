"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { AudioLinesIcon, MicIcon, SendIcon, SquareIcon, ThumbsDownIcon, ThumbsUpIcon, Volume2Icon, VolumeXIcon } from "lucide-react";
import { modoEmbebido, suscribirModo } from "@/components/panel/workspace";
import { TeoAvatar, type TeoEstado } from "@/components/teo/teo-avatar";
import { useVoz } from "@/components/teo/use-voz";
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
  // Voz: leer las respuestas en voz alta y conversar (escuchar, responder, volver a escuchar). Los refs
  // permiten que el ciclo asíncrono vea el valor actual y no el de cuando empezó.
  const voz = useVoz();
  const [leerEnVoz, setLeerEnVoz] = useState(false);
  const [conversar, setConversar] = useState(false);
  const leerRef = useRef(false);
  const conversarRef = useRef(false);
  const abiertoRef = useRef(false);
  // Si Teo está respondiendo; un ref y no el estado, porque el ciclo de voz puede seguir antes de que React vuelva a dibujar.
  const ocupadoRef = useRef(false);
  const ultimo = useRef<{ enviar: (dicho?: string) => Promise<void>; escucharPregunta: () => void }>({ enviar: async () => {}, escucharPregunta: () => {} });
  const fijarLeer = (v: boolean) => {
    leerRef.current = v;
    setLeerEnVoz(v);
    if (!v) voz.callar();
  };
  const fijarConversar = (v: boolean) => {
    conversarRef.current = v;
    setConversar(v);
  };
  // Dentro de una pestaña del panel (iframe) no se repite: lo dibuja la ventana principal.
  const embebido = useSyncExternalStore(suscribirModo, modoEmbebido, () => true);
  const ruta = usePathname();
  const empresaId = /^\/panel\/([^/]+)/.exec(ruta)?.[1];
  useEffect(() => {
    ultimo.current = { enviar, escucharPregunta };
  });
  // Al cambiar de empresa se corta todo: ni se lee la respuesta de la anterior ni se envía lo dictado allí.
  const empresaRef = useRef(empresaId);
  useEffect(() => {
    empresaRef.current = empresaId;
    conversarRef.current = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- es un reinicio al cambiar de empresa
    setConversar(false);
    voz.detenerTodo();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [empresaId]);
  // Al desmontar, nada de lo que siga en curso debe volver a abrir el micrófono ni hablar.
  useEffect(
    () => () => {
      abiertoRef.current = false;
      conversarRef.current = false;
    },
    [],
  );
  if (embebido) return null;

  // Cada conversación es de una empresa: en otra no se muestra ni se reenvía.
  const mensajes = chat.empresaId === empresaId ? chat.mensajes : [];
  const disponible = activo && !!empresaId;
  const respondiendo = estado === "pensando";

  async function enviar(dicho?: string) {
    const texto = (dicho ?? pregunta).trim();
    if (!texto || respondiendo || ocupadoRef.current || !empresaId) return;
    ocupadoRef.current = true;
    const puedeLeer = () => leerRef.current && abiertoRef.current && empresaRef.current === empresaId;
    voz.dejarDeEscuchar();
    if (leerRef.current) voz.empezarLectura();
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
        if (puedeLeer()) voz.leer(respuesta);
      }
    } catch {
      final = "revisar";
      respuesta ||= "No se pudo consultar a Teo. Vuelve a intentarlo.";
      mostrar();
    }
    setEstado(final);
    ocupadoRef.current = false;
    if (puedeLeer()) voz.leer(respuesta, true);
    // En una conversación, cuando Teo termina de hablar vuelve a escucharte.
    if (conversarRef.current) {
      await voz.finDeLectura();
      // Deja que la pantalla se dibuje con la conversación nueva antes de escuchar.
      await new Promise((r) => setTimeout(r, 0));
      // Esta función quedó con la conversación de antes: se escucha con la versión más reciente.
      if (conversarRef.current && abiertoRef.current && empresaRef.current === empresaId) ultimo.current.escucharPregunta();
    }
  }

  /** Dicta la pregunta con el micrófono; en una conversación se envía sola al terminar de hablar. */
  function escucharPregunta() {
    if (!disponible || ocupadoRef.current) return;
    voz.escuchar(
      (texto, terminado) => {
        setPregunta(texto);
        if (terminado && conversarRef.current && empresaRef.current === empresaId) void ultimo.current.enviar(texto);
      },
      (huboTexto) => {
        // Si en plena conversación no dices nada, se termina el modo conversación.
        if (conversarRef.current && !huboTexto) fijarConversar(false);
      },
    );
  }

  function alternarConversacion() {
    if (conversarRef.current) {
      fijarConversar(false);
      voz.detenerTodo();
      return;
    }
    fijarConversar(true);
    fijarLeer(true);
    escucharPregunta();
  }

  function alAbrirOCerrar(abierto: boolean) {
    abiertoRef.current = abierto;
    setAbierto(abierto);
    if (!abierto) {
      fijarConversar(false);
      voz.detenerTodo();
    }
  }

  async function votar(consultaId: string, voto: 1 | -1) {
    const marcar = (valor?: 1 | -1) =>
      setChat((c) => ({ ...c, mensajes: c.mensajes.map((m) => (m.id === consultaId ? { ...m, voto: valor } : m)) }));
    marcar(voto);
    const r = await votarRespuestaTeoAction(consultaId, voto).catch(() => ({ ok: false }));
    if (!r.ok) marcar(undefined);
  }

  return (
    <Sheet open={abierto} onOpenChange={alAbrirOCerrar}>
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
          {disponible && voz.soporte.habla && (
            <div className="ml-auto flex gap-1">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => fijarLeer(!leerEnVoz)}
                aria-pressed={leerEnVoz}
                aria-label="Leer las respuestas en voz alta"
                title="Leer las respuestas en voz alta"
                className={cn("size-8", leerEnVoz ? "text-primary" : "text-muted-foreground")}
              >
                {leerEnVoz ? <Volume2Icon className="size-4" aria-hidden="true" /> : <VolumeXIcon className="size-4" aria-hidden="true" />}
              </Button>
              {voz.soporte.escucha && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={alternarConversacion}
                  aria-pressed={conversar}
                  aria-label="Conversar con Teo por voz"
                  title="Conversar con Teo por voz"
                  className={cn("size-8", conversar ? "text-primary" : "text-muted-foreground")}
                >
                  <AudioLinesIcon className="size-4" aria-hidden="true" />
                </Button>
              )}
            </div>
          )}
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
            {disponible && voz.soporte.escucha && (
              <Button
                type="button"
                variant={voz.escuchando ? "default" : "outline"}
                size="icon"
                disabled={respondiendo}
                onClick={() => (voz.escuchando ? voz.dejarDeEscuchar() : escucharPregunta())}
                aria-pressed={voz.escuchando}
                aria-label={voz.escuchando ? "Dejar de escuchar" : "Hablarle a Teo"}
                title={voz.escuchando ? "Dejar de escuchar" : "Hablarle a Teo"}
              >
                <MicIcon className="size-4" aria-hidden="true" />
              </Button>
            )}
            <Button type="submit" size="icon" disabled={!disponible || respondiendo || !pregunta.trim()} aria-label="Enviar">
              <SendIcon className="size-4" aria-hidden="true" />
            </Button>
          </form>
          {(voz.escuchando || voz.hablando || voz.error) && (
            <div className="flex items-center justify-between gap-2 text-xs" role="status">
              <span className={voz.error ? "text-destructive" : "text-primary"}>
                {voz.error ?? (voz.escuchando ? "Escuchando… habla ahora." : "Teo está hablando…")}
              </span>
              {voz.hablando && (
                <Button type="button" variant="ghost" size="sm" className="h-6 gap-1 px-2 text-xs" onClick={voz.callarRespuesta}>
                  <SquareIcon className="size-3" aria-hidden="true" /> Callar a Teo
                </Button>
              )}
            </div>
          )}
          <p id="teo-nota" className="text-xs text-muted-foreground">
            {!activo
              ? "Próximamente"
              : !empresaId
                ? "Abre una empresa para preguntarme."
                : `Respondo sobre contabilidad, norma chilena y Tesela ERP. No cambio datos y puedo equivocarme: confirma lo tributario con tu contador. Hasta 20 consultas al día y 100 a la semana, de 7:00 a 24:00. Lo que escribas y la configuración que consulte se envían a Claude (Anthropic). Tus preguntas se guardan 90 días para mejorar a Teo: no escribas claves.${voz.soporte.escucha ? " Si usas el micrófono, el servicio de voz de tu navegador procesa tu audio." : ""}`}
          </p>
        </div>
      </SheetContent>
    </Sheet>
  );
}
