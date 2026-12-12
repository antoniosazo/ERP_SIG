"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeftIcon, ArrowRightIcon, BookOpenIcon, CheckCircle2Icon, PackageIcon, RotateCcwIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { pasos, preparacion, operaciones, preguntas } from "@/lib/guias/activo-fijo";

const ejercicios = [
  {
    titulo: "Cuota mensual",
    pregunta: "¿Cuánto se deprecia en el primer mes?",
    contexto: "Activo listo para depreciar, método lineal, sin movimientos adicionales. El mes elegido ya cumple la regla de inicio.",
    datos: [["Costo", "$1.200.000"], ["Valor residual", "$0"], ["Vida útil", "12 meses"]],
    formula: "(Costo − valor residual) ÷ meses de vida útil",
    resultado: 100000,
    explicacion: "$1.200.000 ÷ 12 = $100.000 por mes en este ejemplo sin cambios de costo.",
    etiqueta: "Tu cuota mensual (CLP)",
  },
  {
    titulo: "Valor libro",
    pregunta: "¿Cuál es el valor libro del activo?",
    contexto: "Consulta el costo vigente y la depreciación acumulada de un mismo libro y fecha.",
    datos: [["Costo vigente", "$1.000.000"], ["Depreciación acumulada", "$300.000"]],
    formula: "Costo vigente − depreciación acumulada",
    resultado: 700000,
    explicacion: "$1.000.000 − $300.000 = $700.000 de valor libro. No es necesariamente su precio de venta.",
    etiqueta: "Tu valor libro (CLP)",
  },
] as const;

function EjercicioActivoFijo({ ejercicio }: { ejercicio: (typeof ejercicios)[number] }) {
  const [valor, setValor] = useState("");
  const [respuesta, setRespuesta] = useState<"correcta" | "revisar" | null>(null);

  return (
    <section className="rounded-xl border bg-card p-5 sm:p-6" aria-labelledby="af-ejercicio-titulo">
      <h3 id="af-ejercicio-titulo" className="text-lg font-semibold">{ejercicio.pregunta}</h3>
      <p className="mt-2 text-sm text-muted-foreground">{ejercicio.contexto}</p>
      <div className="my-6 grid gap-3 sm:grid-cols-3">
        {ejercicio.datos.map(([etiqueta, monto]) => (
          <div key={etiqueta} className="rounded-lg bg-muted/60 p-4">
            <p className="text-xs text-muted-foreground">{etiqueta}</p>
            <p className="mt-2 text-xl font-semibold tabular-nums">{monto}</p>
          </div>
        ))}
      </div>
      <p className="rounded-lg border border-dashed p-4 text-center text-sm font-medium">{ejercicio.formula}</p>
      <form className="mt-6 space-y-4" onSubmit={(event) => {
        event.preventDefault();
        setRespuesta(Number(valor) === ejercicio.resultado ? "correcta" : "revisar");
      }}>
        <div className="max-w-sm space-y-2">
          <Label htmlFor="af-respuesta">{ejercicio.etiqueta}</Label>
          <Input id="af-respuesta" type="number" step="1" required value={valor} placeholder="Escribe el resultado" aria-describedby="af-respuesta-ayuda" onChange={(event) => {
            setValor(event.target.value);
            setRespuesta(null);
          }} />
          <p id="af-respuesta-ayuda" className="text-xs text-muted-foreground">Ingresa pesos enteros, sin puntos ni comas.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit">Comprobar respuesta</Button>
          <Button type="button" variant="ghost" onClick={() => { setValor(""); setRespuesta(null); }}>
            <RotateCcwIcon aria-hidden="true" />Reiniciar
          </Button>
        </div>
        <div role="status" aria-live="polite">
          {respuesta && (
            <div className={cn("rounded-lg border p-4 text-sm leading-relaxed", respuesta === "correcta" ? "border-primary/30 bg-primary/5" : "bg-muted/60")}>
              <p className="flex items-center gap-2 font-semibold">
                {respuesta === "correcta" && <CheckCircle2Icon className="size-4 text-primary" aria-hidden="true" />}
                {respuesta === "correcta" ? "¡Correcto!" : "Revisa el cálculo e inténtalo otra vez."}
              </p>
              <p className="mt-1">{respuesta === "correcta" ? ejercicio.explicacion : `Usa esta fórmula con los datos del ejemplo: ${ejercicio.formula.toLowerCase()}.`}</p>
            </div>
          )}
        </div>
      </form>
    </section>
  );
}

export function ActivoFijoGuia({ empresaId }: { empresaId: string }) {
  const [paso, setPaso] = useState(0);
  const [preparados, setPreparados] = useState<number[]>([]);
  const [ejercicio, setEjercicio] = useState(0);
  const actual = pasos[paso]!;
  const base = `/panel/${empresaId}`;

  return (
    <div className="max-w-5xl space-y-6">
      <section className="rounded-2xl border border-primary/20 bg-primary/5 p-5 sm:p-7" aria-labelledby="af-bienvenida">
        <div className="flex items-start gap-4">
          <div className="hidden rounded-xl bg-primary/10 p-3 text-primary sm:block"><PackageIcon className="size-6" aria-hidden="true" /></div>
          <div className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-primary">Guía práctica · Activo fijo</p>
            <h2 id="af-bienvenida" className="text-xl font-semibold tracking-tight sm:text-2xl">Acompaña cada activo desde su alta hasta su baja</h2>
            <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">Aprende a registrar un bien, depreciarlo cada mes y consultar su valor. Sigue los pasos o busca la operación que necesitas realizar.</p>
            <p className="text-sm">Un activo fijo es un bien que la empresa utiliza durante un tiempo prolongado, como un equipo, una máquina o un vehículo.</p>
          </div>
        </div>
      </section>

      <Tabs defaultValue="guia">
        <TabsList className="flex-wrap gap-x-5 gap-y-0" aria-label="Contenido de la guía de activo fijo">
          <TabsTrigger value="guia" className="focus-visible:ring-2 focus-visible:ring-ring">Paso a paso</TabsTrigger>
          <TabsTrigger value="operaciones" className="focus-visible:ring-2 focus-visible:ring-ring">Otras operaciones</TabsTrigger>
          <TabsTrigger value="practica" className="focus-visible:ring-2 focus-visible:ring-ring">Practicar</TabsTrigger>
          <TabsTrigger value="ayuda" className="focus-visible:ring-2 focus-visible:ring-ring">Resolver dudas</TabsTrigger>
        </TabsList>

        <TabsContent value="guia" className="space-y-5">
          <section className="rounded-xl border bg-card p-5" aria-labelledby="af-preparacion">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="af-preparacion" className="font-semibold">Antes de empezar</h2>
              <span className="text-xs text-muted-foreground" role="status">{preparados.length} de {preparacion.length} listos</span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">Marca lo que ya tienes preparado. Las marcas se reinician al salir de esta página.</p>
            <div className="mt-4 space-y-3">
              {preparacion.map((texto, indice) => (
                <label key={texto} className="flex cursor-pointer items-start gap-3 text-sm">
                  <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-ring" checked={preparados.includes(indice)} onChange={(event) => {
                    const marcado = event.target.checked;
                    setPreparados((prev) => marcado ? [...prev, indice] : prev.filter((i) => i !== indice));
                  }} />
                  {texto}
                </label>
              ))}
            </div>
          </section>

          <div className="grid gap-4 md:grid-cols-[230px_minmax(0,1fr)]">
            <nav aria-label="Pasos para gestionar activos fijos" className="space-y-2">
              {pasos.map((item, indice) => (
                <button key={item.titulo} type="button" aria-current={paso === indice ? "step" : undefined} aria-controls="af-paso" onClick={() => setPaso(indice)} className={cn("flex w-full items-center gap-3 rounded-xl border p-3 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-ring", paso === indice ? "border-primary/30 bg-primary/10 font-medium text-primary" : "border-transparent hover:bg-muted")}>
                  <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold", paso === indice ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>{indice + 1}</span>
                  {item.titulo}
                </button>
              ))}
            </nav>
            <section id="af-paso" className="rounded-xl border bg-card p-5 sm:p-6" aria-labelledby="af-paso-titulo">
              <div aria-live="polite" aria-atomic="true">
                <p className="text-xs font-medium text-primary">Paso {paso + 1} de {pasos.length}</p>
                <h2 id="af-paso-titulo" className="mt-2 text-lg font-semibold">{actual.titulo}</h2>
                <p className="mt-1 text-sm text-muted-foreground">{actual.resumen}</p>
                <ol className="my-5 list-decimal space-y-3 pl-5 text-sm leading-relaxed marker:text-muted-foreground">
                  {actual.instrucciones.map((texto) => <li key={texto} className="pl-1">{texto}</li>)}
                </ol>
                <div className="flex items-start gap-2 rounded-lg bg-muted/60 p-4 text-sm leading-relaxed">
                  <BookOpenIcon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
                  <p>{actual.consejo}</p>
                </div>
              </div>
              <div className="mt-5">
                <Button variant="outline" asChild>
                  <Link href={`${base}${actual.enlace}`} target="_blank" rel="noopener noreferrer">{actual.accion}<ArrowRightIcon aria-hidden="true" /><span className="sr-only"> (abre otra pestaña)</span></Link>
                </Button>
                <p className="mt-2 text-xs text-muted-foreground">Se abre en otra pestaña para que puedas seguir esta guía.</p>
              </div>
              <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
                <Button variant="ghost" disabled={paso === 0} onClick={() => setPaso((prev) => prev - 1)}><ArrowLeftIcon aria-hidden="true" />Anterior</Button>
                {paso < pasos.length - 1 ? <Button onClick={() => setPaso((prev) => prev + 1)}>Siguiente<ArrowRightIcon aria-hidden="true" /></Button> : <Button variant="ghost" onClick={() => setPaso(0)}><RotateCcwIcon aria-hidden="true" />Volver al inicio</Button>}
              </div>
            </section>
          </div>
        </TabsContent>

        <TabsContent value="operaciones" className="space-y-4">
          <div><h2 className="text-lg font-semibold">¿Qué necesitas hacer con el activo?</h2><p className="mt-1 text-sm text-muted-foreground">Abre una tarea para conocer los pasos. Las acciones disponibles dependen del estado del activo.</p></div>
          {operaciones.map((operacion) => (
            <details key={operacion.titulo} className="rounded-xl border bg-card open:border-primary/30">
              <summary className="cursor-pointer rounded-xl p-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring">{operacion.titulo}</summary>
              <div className="space-y-3 px-4 pb-5 text-sm leading-relaxed">
                <p className="font-medium">{operacion.cuando}</p>
                <p>{operacion.pasos}</p>
                <p className="rounded-lg bg-muted/60 p-3 text-muted-foreground">{operacion.detalle}</p>
                <Link className="inline-flex items-center gap-2 rounded text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring" href={`${base}${operacion.enlace}`} target="_blank" rel="noopener noreferrer">Abrir pantalla en otra pestaña<ArrowRightIcon className="size-4" aria-hidden="true" /></Link>
              </div>
            </details>
          ))}
        </TabsContent>

        <TabsContent value="practica" className="space-y-4">
          <div><h2 className="text-lg font-semibold">Aprende con un ejemplo</h2><p className="mt-1 text-sm text-muted-foreground">Datos de práctica en pesos chilenos. Tus respuestas no crean activos ni movimientos.</p></div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Elige un ejercicio">
            {ejercicios.map((item, indice) => <Button key={item.titulo} variant={ejercicio === indice ? "default" : "outline"} aria-pressed={ejercicio === indice} onClick={() => setEjercicio(indice)}>{item.titulo}</Button>)}
          </div>
          <EjercicioActivoFijo key={ejercicio} ejercicio={ejercicios[ejercicio]!} />
        </TabsContent>

        <TabsContent value="ayuda" className="space-y-4">
          <div><h2 className="text-lg font-semibold">Encuentra el siguiente paso</h2><p className="mt-1 text-sm text-muted-foreground">Consulta los conceptos y mensajes más habituales del módulo.</p></div>
          {preguntas.map(([pregunta, respuesta]) => (
            <details key={pregunta} className="rounded-xl border bg-card open:border-primary/30">
              <summary className="cursor-pointer rounded-xl p-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring">{pregunta}</summary>
              <p className="px-4 pb-5 text-sm leading-relaxed text-muted-foreground">{respuesta}</p>
            </details>
          ))}
        </TabsContent>
      </Tabs>
    </div>
  );
}
