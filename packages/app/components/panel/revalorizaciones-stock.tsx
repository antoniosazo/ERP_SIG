"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import { anularRevalorizacionAction, crearRevalorizacionAction } from "@/lib/actions/revalorizaciones-stock";
import { SelectorBuscable } from "@/components/panel/selector-buscable";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export type ProductoRevalorizar = {
  id: string;
  label: string;
  cantidad: number;
  costoPromedio: number;
  /** Cuentas del grupo de artículos; `null` si falta configurarla. */
  aumento: string | null;
  reduccion: string | null;
};

const num = (v: number, decimales = 2) => v.toLocaleString("es-CL", { maximumFractionDigits: decimales });
const redondear = (x: number) => Math.round((x + Number.EPSILON) * 10_000) / 10_000;

type Linea = { clave: number; productoId?: string; costo: string };
let siguiente = 0;
const lineaVacia = (): Linea => ({ clave: ++siguiente, costo: "" });

export function NuevaRevalorizacionDialog({ empresaId, hoy, productos }: { empresaId: string; hoy: string; productos: ProductoRevalorizar[] }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [abierto, setAbierto] = useState(false);
  const [fecha, setFecha] = useState(hoy);
  const [glosa, setGlosa] = useState("");
  const [lineas, setLineas] = useState<Linea[]>([]);
  const [error, setError] = useState<string | null>(null);
  const producto = (id?: string) => productos.find((p) => p.id === id);
  /** Cuánto cambia el valor del stock; `null` mientras falte el producto o el costo. */
  const diferencia = (l: Linea) => {
    const p = producto(l.productoId);
    return p && l.costo !== "" ? redondear(redondear(p.cantidad * Number(l.costo)) - redondear(p.cantidad * p.costoPromedio)) : null;
  };
  const total = lineas.reduce((a, l) => a + (diferencia(l) ?? 0), 0);
  const cambiar = (clave: number, cambios: Partial<Linea>) => setLineas((l) => l.map((x) => (x.clave === clave ? { ...x, ...cambios } : x)));
  const elegidos = new Set(lineas.map((l) => l.productoId));

  function abrir() {
    setFecha(hoy);
    setGlosa("");
    setLineas([lineaVacia()]);
    setError(null);
    setAbierto(true);
  }

  function guardar(e: React.FormEvent) {
    e.preventDefault();
    const completas = lineas.filter((l) => l.productoId);
    if (!completas.length) return setError("Agrega al menos un producto.");
    startTransition(async () => {
      const r = await crearRevalorizacionAction(empresaId, {
        fecha,
        glosa,
        lineas: completas.map((l) => ({ productoId: l.productoId!, costoNuevo: Number(l.costo) })),
      });
      if (r.ok) {
        toast.success(`Revalorización ${r.codigo} registrada`);
        setAbierto(false);
        router.refresh();
      } else setError(r.error);
    });
  }

  return (
    <>
      <Button type="button" onClick={abrir}>
        Nueva revalorización
      </Button>
      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent className="sm:max-w-6xl">
          <DialogHeader>
            <DialogTitle>Nueva revalorización de inventario</DialogTitle>
            <DialogDescription>
              Indica el costo unitario nuevo. La diferencia sobre el stock que hay se contabiliza contra la cuenta de aumento o de reducción del grupo de artículos.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={guardar} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
              <div className="space-y-2">
                <Label htmlFor="rv-fecha">Fecha</Label>
                <Input id="rv-fecha" type="date" required value={fecha} onChange={(e) => setFecha(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="rv-glosa">Motivo (opcional)</Label>
                <Input id="rv-glosa" maxLength={300} value={glosa} onChange={(e) => setGlosa(e.target.value)} />
              </div>
            </div>

            <div className="space-y-2">
              <div className="hidden gap-2 text-xs font-medium text-muted-foreground lg:grid lg:grid-cols-[2fr_6rem_8rem_8rem_8rem_2fr_2rem]">
                <span>Producto</span>
                <span className="text-right">Stock</span>
                <span className="text-right">Costo actual</span>
                <span className="text-right">Costo nuevo</span>
                <span className="text-right">Diferencia</span>
                <span>Contra la cuenta</span>
                <span />
              </div>
              {lineas.map((l) => {
                const p = producto(l.productoId);
                const d = diferencia(l);
                const cuenta = p && d ? (d > 0 ? p.aumento : p.reduccion) : null;
                return (
                  <div key={l.clave} className="grid items-center gap-2 lg:grid-cols-[2fr_6rem_8rem_8rem_8rem_2fr_2rem]">
                    <SelectorBuscable
                      value={l.productoId}
                      onValueChange={(v) => v !== l.productoId && cambiar(l.clave, { productoId: v, costo: "" })}
                      opciones={productos.filter((x) => x.id === l.productoId || !elegidos.has(x.id)).map((x) => ({ id: x.id, label: x.label }))}
                      placeholder="Producto"
                      ariaLabel="Producto"
                    />
                    <p className="text-right text-sm tabular-nums">{p ? num(p.cantidad, 6) : "—"}</p>
                    <p className="text-right text-sm tabular-nums">{p ? num(p.costoPromedio, 4) : "—"}</p>
                    <Input
                      type="number"
                      step="0.0001"
                      min="0"
                      aria-label="Costo nuevo"
                      className="text-right"
                      required={!!l.productoId}
                      value={l.costo}
                      onChange={(e) => cambiar(l.clave, { costo: e.target.value })}
                    />
                    <p className="text-right text-sm tabular-nums">{d == null ? "—" : num(d, 4)}</p>
                    <p className="text-sm text-muted-foreground">
                      {!p || !d ? "—" : (cuenta ?? <span className="text-destructive">Falta la cuenta de {d > 0 ? "aumento" : "reducción"} en su grupo de artículos</span>)}
                    </p>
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
                <Button type="button" variant="outline" size="sm" onClick={() => setLineas((x) => [...x, lineaVacia()])}>
                  Agregar producto
                </Button>
                <p className="text-sm">
                  Cambio estimado del inventario <span className="font-medium tabular-nums">${num(total, 4)}</span>
                </p>
              </div>
            </div>

            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAbierto(false)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending ? "Guardando..." : "Registrar revalorización"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function AnularRevalorizacion({ empresaId, id, codigo, hoy }: { empresaId: string; id: string; codigo: string; hoy: string }) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [fechaReversa, setFechaReversa] = useState(hoy);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function anular(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const r = await anularRevalorizacionAction(empresaId, id, { motivo, fechaReversa });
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
            <DialogDescription>Los productos vuelven al costo que tenían y el asiento se revierte con la fecha que indiques.</DialogDescription>
          </DialogHeader>
          <form onSubmit={anular} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="rv-motivo">Motivo</Label>
              <Input id="rv-motivo" required maxLength={500} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="rv-reversa">Fecha de la anulación</Label>
              <Input id="rv-reversa" type="date" required value={fechaReversa} onChange={(e) => setFechaReversa(e.target.value)} />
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
