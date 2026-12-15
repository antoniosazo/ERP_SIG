"use client";

import { formatearMonto } from "@/lib/formato";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { VistaPreviaPrecioEntrega } from "@erp/db";
import type { CriterioReparto } from "@erp/shared";
import { anularPrecioEntregaAction, crearPrecioEntregaAction, vistaPreviaPrecioEntregaAction } from "@/lib/actions/importaciones";
import { AyudaError } from "@/components/panel/ayuda-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const fmt = (n: number) => formatearMonto(n);
const cantidad = (n: number) => n.toLocaleString("es-CL", { maximumFractionDigits: 6 });

export const NOMBRE_CRITERIO: Record<CriterioReparto, string> = {
  valor: "Valor de la mercadería",
  cantidad: "Cantidad",
  peso: "Peso",
  volumen: "Volumen",
};

export function RepartirCostosDialog({
  empresaId,
  carpetaId,
  costos,
  hoy,
}: {
  empresaId: string;
  carpetaId: string;
  costos: { id: string; label: string; pendiente: number }[];
  hoy: string;
}) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [excluidos, setExcluidos] = useState<string[]>([]);
  const [criterio, setCriterio] = useState<CriterioReparto>("valor");
  const [fecha, setFecha] = useState(hoy);
  const [previa, setPrevia] = useState<VistaPreviaPrecioEntrega | null>(null);
  const [error, setError] = useState<string | null>(null);

  const elegidos = costos.filter((c) => !excluidos.includes(c.id));
  const total = elegidos.reduce((a, c) => a + c.pendiente, 0);
  const entrada = { carpetaId, fecha, criterio, documentoIds: elegidos.map((c) => c.id) };
  const olvidar = () => {
    setPrevia(null);
    setError(null);
  };

  function calcular() {
    startTransition(async () => {
      const r = await vistaPreviaPrecioEntregaAction(empresaId, entrada);
      if (r.ok) {
        setPrevia(r.data);
        setError(null);
      } else setError(r.error);
    });
  }

  function contabilizar() {
    startTransition(async () => {
      const r = await crearPrecioEntregaAction(empresaId, entrada);
      if (r.ok) {
        toast.success("Costos repartidos");
        setAbierto(false);
        olvidar();
        router.refresh();
      } else setError(r.error);
    });
  }

  return (
    <>
      <Button type="button" onClick={() => { olvidar(); setAbierto(true); }}>
        Repartir costos
      </Button>
      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>Precio de entrega</DialogTitle>
            <DialogDescription>
              Suma los costos de importación al valor de la mercadería recibida. Lo que ya no está en stock va a costo de venta.
            </DialogDescription>
          </DialogHeader>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Costos a repartir</legend>
            {costos.map((c) => (
              <label key={c.id} className="flex items-center justify-between gap-3 rounded-md border p-2 text-sm">
                <span className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    className="size-4"
                    checked={!excluidos.includes(c.id)}
                    onChange={(e) => {
                      setExcluidos((x) => (e.target.checked ? x.filter((id) => id !== c.id) : [...x, c.id]));
                      olvidar();
                    }}
                  />
                  {c.label}
                </span>
                <span className="tabular-nums">{fmt(c.pendiente)}</span>
              </label>
            ))}
            <p className="text-right text-sm font-medium tabular-nums">Total a repartir: {fmt(total)}</p>
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>Repartir según</Label>
              <Select value={criterio} onValueChange={(v) => { setCriterio(v as CriterioReparto); olvidar(); }}>
                <SelectTrigger className="w-full" aria-label="Repartir según">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(NOMBRE_CRITERIO).map(([id, nombre]) => (
                    <SelectItem key={id} value={id}>
                      {nombre}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="pe-fecha">Fecha contable</Label>
              <Input id="pe-fecha" type="date" value={fecha} onChange={(e) => { setFecha(e.target.value); olvidar(); }} />
            </div>
          </div>
          {previa && (
            <div className="overflow-x-auto rounded-xl ring-1 ring-foreground/10">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Producto</TableHead>
                    <TableHead>Entrada</TableHead>
                    <TableHead className="text-right">Cantidad</TableHead>
                    <TableHead className="text-right">Valor recibido</TableHead>
                    <TableHead className="text-right">Costo asignado</TableHead>
                    <TableHead className="text-right">A existencias</TableHead>
                    <TableHead className="text-right">A costo de venta</TableHead>
                    <TableHead className="text-right">Costo unitario final</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {previa.lineas.map((l) => (
                    <TableRow key={`${l.entradaId}-${l.productoId}`}>
                      <TableCell>{l.codigo} {l.nombre}</TableCell>
                      <TableCell className="font-mono">{l.entrada}</TableCell>
                      <TableCell className="text-right tabular-nums">{cantidad(l.cantidad)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(l.valor)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(l.asignado)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(l.aExistencias)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(l.aCostoVenta)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(l.costoUnitario)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          {error && (
            <div role="alert" className="space-y-1 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
              <p>{error}</p>
              <AyudaError empresaId={empresaId} mensajes={[error]} />
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setAbierto(false)}>
              Cancelar
            </Button>
            {previa ? (
              <Button type="button" onClick={contabilizar} disabled={isPending}>
                {isPending ? "Guardando..." : "Contabilizar reparto"}
              </Button>
            ) : (
              <Button type="button" onClick={calcular} disabled={isPending || elegidos.length === 0}>
                {isPending ? "Calculando..." : "Calcular"}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function AnularPrecioEntrega({ empresaId, carpetaId, id, codigo, hoy }: { empresaId: string; carpetaId: string; id: string; codigo: string; hoy: string }) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [fecha, setFecha] = useState(hoy);
  const [isPending, startTransition] = useTransition();

  function anular() {
    startTransition(async () => {
      const r = await anularPrecioEntregaAction(empresaId, carpetaId, id, fecha);
      if (r.ok) {
        toast.success("Reparto anulado");
        setAbierto(false);
        router.refresh();
      } else toast.error(r.error);
    });
  }

  return (
    <>
      <Button type="button" size="xs" variant="destructive" onClick={() => setAbierto(true)}>
        Anular
      </Button>
      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Anular {codigo}</DialogTitle>
            <DialogDescription>Se reversa el asiento y el costo sale del inventario. Los costos quedan otra vez por repartir.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="pe-reversa">Fecha de la reversa</Label>
            <Input id="pe-reversa" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setAbierto(false)}>
              Cancelar
            </Button>
            <Button type="button" variant="destructive" onClick={anular} disabled={isPending}>
              {isPending ? "Anulando..." : "Anular reparto"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
