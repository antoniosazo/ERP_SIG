"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { extraerFrases } from "@/lib/asistente/voz";

/** Lo mínimo del reconocimiento de voz del navegador (Web Speech API), que TypeScript no trae. */
type Reconocimiento = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};
type ConstructorReconocimiento = new () => Reconocimiento;

const IDIOMA = "es-CL";

function constructorDeReconocimiento(): ConstructorReconocimiento | undefined {
  const w = window as unknown as { SpeechRecognition?: ConstructorReconocimiento; webkitSpeechRecognition?: ConstructorReconocimiento };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

/** La voz en español más cercana a Chile que tenga el dispositivo. */
function elegirVoz(): SpeechSynthesisVoice | undefined {
  const voces = window.speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith("es"));
  return (
    voces.find((v) => v.lang.replace("_", "-").toLowerCase() === "es-cl") ??
    voces.find((v) => /^es[-_](419|mx|us|ar|co)/i.test(v.lang)) ??
    voces[0]
  );
}

const MENSAJES_ERROR: Record<string, string> = {
  "not-allowed": "Permite el uso del micrófono en tu navegador para hablar con Teo.",
  "service-not-allowed": "Permite el uso del micrófono en tu navegador para hablar con Teo.",
  "audio-capture": "No encontré un micrófono.",
  network: "El reconocimiento de voz del navegador no tiene conexión.",
};

/**
 * Voz de Teo con lo que trae el navegador: dictado con el micrófono y lectura de las respuestas en voz alta,
 * frase a frase mientras llegan. Si el navegador no lo permite (`escucha` o `habla` en falso), el chat sigue por escrito.
 */
export function useVoz() {
  // Qué permite el navegador: en el servidor no hay nada, y no cambia mientras la página está abierta.
  const capacidades = useSyncExternalStore(
    () => () => {},
    () => `${constructorDeReconocimiento() ? "e" : ""}${"speechSynthesis" in window ? "h" : ""}`,
    () => "",
  );
  const soporte = { escucha: capacidades.includes("e"), habla: capacidades.includes("h") };
  const [escuchando, setEscuchando] = useState(false);
  const [hablando, setHablando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reconocimiento = useRef<Reconocimiento | null>(null);
  const pendientes = useRef(0);
  const hablado = useRef(0);
  const generacion = useRef(0);
  const esperando = useRef<(() => void)[]>([]);
  // La persona pidió callar a Teo: lo que falte de esa respuesta no se lee.
  const silenciada = useRef(false);

  const liberar = useCallback(() => {
    for (const f of esperando.current.splice(0)) f();
  }, []);

  const callar = useCallback(() => {
    generacion.current++;
    pendientes.current = 0;
    hablado.current = 0;
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    setHablando(false);
    liberar();
  }, [liberar]);

  /** Para el botón «Callar»: además de parar, no vuelve a leer lo que siga llegando de esa respuesta. */
  const callarRespuesta = useCallback(() => {
    silenciada.current = true;
    callar();
  }, [callar]);

  const dejarDeEscuchar = useCallback(() => {
    reconocimiento.current?.abort();
    reconocimiento.current = null;
    setEscuchando(false);
  }, []);

  /** Empieza a escuchar. `alTexto` recibe lo que va entendiendo (`final` cuando la persona terminó de hablar). */
  const escuchar = useCallback(
    (alTexto: (texto: string, final: boolean) => void, alTerminar?: (huboTexto: boolean) => void) => {
      const Reconocer = constructorDeReconocimiento();
      if (!Reconocer) return;
      callar();
      dejarDeEscuchar();
      setError(null);
      const r = new Reconocer();
      r.lang = IDIOMA;
      r.continuous = false;
      r.interimResults = true;
      let huboTexto = false;
      let entregado = false;
      let ultimoTexto = "";
      r.onresult = (e) => {
        const partes = Array.from(e.results);
        const texto = partes.map((p) => p[0]?.transcript ?? "").join(" ").trim();
        if (!texto) return;
        huboTexto = true;
        ultimoTexto = texto;
        const terminado = partes.every((p) => p.isFinal);
        if (terminado) entregado = true;
        alTexto(texto, terminado);
      };
      r.onerror = (e) => {
        if (e.error !== "no-speech" && e.error !== "aborted") setError(MENSAJES_ERROR[e.error] ?? "No pude escucharte. Intenta de nuevo.");
      };
      r.onend = () => {
        // Si ya se paró o empezó otra escucha, este final tardío no debe tocar el estado nuevo.
        if (reconocimiento.current !== r) return;
        reconocimiento.current = null;
        setEscuchando(false);
        // Algunos navegadores terminan tras solo resultados provisionales: lo entendido se toma como final.
        if (huboTexto && !entregado) alTexto(ultimoTexto, true);
        alTerminar?.(huboTexto);
      };
      reconocimiento.current = r;
      setEscuchando(true);
      try {
        r.start();
      } catch {
        reconocimiento.current = null;
        setEscuchando(false);
        alTerminar?.(false);
      }
    },
    [callar, dejarDeEscuchar],
  );

  const hablar = useCallback(
    (frase: string) => {
      const u = new SpeechSynthesisUtterance(frase);
      u.lang = IDIOMA;
      const voz = elegirVoz();
      if (voz) {
        u.voice = voz;
        u.lang = voz.lang;
      }
      const mia = generacion.current;
      pendientes.current++;
      setHablando(true);
      // Cada frase se descuenta una sola vez: el plazo y el aviso del navegador pueden llegar los dos.
      let descontada = false;
      const terminar = () => {
        if (mia !== generacion.current || descontada) return;
        descontada = true;
        pendientes.current = Math.max(0, pendientes.current - 1);
        if (pendientes.current === 0) {
          setHablando(false);
          liberar();
        }
      };
      // Algunos navegadores nunca avisan que terminaron (o cortan una voz larga): un plazo evita dejar la conversación esperando.
      const plazo = setTimeout(terminar, 8000 + frase.length * 120);
      const listo = () => {
        clearTimeout(plazo);
        terminar();
      };
      u.onend = listo;
      u.onerror = listo;
      window.speechSynthesis.speak(u);
    },
    [liberar],
  );

  /** Antes de una respuesta nueva: borra lo que se estaba leyendo. */
  const empezarLectura = useCallback(() => {
    silenciada.current = false;
    callar();
  }, [callar]);

  /** Lee las frases ya completas del texto que llega; con `final` lee también lo que quede. */
  const leer = useCallback(
    (acumulado: string, final = false) => {
      if (!("speechSynthesis" in window) || silenciada.current) return;
      const { frases, hasta } = extraerFrases(acumulado, hablado.current, final);
      hablado.current = hasta;
      // Un fallo de la voz del navegador nunca debe afectar a la respuesta escrita.
      try {
        for (const f of frases) hablar(f);
      } catch {
        callar();
      }
    },
    [hablar, callar],
  );

  /** Se resuelve cuando termina de hablar (o enseguida, si no hay nada que leer). */
  const finDeLectura = useCallback(
    () =>
      new Promise<void>((resolver) => {
        if (pendientes.current === 0) return resolver();
        esperando.current.push(resolver);
      }),
    [],
  );

  const detenerTodo = useCallback(() => {
    callar();
    dejarDeEscuchar();
  }, [callar, dejarDeEscuchar]);

  useEffect(() => detenerTodo, [detenerTodo]);

  return { soporte, escuchando, hablando, error, setError, escuchar, dejarDeEscuchar, empezarLectura, leer, finDeLectura, callar, callarRespuesta, detenerTodo };
}
