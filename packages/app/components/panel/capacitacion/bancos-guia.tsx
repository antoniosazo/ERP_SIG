"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeftIcon, ArrowRightIcon, BookOpenIcon, CheckCircle2Icon, LandmarkIcon, RotateCcwIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { pasos, preparacion, preguntas } from "@/lib/guias/bancos";

const pesos = (valor: number) => new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP" }).format(valor);

export function BancosGuia({ empresaId }: { empresaId: string }) {
  const [paso, setPaso] = useState(0);
  const [preparados, setPreparados] = useState<number[]>([]);
  const [saldo, setSaldo] = useState("");
  const [respuesta, setRespuesta] = useState<"correcta" | "revisar" | null>(null);
  const actual = pasos[paso]!;
  const base = `/panel/${empresaId}`;

  return (
    <div className="max-w-5xl space-y-6">
      <section className="rounded-2xl border border-primary/20 bg-primary/5 p-5 sm:p-7" aria-labelledby="bancos-bienvenida">
        <div className="flex items-start gap-4">
          <div className="hidden rounded-xl bg-primary/10 p-3 text-primary sm:block"><LandmarkIcon className="size-6" aria-hidden="true" /></div>
          <div className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-primary">Guía práctica · Cartolas bancarias</p>
            <h2 id="bancos-bienvenida" className="text-xl font-semibold tracking-tight sm:text-2xl">Tu primera cartola, paso a paso</h2>
            <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">Aprende a cargar los movimientos de tu banco y a comprobar que todo coincide. Sigue la guía a tu ritmo o ve directamente a la duda que necesitas resolver.</p>
            <p className="text-sm">Una cartola es el resumen de entradas y salidas de dinero de tu cuenta bancaria.</p>
          </div>
        </div>
      </section>

      <Tabs defaultValue="guia">
        <TabsList className="flex-wrap gap-x-5 gap-y-0" aria-label="Contenido de la guía de bancos">
          <TabsTrigger value="guia" className="focus-visible:ring-2 focus-visible:ring-ring">Paso a paso</TabsTrigger>
          <TabsTrigger value="practica" className="focus-visible:ring-2 focus-visible:ring-ring">Practicar cuadratura</TabsTrigger>
          <TabsTrigger value="ayuda" className="focus-visible:ring-2 focus-visible:ring-ring">Resolver dudas</TabsTrigger>
        </TabsList>

        <TabsContent value="guia" className="space-y-5">
          <section className="rounded-xl border bg-card p-5" aria-labelledby="bancos-preparacion">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="bancos-preparacion" className="font-semibold">Antes de empezar</h2>
              <span className="text-xs text-muted-foreground" role="status">{preparados.length} de {preparacion.length} listos</span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">Marca lo que ya tienes preparado. Estas marcas se reinician al salir de la página.</p>
            <div className="mt-4 space-y-3">
              {preparacion.map((texto, indice) => (
                <label key={texto} className="flex cursor-pointer items-start gap-3 text-sm">
                  <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-ring" checked={preparados.includes(indice)} onChange={(e) => {
                    const marcado = e.target.checked;
                    setPreparados((prev) => marcado ? [...prev, indice] : prev.filter((i) => i !== indice));
                  }} />
                  {texto}
                </label>
              ))}
            </div>
          </section>

          <div className="grid gap-4 md:grid-cols-[230px_minmax(0,1fr)]">
            <nav aria-label="Pasos para importar una cartola" className="space-y-2">
              {pasos.map((item, indice) => (
                <button key={item.titulo} type="button" aria-current={paso === indice ? "step" : undefined} aria-controls="bancos-paso" onClick={() => setPaso(indice)} className={cn("flex w-full items-center gap-3 rounded-xl border p-3 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-ring", paso === indice ? "border-primary/30 bg-primary/10 font-medium text-primary" : "border-transparent hover:bg-muted")}>
                  <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold", paso === indice ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>{indice + 1}</span>
                  {item.titulo}
                </button>
              ))}
            </nav>

            <section id="bancos-paso" className="flex flex-col rounded-xl border bg-card p-5 sm:p-6" aria-labelledby="bancos-paso-titulo">
              <div aria-live="polite" aria-atomic="true">
                <p className="text-xs font-medium text-primary">Paso {paso + 1} de {pasos.length}</p>
                <h2 id="bancos-paso-titulo" className="mt-2 text-lg font-semibold">{actual.titulo}</h2>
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
                <Button variant="outline" asChild><Link href={`${base}${actual.enlace}`} target="_blank" rel="noopener noreferrer">{actual.accion}<ArrowRightIcon aria-hidden="true" /><span className="sr-only"> (abre otra pestaña)</span></Link></Button>
                <p className="mt-2 text-xs text-muted-foreground">Se abre en otra pestaña para que puedas seguir esta guía.</p>
              </div>
              <div className="mt-6 flex items-center justify-between gap-3 border-t pt-4">
                <Button variant="ghost" disabled={paso === 0} onClick={() => setPaso((prev) => prev - 1)}><ArrowLeftIcon aria-hidden="true" />Anterior</Button>
                {paso < pasos.length - 1 ? <Button onClick={() => setPaso((prev) => prev + 1)}>Siguiente<ArrowRightIcon aria-hidden="true" /></Button> : <Button variant="ghost" onClick={() => setPaso(0)}><RotateCcwIcon aria-hidden="true" />Volver al inicio</Button>}
              </div>
            </section>
          </div>
        </TabsContent>

        <TabsContent value="practica">
          <section className="rounded-xl border bg-card p-5 sm:p-6" aria-labelledby="bancos-practica">
            <p className="text-xs font-medium uppercase tracking-wider text-primary">Ejercicio de práctica</p>
            <h2 id="bancos-practica" className="mt-2 text-lg font-semibold">¿Con qué saldo termina esta cartola?</h2>
            <p className="mt-2 text-sm text-muted-foreground">Son datos de ejemplo en pesos chilenos. Puedes probar las veces que quieras; no se guardan movimientos.</p>
            <div className="my-6 grid gap-3 sm:grid-cols-3">
              {([["Saldo inicial", 1000000], ["Abonos · dinero que entra", 350000], ["Cargos · dinero que sale", 120000]] as const).map(([etiqueta, valor]) => (
                <div key={etiqueta} className="rounded-lg bg-muted/60 p-4"><p className="text-xs text-muted-foreground">{etiqueta}</p><p className="mt-2 text-xl font-semibold tabular-nums">{pesos(valor)}</p></div>
              ))}
            </div>
            <p className="rounded-lg border border-dashed p-4 text-center text-sm font-medium">Saldo inicial + abonos − cargos = saldo final</p>
            <form className="mt-6 space-y-4" onSubmit={(e) => { e.preventDefault(); setRespuesta(Number(saldo) === 1230000 ? "correcta" : "revisar"); }}>
              <div className="max-w-sm space-y-2">
                <Label htmlFor="bancos-saldo-ejercicio">Tu saldo final (CLP)</Label>
                <Input id="bancos-saldo-ejercicio" type="number" step="1" required value={saldo} placeholder="Escribe el resultado" aria-describedby="bancos-saldo-ayuda" onChange={(e) => { setSaldo(e.target.value); setRespuesta(null); }} />
                <p id="bancos-saldo-ayuda" className="text-xs text-muted-foreground">Ingresa pesos enteros, sin puntos ni comas.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="submit">Comprobar respuesta</Button>
                <Button type="button" variant="ghost" onClick={() => { setSaldo(""); setRespuesta(null); }}><RotateCcwIcon aria-hidden="true" />Reiniciar</Button>
              </div>
              <div role="status" aria-live="polite">
                {respuesta && (
                  <div className={cn("rounded-lg border p-4 text-sm leading-relaxed", respuesta === "correcta" ? "border-primary/30 bg-primary/5" : "border-border bg-muted/60")}>
                    <p className="flex items-center gap-2 font-semibold">{respuesta === "correcta" && <CheckCircle2Icon className="size-4 text-primary" aria-hidden="true" />}{respuesta === "correcta" ? "¡Correcto! La cartola cuadra." : "Todavía hay una diferencia."}</p>
                    <p className="mt-1">{respuesta === "correcta" ? "El saldo final es $1.230.000. Al importar una cartola real, revisa también los estados de las filas antes de confirmar." : `Suma $350.000 al saldo inicial de $1.000.000 y después resta $120.000. Tu respuesta difiere en ${pesos(Math.abs(Number(saldo) - 1230000))}. Inténtalo otra vez.`}</p>
                  </div>
                )}
              </div>
            </form>
          </section>
        </TabsContent>

        <TabsContent value="ayuda" className="space-y-4">
          <div><h2 className="text-lg font-semibold">Encuentra el siguiente paso</h2><p className="mt-1 text-sm text-muted-foreground">Abre una pregunta para ver qué significa el mensaje y cómo resolverlo.</p></div>
          <div className="space-y-3">
            {preguntas.map(([pregunta, respuesta]) => (
              <details key={pregunta} className="rounded-xl border bg-card open:border-primary/30">
                <summary className="cursor-pointer rounded-xl p-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring">{pregunta}</summary>
                <p className="px-4 pb-5 text-sm leading-relaxed text-muted-foreground">{respuesta}</p>
              </details>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" asChild><Link href={`${base}/tesoreria/cartolas`}>Consultar cartolas<ArrowRightIcon aria-hidden="true" /></Link></Button>
            <Button variant="outline" asChild><Link href={`${base}/configuracion/cartolas-formatos`}>Ver formatos de cartola<ArrowRightIcon aria-hidden="true" /></Link></Button>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
