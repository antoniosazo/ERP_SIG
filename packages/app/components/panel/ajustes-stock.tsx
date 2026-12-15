"use client";

import { formatearMonto } from "@/lib/formato";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import type { AjusteStockClase } from "@erp/shared";
import {
  anularEntradaMercanciasAction,
  anularSalidaMercanciasAction,
  crearConceptoAjusteAction,
  crearEntradaMercanciasAction,
  crearSalidaMercanciasAction,
  editarConceptoAjusteAction,
} from "@/lib/actions/ajustes-stock";
import { SelectorBuscable } from "@/components/panel/selector-buscable";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export type Opcion = { id: string; label: string };
export type ConceptoOpcion = { id: string; nombre: string; cuentaId: string | null };
export type ProductoAjuste = { id: string; label: string; costoPromedio: number };
/** Lo que hay de un producto en un almacén (para la salida). */
export type ExistenciaAjuste = { almacenId: string; productoId: string; cantidad: number };

const NOMBRE: Record<AjusteStockClase, string> = { entrada: "entrada de mercancías", salida: "salida de mercancías" };
const SIN_CENTRO = "__sin_centro__";
const num = (v: number, decimales = 2) => v.toLocaleString("es-CL", { maximumFractionDigits: decimales });

type Linea = { clave: number; productoId?: string; almacenId: string; cantidad: string; costo: string; cuentaId?: string; centroCostoId?: string };
let siguiente = 0;

export function NuevoAjusteDialog({
  empresaId,
  clase,
  hoy,
  conceptos,
  productos,
  existencias,
  almacenes,
  principalId,
  cuentas,
  centros,
}: {
  empresaId: string;
  clase: AjusteStockClase;
  hoy: string;
  /** Solo los activos de esta clase. */
  conceptos: ConceptoOpcion[];
  productos: ProductoAjuste[];
  existencias: ExistenciaAjuste[];
  /** Solo los activos. */
  almacenes: Opcion[];
  principalId: string;
  /** Solo las imputables y activas. */
  cuentas: Opcion[];
  centros: Opcion[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [abierto, setAbierto] = useState(false);
  const [fecha, setFecha] = useState(hoy);
  const [conceptoId, setConceptoId] = useState("");
  const [glosa, setGlosa] = useState("");
  const [lineas, setLineas] = useState<Linea[]>([]);
  const [error, setError] = useState<string | null>(null);
  const entrada = clase === "entrada";
  const cuentaDe = (id: string) => conceptos.find((c) => c.id === id)?.cuentaId ?? undefined;
  const lineaVacia = (cuentaId?: string): Linea => ({ clave: ++siguiente, almacenId: principalId, cantidad: "", costo: "", cuentaId });
  const producto = (id?: string) => productos.find((p) => p.id === id);
  const disponible = (l: Linea) => existencias.find((e) => e.productoId === l.productoId && e.almacenId === l.almacenId)?.cantidad ?? 0;
  /** El promedio, con los decimales que admite el campo. */
  const costoSugerido = (id?: string) => String(Math.round((producto(id)?.costoPromedio ?? 0) * 10_000) / 10_000 || "");
  const valor = (l: Linea) => Number(l.cantidad || 0) * (entrada ? Number(l.costo || 0) : (producto(l.productoId)?.costoPromedio ?? 0));
  const total = lineas.reduce((a, l) => a + (l.productoId ? valor(l) : 0), 0);

  const cambiar = (clave: number, cambios: Partial<Linea>) => setLineas((l) => l.map((x) => (x.clave === clave ? { ...x, ...cambios } : x)));

  function abrir() {
    setFecha(hoy);
    setConceptoId("");
    setGlosa("");
    setLineas([lineaVacia()]);
    setError(null);
    setAbierto(true);
  }

  /** La cuenta que proponía el concepto anterior pasa a ser la del nuevo; la cambiada a mano se queda. */
  function elegirConcepto(id: string) {
    const antes = cuentaDe(conceptoId);
    const ahora = cuentaDe(id);
    setLineas((l) => l.map((x) => (!x.cuentaId || x.cuentaId === antes ? { ...x, cuentaId: ahora } : x)));
    setConceptoId(id);
  }

  function guardar(e: React.FormEvent) {
    e.preventDefault();
    if (!conceptoId) return setError("Elige el concepto.");
    const completas = lineas.filter((l) => l.productoId);
    if (!completas.length) return setError("Agrega al menos un producto.");
    if (completas.some((l) => !l.cuentaId)) return setError("Cada línea necesita su cuenta contable.");
    startTransition(async () => {
      const datos = {
        clase,
        fecha,
        conceptoId,
        glosa,
        lineas: completas.map((l) => ({
          productoId: l.productoId!,
          almacenId: l.almacenId,
          cantidad: Number(l.cantidad),
          costoUnitario: entrada ? Number(l.costo) : undefined,
          cuentaId: l.cuentaId!,
          centroCostoId: l.centroCostoId ?? null,
        })),
      };
      const r = entrada ? await crearEntradaMercanciasAction(empresaId, datos) : await crearSalidaMercanciasAction(empresaId, datos);
      if (r.ok) {
        toast.success(`${entrada ? "Entrada" : "Salida"} ${r.codigo} registrada`);
        setAbierto(false);
        router.refresh();
      } else setError(r.error);
    });
  }

  return (
    <>
      <Button type="button" onClick={abrir}>
        Nueva {entrada ? "entrada" : "salida"}
      </Button>
      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent className="sm:max-w-6xl">
          <DialogHeader>
            <DialogTitle>Nueva {NOMBRE[clase]}</DialogTitle>
            <DialogDescription>
              {entrada
                ? "Suma stock al costo que indiques y cambia el costo promedio. El asiento carga inventario contra la cuenta de cada línea."
                : "Saca stock al costo promedio vigente. El asiento abona inventario contra la cuenta de cada línea."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={guardar} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="aj-concepto">Concepto</Label>
                <Select value={conceptoId} onValueChange={elegirConcepto}>
                  <SelectTrigger id="aj-concepto" className="w-full">
                    <SelectValue placeholder="Elige un concepto" />
                  </SelectTrigger>
                  <SelectContent>
                    {conceptos.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.nombre}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="aj-fecha">Fecha</Label>
                <Input id="aj-fecha" type="date" required value={fecha} onChange={(e) => setFecha(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="aj-glosa">Glosa (opcional)</Label>
                <Input id="aj-glosa" maxLength={300} value={glosa} onChange={(e) => setGlosa(e.target.value)} />
              </div>
            </div>

            <div className="space-y-2">
              <div className="hidden gap-2 text-xs font-medium text-muted-foreground lg:grid lg:grid-cols-[2fr_1fr_7rem_8rem_2fr_1fr_2rem]">
                <span>Producto</span>
                <span>Almacén</span>
                <span className="text-right">Cantidad</span>
                <span className="text-right">{entrada ? "Costo unitario" : "Costo promedio"}</span>
                <span>Cuenta contable</span>
                <span>Centro de costo</span>
                <span />
              </div>
              {lineas.map((l) => {
                const p = producto(l.productoId);
                return (
                  <div key={l.clave} className="grid items-center gap-2 lg:grid-cols-[2fr_1fr_7rem_8rem_2fr_1fr_2rem]">
                    <SelectorBuscable
                      value={l.productoId}
                      onValueChange={(v) =>
                        // Al cambiar de producto, el costo es el del nuevo; el escrito antes de elegirlo se queda.
                        v !== l.productoId && cambiar(l.clave, { productoId: v, costo: (!l.productoId && l.costo) || costoSugerido(v) })
                      }
                      opciones={productos.map((x) => ({ id: x.id, label: x.label }))}
                      placeholder="Producto"
                      ariaLabel="Producto"
                    />
                    <Select value={l.almacenId} onValueChange={(v) => cambiar(l.clave, { almacenId: v })}>
                      <SelectTrigger aria-label="Almacén" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {almacenes.map((a) => (
                          <SelectItem key={a.id} value={a.id}>
                            {a.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <div>
                      <Input
                        type="number"
                        step="0.000001"
                        min="0"
                        aria-label="Cantidad"
                        className="text-right"
                        required={!!l.productoId}
                        value={l.cantidad}
                        onChange={(e) => cambiar(l.clave, { cantidad: e.target.value })}
                      />
                      {!entrada && l.productoId && <p className="mt-0.5 text-right text-xs text-muted-foreground">disp. {num(disponible(l), 6)}</p>}
                    </div>
                    {entrada ? (
                      <Input
                        type="number"
                        step="0.0001"
                        min="0"
                        aria-label="Costo unitario"
                        className="text-right"
                        required={!!l.productoId}
                        value={l.costo}
                        onChange={(e) => cambiar(l.clave, { costo: e.target.value })}
                      />
                    ) : (
                      <p className="text-right text-sm tabular-nums">{p ? num(p.costoPromedio, 4) : "—"}</p>
                    )}
                    <SelectorBuscable
                      value={l.cuentaId}
                      onValueChange={(v) => cambiar(l.clave, { cuentaId: v })}
                      opciones={cuentas}
                      placeholder="Cuenta"
                      ariaLabel="Cuenta contable"
                    />
                    <Select value={l.centroCostoId ?? SIN_CENTRO} onValueChange={(v) => cambiar(l.clave, { centroCostoId: v === SIN_CENTRO ? undefined : v })}>
                      <SelectTrigger aria-label="Centro de costo" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={SIN_CENTRO}>Sin centro</SelectItem>
                        {centros.map((c) => (
                          <SelectItem key={c.id} value={c.id}>
                            {c.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Quitar línea"
                      disabled={lineas.length === 1}
                      onClick={() => setLineas((x) => x.filter((y) => y.clave !== l.clave))}
                    >
                      <Trash2Icon />
                    </Button>
                  </div>
                );
              })}
              <div className="flex items-center justify-between">
                <Button type="button" variant="outline" size="sm" onClick={() => setLineas((x) => [...x, lineaVacia(cuentaDe(conceptoId))])}>
                  Agregar producto
                </Button>
                <p className="text-sm">
                  Total {entrada ? "" : "estimado "}
                  <span className="font-medium tabular-nums">${formatearMonto(total)}</span>
                </p>
              </div>
            </div>

            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAbierto(false)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending ? "Guardando..." : `Registrar ${entrada ? "entrada" : "salida"}`}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function AnularAjuste({ empresaId, clase, id, codigo, hoy }: { empresaId: string; clase: AjusteStockClase; id: string; codigo: string; hoy: string }) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [fechaReversa, setFechaReversa] = useState(hoy);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function anular(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const datos = { motivo, fechaReversa };
      const r = clase === "entrada" ? await anularEntradaMercanciasAction(empresaId, id, datos) : await anularSalidaMercanciasAction(empresaId, id, datos);
      if (r.ok) {
        toast.success(`${codigo} anulada`);
        setAbierto(false);
        router.refresh();
      } else setError(r.error);
    });
  }

  return (
    <>
      <Button type="button" size="xs" variant="destructive" onClick={() => { setError(null); setMotivo(""); setFechaReversa(hoy); setAbierto(true); }}>
        Anular
      </Button>
      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Anular {codigo}</DialogTitle>
            <DialogDescription>
              {clase === "entrada" ? "La mercadería sale del stock" : "La mercadería vuelve al stock"} y el asiento se revierte con la fecha que indiques.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={anular} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="aj-motivo">Motivo</Label>
              <Input id="aj-motivo" required maxLength={500} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="aj-reversa">Fecha de la anulación</Label>
              <Input id="aj-reversa" type="date" required value={fechaReversa} onChange={(e) => setFechaReversa(e.target.value)} />
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAbierto(false)}>
                Cancelar
              </Button>
              <Button type="submit" variant="destructive" disabled={isPending}>
                {isPending ? "Anulando..." : "Anular"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

export type ConceptoFila = { id: string; clase: AjusteStockClase; nombre: string; cuentaId: string | null; activo: boolean };

/** Una fila editable de la tabla de conceptos. */
export function ConceptoEditable({ empresaId, concepto, cuentas, puedeEditar }: { empresaId: string; concepto: ConceptoFila; cuentas: Opcion[]; puedeEditar: boolean }) {
  const router = useRouter();
  const [nombre, setNombre] = useState(concepto.nombre);
  const [cuentaId, setCuentaId] = useState(concepto.cuentaId ?? undefined);
  const [activo, setActivo] = useState(concepto.activo);
  const [isPending, startTransition] = useTransition();
  const cambiado = nombre !== concepto.nombre || (cuentaId ?? null) !== concepto.cuentaId || activo !== concepto.activo;

  function guardar() {
    startTransition(async () => {
      const r = await editarConceptoAjusteAction(empresaId, concepto.id, { nombre, cuentaId: cuentaId ?? null, activo });
      if (r.ok) {
        toast.success("Concepto guardado");
        router.refresh();
      } else toast.error(r.error);
    });
  }

  return (
    <div className="grid items-center gap-2 sm:grid-cols-[1fr_2fr_7rem_6rem]">
      <Input aria-label="Nombre" maxLength={80} disabled={!puedeEditar} value={nombre} onChange={(e) => setNombre(e.target.value)} />
      <SelectorBuscable value={cuentaId} onValueChange={setCuentaId} opciones={cuentas} placeholder="Sin cuenta propuesta" ariaLabel="Cuenta" disabled={!puedeEditar} />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={activo} disabled={!puedeEditar} onChange={(e) => setActivo(e.target.checked)} /> Activo
      </label>
      {puedeEditar && (
        <Button type="button" size="sm" variant="outline" disabled={!cambiado || isPending} onClick={guardar}>
          {isPending ? "Guardando…" : "Guardar"}
        </Button>
      )}
    </div>
  );
}

export function NuevoConcepto({ empresaId, clase, cuentas }: { empresaId: string; clase: AjusteStockClase; cuentas: Opcion[] }) {
  const router = useRouter();
  const [nombre, setNombre] = useState("");
  const [cuentaId, setCuentaId] = useState<string | undefined>();
  const [isPending, startTransition] = useTransition();

  function crear(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const r = await crearConceptoAjusteAction(empresaId, { clase, nombre, cuentaId: cuentaId ?? null, activo: true });
      if (r.ok) {
        toast.success("Concepto creado");
        setNombre("");
        setCuentaId(undefined);
        router.refresh();
      } else toast.error(r.error);
    });
  }

  return (
    <form onSubmit={crear} className="grid items-center gap-2 border-t pt-3 sm:grid-cols-[1fr_2fr_7rem_6rem]">
      <Input aria-label="Nombre del concepto nuevo" placeholder="Nuevo concepto" required maxLength={80} value={nombre} onChange={(e) => setNombre(e.target.value)} />
      <SelectorBuscable value={cuentaId} onValueChange={setCuentaId} opciones={cuentas} placeholder="Cuenta propuesta (opcional)" ariaLabel="Cuenta del concepto nuevo" />
      <span />
      <Button type="submit" size="sm" disabled={isPending}>
        Agregar
      </Button>
    </form>
  );
}
