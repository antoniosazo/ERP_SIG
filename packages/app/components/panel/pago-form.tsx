"use client";

import { formatearMonto } from "@/lib/formato";
import { hoyEnChile } from "@erp/shared";
import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { PagoTipo } from "@erp/shared";
import { documentosAbiertosAction, registrarPagoAction, registrarPagoDesdeCartolaAction } from "@/lib/actions/pagos";
import { PAGO_META } from "@/lib/pagos";
import { useCambiosSinGuardar } from "@/components/panel/cambios-sin-guardar";
import { MontoInput } from "@/components/panel/monto-input";
import {
  nuevaLineaCuenta,
  PagoCuentasEditor,
  type CuentaPagoOpcion,
  type LineaCuentaForm,
} from "@/components/panel/pago-cuentas-editor";
import type { OpcionBuscable } from "@/components/panel/selector-buscable";
import { VolverBoton } from "@/components/panel/volver-boton";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type Opcion = { id: string; label: string };
export type MetodoOpcion = { id: string; nombre: string; tipo: string };
type DocAbierto = {
  id: string;
  numeroInterno: string | null;
  folio: string | null;
  tipo: string;
  fechaEmision: string;
  fechaVencimiento: string | null;
  total: number;
  saldo: number;
  monedaExtranjera: string | null;
  tipoCambio: number;
  decimales: number;
};
type MedioForm = {
  clave: number;
  metodoPagoId: string;
  monto: string;
  referencia: string;
  chequeNumero: string;
  chequeBancoId: string;
  fechaCobro: string;
};

const fmt = (n: number) => formatearMonto(n);
const hoy = hoyEnChile;
const num = (s: string) => {
  const n = Number(s.replace(",", "."));
  return Number.isFinite(n) ? n : 0;
};

export function PagoForm({
  empresaId,
  tipo,
  terceros,
  metodos,
  bancos,
  terceroInicialId,
  documentoInicialId,
  cuentas,
  centrosCosto,
  socios,
  desdeCartola,
  decimales,
}: {
  empresaId: string;
  /** Decimales de la moneda funcional (Administración → Monedas). */
  decimales: number;
  tipo: PagoTipo;
  terceros: Opcion[];
  metodos: MetodoOpcion[];
  bancos: Opcion[];
  terceroInicialId?: string;
  documentoInicialId?: string;
  cuentas: CuentaPagoOpcion[];
  centrosCosto: OpcionBuscable[];
  socios: OpcionBuscable[];
  desdeCartola?: {
    movimientoId: string;
    cuentaBancariaId: string;
    fecha: string;
    monto: number;
    descripcion: string;
    referencia: string;
    metodoIds: string[];
  };
}) {
  const meta = PAGO_META[tipo];
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  // Se paga o cobra a un cliente/proveedor, o directo a cuentas contables.
  const [directo, setDirecto] = useState(!!desdeCartola);
  const [lineas, setLineas] = useState<LineaCuentaForm[]>([
    { ...nuevaLineaCuenta(1), monto: desdeCartola ? String(desdeCartola.monto) : "" },
  ]);
  const [terceroId, setTerceroId] = useState(terceroInicialId ?? "");
  const [fechaPago, setFechaPago] = useState(desdeCartola?.fecha ?? hoy());
  const [fechaContab, setFechaContab] = useState(desdeCartola?.fecha ?? hoy());
  const [glosa, setGlosa] = useState(desdeCartola?.descripcion.slice(0, 500) ?? "");
  const [referencia, setReferencia] = useState(desdeCartola?.referencia ?? "");
  const [tipoCambio, setTipoCambio] = useState("");
  const [docs, setDocs] = useState<DocAbierto[]>([]);
  const [cargandoDocs, setCargandoDocs] = useState(!!terceroInicialId);
  const [seleccion, setSeleccion] = useState<Record<string, string>>({}); // documentoId → monto
  const [medios, setMedios] = useState<MedioForm[]>(() => [{ ...nuevoMedio(1), metodoPagoId: desdeCartola?.metodoIds[0] ?? "" }]);
  const [medioManual, setMedioManual] = useState(false);
  // Cambios sin guardar: cualquier dato ingresado más allá de lo que venía preseleccionado.
  useCambiosSinGuardar(
    terceroId !== (terceroInicialId ?? "") ||
      glosa !== (desdeCartola?.descripcion.slice(0, 500) ?? "") ||
      referencia !== (desdeCartola?.referencia ?? "") ||
      lineas.length > 1 ||
      lineas.some((l) => l.cuentaId || l.glosa || (!desdeCartola && l.monto)) ||
      medioManual ||
      medios.length > 1 ||
      medios.some((m) => (m.metodoPagoId && !desdeCartola) || m.monto || m.referencia || m.chequeNumero || m.chequeBancoId || m.fechaCobro) ||
      Object.keys(seleccion).some((id) => id !== documentoInicialId),
  );

  function nuevoMedio(clave: number): MedioForm {
    return { clave, metodoPagoId: "", monto: "", referencia: "", chequeNumero: "", chequeBancoId: "", fechaCobro: "" };
  }

  useEffect(() => {
    if (!terceroInicialId) return;
    documentosAbiertosAction(empresaId, tipo, terceroInicialId).then((r) => {
      setCargandoDocs(false);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      setDocs(r.documentos);
      const objetivo = r.documentos.find((d) => d.id === documentoInicialId);
      if (objetivo) setSeleccion({ [objetivo.id]: String(objetivo.saldo) });
    });
  }, [documentoInicialId, empresaId, terceroInicialId, tipo]);

  function elegirTercero(id: string) {
    setTerceroId(id);
    setDocs([]);
    setSeleccion({});
    setCargandoDocs(true);
    documentosAbiertosAction(empresaId, tipo, id).then((r) => {
      setCargandoDocs(false);
      if (r.ok) setDocs(r.documentos);
      else toast.error(r.error);
    });
  }

  const totalAplicado = useMemo(
    () => Object.values(seleccion).reduce((a, m) => a + num(m), 0),
    [seleccion],
  );
  const totalCuentas = lineas.reduce((a, l) => a + num(l.monto), 0);
  const totalAsignado = directo ? totalCuentas : totalAplicado;
  // Con un solo medio y sin edición manual, su monto es lo aplicado a documentos o a cuentas
  // (o lo que dice la cartola, si se viene de ahí).
  const montoAutomatico = medios.length === 1 && !medioManual;
  // La moneda del pago es la de los documentos seleccionados.
  const marcados = directo ? [] : docs.filter((d) => d.id in seleccion);
  const moneda = marcados[0]?.monedaExtranjera ?? null;
  // La cartola viene en pesos: no sirve como monto de un cobro o pago en otra moneda.
  const decimalesPago = marcados[0]?.decimales ?? decimales;
  const montoBase = (moneda ? undefined : desdeCartola?.monto) ?? totalAsignado;
  const montoDe = (m: MedioForm) => (montoAutomatico ? (montoBase ? String(montoBase) : "") : m.monto);
  const totalMedios = medios.reduce((a, m) => a + num(montoDe(m)), 0);

  const anticipo = directo ? 0 : Math.max(totalMedios - totalAplicado, 0);
  const faltante = totalAsignado - totalMedios;
  // Un pago directo debe cuadrar exacto; con tercero, lo que sobra es anticipo.
  const descuadrado = directo
    ? Math.abs(faltante) > 0.00001 || lineas.some((l) => !l.cuentaId || num(l.monto) <= 0)
    : faltante > 0.00001;
  const monedasMezcladas = marcados.some((d) => d.monedaExtranjera !== moneda);
  const tc = num(tipoCambio);
  // Cada medio se convierte por separado, como en el asiento.
  const aPesos = (x: number) => Math.round(x * 10 ** decimales) / 10 ** decimales;
  const enPesos = moneda ? medios.reduce((a, m) => a + aPesos(num(montoDe(m)) * tc), 0) : 0;
  const enLibros = moneda
    ? marcados.reduce((a, d) => a + aPesos(num(seleccion[d.id] ?? "") * d.tipoCambio), 0)
    : 0;

  function alternarDoc(d: DocAbierto) {
    setSeleccion((prev) => {
      const n = { ...prev };
      if (d.id in n) delete n[d.id];
      else n[d.id] = String(d.saldo);
      return n;
    });
  }

  function actualizarMedio(clave: number, cambio: Partial<MedioForm>) {
    setMedios((prev) => prev.map((m) => (m.clave === clave ? { ...m, ...cambio } : m)));
  }

  function registrar() {
    if (!directo && !terceroId) return toast.error(`Selecciona un ${meta.tercero.toLowerCase()}.`);
    startTransition(async () => {
      const accion = desdeCartola ? registrarPagoDesdeCartolaAction : registrarPagoAction;
      const r = await accion(empresaId, {
        movimientoCartolaId: desdeCartola?.movimientoId ?? null,
        tipo,
        terceroId: directo ? null : terceroId,
        cuentas: directo
          ? lineas.map((l) => ({
              cuentaId: l.cuentaId,
              monto: num(l.monto),
              centroCostoId: l.centroCostoId || null,
              terceroId: (cuentas.find((c) => c.id === l.cuentaId)?.requiereTercero && l.terceroId) || null,
              glosa: l.glosa || null,
            }))
          : undefined,
        tipoCambio: moneda ? tc : null,
        fechaPago,
        fechaContabilizacion: fechaContab,
        glosa: glosa || null,
        referencia: referencia || null,
        medios: medios.map((m) => ({
          metodoPagoId: m.metodoPagoId,
          monto: num(montoDe(m)),
          referencia: m.referencia || null,
          chequeNumero: m.chequeNumero || null,
          chequeBancoId: m.chequeBancoId || null,
          fechaCobro: m.fechaCobro || null,
        })),
        aplicaciones: directo ? [] : Object.entries(seleccion).map(([documentoId, monto]) => ({ documentoId, monto: num(monto) })),
      });
      if (r.ok) {
        toast.success(`${meta.singular[0]!.toUpperCase()}${meta.singular.slice(1)} registrado y contabilizado.`);
        router.push(
          desdeCartola
            ? `/panel/${empresaId}/tesoreria/conciliacion?cuenta=${desdeCartola.cuentaBancariaId}`
            : `/panel/${empresaId}/tesoreria/${meta.slug}/${r.pagoId}`,
        );
      } else toast.error(r.error);
    });
  }

  const tipoMetodo = new Map(metodos.map((m) => [m.id, m.tipo]));
  // Los cheques quedan asociados a un cliente o proveedor. Desde la cartola, solo medios de ese banco.
  const metodosDisponibles = desdeCartola
    ? metodos.filter((m) => desdeCartola.metodoIds.includes(m.id))
    : directo
      ? metodos.filter((m) => m.tipo !== "Cheque")
      : metodos;

  function cambiarModo(aCuentas: boolean) {
    setDirecto(aCuentas);
    if (aCuentas) {
      setMedios((prev) => prev.map((m) => (tipoMetodo.get(m.metodoPagoId) === "Cheque" ? { ...m, metodoPagoId: "" } : m)));
    }
  }

  return (
    <div className="space-y-5">
      {desdeCartola && (
        <p className="rounded-lg border p-3 text-sm">
          Movimiento de la cartola del {desdeCartola.fecha}: {desdeCartola.descripcion} por {fmt(desdeCartola.monto)}. Al
          registrar queda conciliado.
          {desdeCartola.metodoIds.length === 0 && (
            <span role="alert" className="block text-destructive">
              No hay un método de pago activo asociado a esa cuenta bancaria: créalo en Administración → Bancos y pagos.
            </span>
          )}
        </p>
      )}
      <div className="flex flex-wrap gap-2" role="group" aria-label={`Destino del ${meta.accion}`}>
        <Button type="button" size="sm" variant={directo ? "outline" : "default"} aria-pressed={!directo} onClick={() => cambiarModo(false)}>
          A un {meta.tercero.toLowerCase()}
        </Button>
        <Button type="button" size="sm" variant={directo ? "default" : "outline"} aria-pressed={directo} onClick={() => cambiarModo(true)}>
          A cuentas contables
        </Button>
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Datos del {meta.singular}</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {!directo && (
            <div className="space-y-2 sm:col-span-2">
              <Label>{meta.tercero}</Label>
              <Select value={terceroId || undefined} onValueChange={elegirTercero}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder={`Selecciona un ${meta.tercero.toLowerCase()}`} />
                </SelectTrigger>
                <SelectContent>
                  {terceros.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="fechaPago">Fecha del {meta.accion}</Label>
            <Input
              id="fechaPago"
              type="date"
              value={fechaPago}
              onChange={(e) => {
                if (fechaContab === fechaPago) setFechaContab(e.target.value);
                setFechaPago(e.target.value);
              }}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="fechaContab">Fecha de contabilización</Label>
            <Input id="fechaContab" type="date" value={fechaContab} onChange={(e) => setFechaContab(e.target.value)} />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="glosa">Glosa (opcional)</Label>
            <Input id="glosa" value={glosa} onChange={(e) => setGlosa(e.target.value)} />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="ref">Referencia (opcional)</Label>
            <Input id="ref" value={referencia} onChange={(e) => setReferencia(e.target.value)} />
          </div>
        </CardContent>
      </Card>

      {directo ? (
        <PagoCuentasEditor decimales={decimales} lineas={lineas} onChange={setLineas} cuentas={cuentas} centrosCosto={centrosCosto} socios={socios} />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {tipo === "Recibido" ? "Facturas pendientes de cobro" : "Facturas pendientes de pago"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {!terceroId ? (
              <p className="text-sm text-muted-foreground">Selecciona un {meta.tercero.toLowerCase()} para ver sus documentos abiertos.</p>
            ) : cargandoDocs ? (
              <p className="text-sm text-muted-foreground">Cargando…</p>
            ) : docs.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No tiene documentos con saldo. Si registras el {meta.accion} igual, quedará como anticipo.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-lg border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="w-8 px-3 py-2" />
                      <th className="px-3 py-2">Documento</th>
                      <th className="px-3 py-2">Folio</th>
                      <th className="px-3 py-2">Emisión</th>
                      <th className="px-3 py-2">Vencimiento</th>
                      <th className="px-3 py-2 text-right">Total</th>
                      <th className="px-3 py-2 text-right">Saldo</th>
                      <th className="w-40 px-3 py-2 text-right">A {meta.accion === "cobro" ? "cobrar" : "pagar"}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {docs.map((d) => {
                      const marcado = d.id in seleccion;
                      const vencido = d.fechaVencimiento && d.fechaVencimiento < hoy();
                      return (
                        <tr key={d.id} className="border-t">
                          <td className="px-3 py-2">
                            <input type="checkbox" checked={marcado} onChange={() => alternarDoc(d)} aria-label={`Seleccionar ${d.numeroInterno ?? d.folio}`} />
                          </td>
                          <td className="px-3 py-2">
                              {d.tipo} <span className="font-mono text-muted-foreground">{d.numeroInterno}</span>
                          </td>
                          <td className="px-3 py-2 font-mono">{d.folio ?? "—"}</td>
                          <td className="px-3 py-2">{d.fechaEmision}</td>
                          <td className={`px-3 py-2 ${vencido ? "text-destructive" : ""}`}>{d.fechaVencimiento ?? "—"}</td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {d.monedaExtranjera && `${d.monedaExtranjera} `}{fmt(d.total)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {d.monedaExtranjera && `${d.monedaExtranjera} `}{fmt(d.saldo)}
                          </td>
                          <td className="px-3 py-2 text-right">
                            {marcado && (
                              <MontoInput
                                className="ml-auto h-8 w-32"
                                decimales={d.decimales}
                                valor={num(seleccion[d.id] ?? "")}
                                onValorChange={(v) => setSeleccion((prev) => ({ ...prev, [d.id]: String(v) }))}
                              />
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Medios de {meta.accion === "cobro" ? "cobro" : "pago"}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {metodosDisponibles.length === 0 && (
            <p className="text-sm text-destructive">
              No hay métodos de pago activos para este sentido. Créalos en Administración → Bancos y pagos → Métodos de pago.
            </p>
          )}
          {medios.map((m) => {
            const t = tipoMetodo.get(m.metodoPagoId);
            return (
              <div key={m.clave} className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-2">
                  <Label>Método</Label>
                  <Select value={m.metodoPagoId || undefined} onValueChange={(v) => actualizarMedio(m.clave, { metodoPagoId: v })}>
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Selecciona" />
                    </SelectTrigger>
                    <SelectContent>
                      {metodosDisponibles.map((x) => (
                        <SelectItem key={x.id} value={x.id}>
                          {x.nombre}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Monto</Label>
                  <MontoInput
                    decimales={decimalesPago}
                    valor={num(montoDe(m))}
                    onValorChange={(v) => {
                      setMedioManual(true);
                      actualizarMedio(m.clave, { monto: String(v) });
                    }}
                  />
                </div>
                {t === "Cheque" ? (
                  <>
                    <div className="space-y-2">
                      <Label>N° de cheque</Label>
                      <Input value={m.chequeNumero} onChange={(e) => actualizarMedio(m.clave, { chequeNumero: e.target.value })} />
                    </div>
                    <div className="space-y-2">
                      <Label>Fecha de cobro</Label>
                      <Input type="date" value={m.fechaCobro} onChange={(e) => actualizarMedio(m.clave, { fechaCobro: e.target.value })} />
                    </div>
                    <div className="space-y-2 sm:col-span-2">
                      <Label>Banco del cheque</Label>
                      <Select value={m.chequeBancoId || undefined} onValueChange={(v) => actualizarMedio(m.clave, { chequeBancoId: v })}>
                        <SelectTrigger className="w-full">
                          <SelectValue placeholder="Opcional" />
                        </SelectTrigger>
                        <SelectContent>
                          {bancos.map((b) => (
                            <SelectItem key={b.id} value={b.id}>
                              {b.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </>
                ) : (
                  <div className="space-y-2 sm:col-span-2">
                    <Label>{t === "Transferencia" ? "N° de transferencia / comprobante" : "Referencia (opcional)"}</Label>
                    <Input value={m.referencia} onChange={(e) => actualizarMedio(m.clave, { referencia: e.target.value })} />
                  </div>
                )}
                {medios.length > 1 && (
                  <div className="flex items-end sm:col-span-2 lg:col-span-4">
                    <Button type="button" variant="ghost" size="sm" onClick={() => setMedios((prev) => prev.filter((x) => x.clave !== m.clave))}>
                      Quitar medio
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              // Al pasar a modo manual el primer medio conserva el monto automático que tenía.
              setMedios((prev) => [
                ...prev.map((x) => ({ ...x, monto: montoDe(x) })),
                nuevoMedio(Math.max(...prev.map((x) => x.clave)) + 1),
              ]);
              setMedioManual(true);
            }}
          >
            + Agregar otro medio
          </Button>
        </CardContent>
      </Card>

      {moneda && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{meta.accion === "cobro" ? "Cobro" : "Pago"} en {moneda}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-2">
              <Label htmlFor="tipoCambio">Tipo de cambio del {meta.accion} (pesos por 1 {moneda})</Label>
              <Input id="tipoCambio" type="number" step="0.000001" min="0" value={tipoCambio} onChange={(e) => setTipoCambio(e.target.value)} />
            </div>
            {tc > 0 && (
              <div className="space-y-1 text-sm sm:col-span-2 lg:col-span-3">
                <p>{meta.accion === "cobro" ? "Entran al banco" : "Salen del banco"}: <span className="tabular-nums">$ {fmt(enPesos)}</span></p>
                <p>Registrado en libros: <span className="tabular-nums">$ {fmt(enLibros)}</span></p>
                <p className="text-muted-foreground">
                  {enPesos === enLibros
                    ? "Sin diferencia de cambio."
                    : `${enPesos > enLibros === (meta.accion === "cobro") ? "Ganancia" : "Pérdida"} por diferencia de cambio: $ ${fmt(Math.abs(enPesos - enLibros))}`}
                </p>
              </div>
            )}
          </CardContent>
        </Card>
      )}
      {monedasMezcladas && (
        <p role="alert" className="text-sm text-destructive">Un pago solo puede incluir documentos de una misma moneda.</p>
      )}

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1 text-sm">
          <div className="flex justify-between gap-8">
            <span className="text-muted-foreground">{directo ? "Total en cuentas" : "Aplicado a documentos"}</span>
            <span className="tabular-nums">{fmt(totalAsignado)}</span>
          </div>
          <div className="flex justify-between gap-8">
            <span className="text-muted-foreground">Total medios de {meta.accion === "cobro" ? "cobro" : "pago"}</span>
            <span className="tabular-nums">{fmt(totalMedios)}</span>
          </div>
          {anticipo > 0 && (
            <div className="flex justify-between gap-8 text-amber-600">
              <span>Anticipo (sin documento)</span>
              <span className="tabular-nums">{fmt(anticipo)}</span>
            </div>
          )}
          {directo && faltante < -0.00001 && (
            <div className="flex justify-between gap-8 text-destructive">
              <span>Faltan cuentas por</span>
              <span className="tabular-nums">{fmt(-faltante)}</span>
            </div>
          )}
          {faltante > 0.00001 && (
            <div className="flex justify-between gap-8 text-destructive">
              <span>Faltan medios por</span>
              <span className="tabular-nums">{fmt(faltante)}</span>
            </div>
          )}
        </div>
        <div className="flex gap-2">
          <VolverBoton fallbackHref={`/panel/${empresaId}/tesoreria/${meta.slug}`} />
          <Button onClick={registrar} disabled={isPending || totalMedios <= 0 || descuadrado || monedasMezcladas || (!!moneda && tc <= 0)}>
            {isPending ? "Registrando…" : `Registrar y contabilizar`}
          </Button>
        </div>
      </div>
    </div>
  );
}
