"use client";

import { formatearMonto } from "@/lib/formato";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useContext, useState, useTransition } from "react";
import { toast } from "sonner";
import type { CalceInput, DatosConciliacion, LineaLibro, MovimientoBanco } from "@erp/db";
import { conciliarAction, deshacerConciliacionAction, type ConciliacionResultado } from "@/lib/actions/conciliacion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const Decimales = createContext(0);
/** Los montos de la conciliación usan los decimales de la moneda funcional. */
function useFmt() {
  const decimales = useContext(Decimales);
  return (n: number) => formatearMonto(n, decimales);
}
const fecha = (iso: string) => iso.split("-").reverse().join("-");
// Misma precisión que el servidor: el botón no se habilita para algo que se va a rechazar.
const sumar = (xs: { monto: number }[]) => xs.reduce((a, x) => a + Math.round(x.monto * 10_000), 0) / 10_000;

export function ConciliacionPanel({
  empresaId,
  cuentas,
  cuentaId,
  hasta,
  datos,
  error,
  puedeConciliar,
  puedeRegistrar,
  decimales,
}: {
  empresaId: string;
  cuentas: { id: string; label: string }[];
  cuentaId: string;
  hasta: string;
  datos: DatosConciliacion | null;
  error: string | null;
  puedeConciliar: boolean;
  puedeRegistrar: boolean;
  decimales: number;
}) {
  const fmt = (n: number) => formatearMonto(n, decimales);
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [movimientosElegidos, setMovimientos] = useState<string[]>([]);
  const [lineasElegidas, setLineas] = useState<string[]>([]);
  const [descartadas, setDescartadas] = useState<string[]>([]);

  const ir = (cuenta: string, corte: string) => {
    setMovimientos([]);
    setLineas([]);
    router.push(`/panel/${empresaId}/tesoreria/conciliacion?cuenta=${cuenta}&hasta=${corte}`);
  };

  function ejecutar(accion: () => Promise<ConciliacionResultado>, exito: string) {
    startTransition(async () => {
      const r = await accion();
      if (!r.ok) toast.error(r.error);
      else {
        toast.success(exito);
        setMovimientos([]);
        setLineas([]);
      }
      router.refresh();
    });
  }

  const movimientos = datos?.movimientos ?? [];
  const lineas = datos?.lineas ?? [];
  const movimientoPorId = new Map(movimientos.map((x) => [x.id, x]));
  const lineaPorId = new Map(lineas.map((x) => [x.id, x]));
  // Lo elegido que ya no está pendiente (se concilió) se ignora.
  const elegidos = movimientos.filter((x) => movimientosElegidos.includes(x.id) && !x.conciliacionId);
  const elegidas = lineas.filter((x) => lineasElegidas.includes(x.id) && !x.conciliacionId);
  const diferencia = Math.round((sumar(elegidos) - sumar(elegidas)) * 10_000) / 10_000;
  const puedeCalzar = elegidos.length + elegidas.length >= 2 && diferencia === 0;

  const claveDe = (s: CalceInput) => [...s.movimientoIds, ...s.lineaIds].join();
  const sugerencias = datos?.sugerencias ?? [];
  // El servidor recibe hasta 500 grupos por envío; el resto queda para el siguiente.
  const aceptadas = sugerencias.filter((s) => !descartadas.includes(claveDe(s))).slice(0, 500);

  const alternar = (lista: string[], poner: (v: string[]) => void, id: string) =>
    poner(lista.includes(id) ? lista.filter((x) => x !== id) : [...lista, id]);

  return (
    <Decimales.Provider value={decimales}>
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-4">
        <div className="space-y-2">
          <Label>Cuenta bancaria</Label>
          <Select value={cuentaId} onValueChange={(v) => ir(v, hasta)}>
            <SelectTrigger className="w-72">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {cuentas.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="hasta">Conciliar hasta</Label>
          <Input id="hasta" type="date" defaultValue={hasta} key={hasta} onChange={(e) => e.target.value.startsWith("20") && ir(cuentaId, e.target.value)} />
        </div>
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      {datos && (
        <>
          <Resumen datos={datos} />

          {sugerencias.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Sugerencias ({sugerencias.length})</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {sugerencias.map((s) => {
                  const clave = claveDe(s);
                  const partes = [
                    ...s.movimientoIds.map((id) => movimientoPorId.get(id)!).map((x) => `Cartola ${fecha(x.fecha)} · ${x.descripcion} · ${fmt(x.monto)}`),
                    ...s.lineaIds.map((id) => lineaPorId.get(id)!).map((x) => `Libros ${fecha(x.fecha)} · ${x.glosa} · ${fmt(x.monto)}`),
                  ];
                  return (
                    <label key={clave} className="flex items-start gap-3 rounded-lg border p-3 text-sm">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={!descartadas.includes(clave)}
                        disabled={!puedeConciliar}
                        onChange={() => alternar(descartadas, setDescartadas, clave)}
                      />
                      <span className="flex-1">
                        {partes.map((p) => (
                          <span key={p} className="block">
                            {p}
                          </span>
                        ))}
                      </span>
                      <Badge variant="secondary">{s.motivo}</Badge>
                    </label>
                  );
                })}
                {puedeConciliar && (
                  <Button
                    size="sm"
                    disabled={isPending || aceptadas.length === 0}
                    onClick={() =>
                      ejecutar(
                        () => conciliarAction(empresaId, cuentaId, aceptadas.map(({ movimientoIds, lineaIds }) => ({ movimientoIds, lineaIds }))),
                        "Sugerencias conciliadas.",
                      )
                    }
                  >
                    Conciliar sugerencias marcadas ({aceptadas.length})
                  </Button>
                )}
              </CardContent>
            </Card>
          )}

          <div className="grid gap-5 lg:grid-cols-2">
            <Pendientes titulo="En la cartola, sin calzar" vacio="Todo lo de la cartola está conciliado.">
              {movimientos.map((x: MovimientoBanco) => (
                <Partida
                  key={x.id}
                  fecha={x.fecha}
                  texto={x.descripcion}
                  detalle={x.nroDocumento ? `N° ${x.nroDocumento}` : null}
                  monto={x.monto}
                  enTransito={!!x.conciliacionId}
                  marcada={movimientosElegidos.includes(x.id)}
                  deshabilitada={!puedeConciliar}
                  onMarcar={() => alternar(movimientosElegidos, setMovimientos, x.id)}
                >
                  {puedeRegistrar && !x.conciliacionId && (
                    <Link
                      href={`/panel/${empresaId}/tesoreria/${x.monto > 0 ? "pagos-recibidos" : "pagos-efectuados"}/nuevo?movimiento=${x.id}`}
                      className="text-xs underline"
                    >
                      Registrar
                    </Link>
                  )}
                </Partida>
              ))}
            </Pendientes>
            <Pendientes titulo="En los libros, sin calzar" vacio="Todo lo de los libros está conciliado.">
              {lineas.map((x: LineaLibro) => (
                <Partida
                  key={x.id}
                  fecha={x.fecha}
                  texto={x.glosa}
                  detalle={x.referencias.join(" · ") || null}
                  monto={x.monto}
                  enTransito={!!x.conciliacionId}
                  marcada={lineasElegidas.includes(x.id)}
                  deshabilitada={!puedeConciliar}
                  onMarcar={() => alternar(lineasElegidas, setLineas, x.id)}
                >
                  <Link href={`/panel/${empresaId}/contabilidad/asientos/${x.asientoId}`} className="text-xs underline">
                    Asiento {x.correlativo}
                  </Link>
                </Partida>
              ))}
            </Pendientes>
          </div>

          {puedeConciliar && elegidos.length + elegidas.length > 0 && (
            <div className="sticky bottom-3 flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-card p-4 text-sm shadow-sm">
              <span className="tabular-nums">
                Cartola {fmt(sumar(elegidos))} · Libros {fmt(sumar(elegidas))} ·{" "}
                <span className={diferencia === 0 ? "" : "text-destructive"}>Diferencia {fmt(diferencia)}</span>
              </span>
              <Button
                disabled={isPending || !puedeCalzar}
                onClick={() =>
                  ejecutar(
                    () => conciliarAction(empresaId, cuentaId, [{ movimientoIds: elegidos.map((x) => x.id), lineaIds: elegidas.map((x) => x.id) }]),
                    "Conciliado.",
                  )
                }
              >
                Conciliar seleccionadas
              </Button>
            </div>
          )}

          <details className="rounded-xl border p-4">
            <summary className="cursor-pointer text-sm font-medium">Conciliados ({datos.conciliados.length})</summary>
            <div className="mt-3 space-y-2">
              {datos.conciliados.map((g) => (
                <div key={g.id} className="flex flex-wrap items-start justify-between gap-3 border-t pt-2 text-sm">
                  <div>
                    {g.movimientos.map((x) => (
                      <div key={x.id}>
                        Cartola {fecha(x.fecha)} · {x.descripcion} · <span className="tabular-nums">{fmt(x.monto)}</span>
                      </div>
                    ))}
                    {g.lineas.map((x) => (
                      <div key={x.id} className="text-muted-foreground">
                        Libros {fecha(x.fecha)} · {x.glosa} · <span className="tabular-nums">{fmt(x.monto)}</span>
                      </div>
                    ))}
                  </div>
                  {puedeConciliar && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={isPending}
                      onClick={() => ejecutar(() => deshacerConciliacionAction(empresaId, g.id), "Conciliación deshecha.")}
                    >
                      Deshacer
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </details>
        </>
      )}
    </div>
    </Decimales.Provider>
  );
}

function Resumen({ datos }: { datos: DatosConciliacion }) {
  const fmt = useFmt();
  const r = datos.resumen;
  const filas: [string, number][] = [
    ["Saldo según libros", r.saldoLibros],
    ["Ajuste por lo que está en libros y no en la cartola", 0 - r.pendienteLibros],
    ["Ajuste por lo que está en la cartola y no en libros", r.pendienteCartola],
    ...(r.diferenciaApertura !== 0 ? ([["Ajuste por diferencia de apertura", -r.diferenciaApertura]] as [string, number][]) : []),
  ];
  return (
    <Card>
      <CardContent className="space-y-1 text-sm">
        {filas.map(([etiqueta, valor]) => (
          <div key={etiqueta} className="flex justify-between gap-6">
            <span className="text-muted-foreground">{etiqueta}</span>
            <span className="tabular-nums">{fmt(valor)}</span>
          </div>
        ))}
        <div className="flex justify-between gap-6 border-t pt-1 font-medium">
          <span>Saldo según el banco al {fecha(datos.hasta)}</span>
          <span className="tabular-nums">{fmt(r.saldoBanco)}</span>
        </div>
        <p className="pt-2 text-xs text-muted-foreground">
          {datos.desde
            ? `Parte del saldo inicial de la cuenta (${fmt(r.saldoInicial)} al ${fecha(datos.desde)}) más los movimientos posteriores de las cartolas.`
            : "La cuenta no tiene fecha de saldo inicial: se toman todos los movimientos."}
        </p>
        {r.diferenciaApertura !== 0 && (
          <p className="text-xs text-amber-600">
            A la fecha inicial, los libros y el saldo inicial de la cuenta difieren en {fmt(r.diferenciaApertura)}.
          </p>
        )}
        {r.avisoCartola && (
          <p className="text-xs text-destructive">
            La cartola al {fecha(r.avisoCartola.fecha)} informa {fmt(r.avisoCartola.declarado)} y con lo importado resulta{" "}
            {fmt(r.avisoCartola.calculado)}: falta importar movimientos o revisar el saldo inicial.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function Pendientes({ titulo, vacio, children }: { titulo: string; vacio: string; children: React.ReactNode[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          {titulo} ({children.length})
        </CardTitle>
      </CardHeader>
      <CardContent>{children.length ? children : <p className="text-sm text-muted-foreground">{vacio}</p>}</CardContent>
    </Card>
  );
}

function Partida({
  fecha: dia,
  texto,
  detalle,
  monto,
  enTransito,
  marcada,
  deshabilitada,
  onMarcar,
  children,
}: {
  fecha: string;
  texto: string;
  detalle: string | null;
  monto: number;
  enTransito: boolean;
  marcada: boolean;
  deshabilitada: boolean;
  onMarcar: () => void;
  children?: React.ReactNode;
}) {
  const fmt = useFmt();
  return (
    <div className="flex items-start gap-3 border-t py-2 text-sm first:border-t-0">
      <input
        type="checkbox"
        className="mt-1"
        aria-label={`${fecha(dia)} ${texto} ${fmt(monto)}`}
        checked={marcada && !enTransito}
        disabled={deshabilitada || enTransito}
        onChange={onMarcar}
      />
      <div className="min-w-0 flex-1">
        <div className="break-words">{texto}</div>
        <div className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
          <span>{fecha(dia)}</span>
          {detalle && <span>{detalle}</span>}
          {enTransito && <span>conciliado con una fecha posterior</span>}
          {children}
        </div>
      </div>
      <span className="tabular-nums">{fmt(monto)}</span>
    </div>
  );
}
