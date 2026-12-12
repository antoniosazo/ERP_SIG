"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import { anularTrasladoAction, crearTrasladoAction } from "@/lib/actions/traslados";
import { SelectorBuscable } from "@/components/panel/selector-buscable";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export type AlmacenTraslado = { id: string; label: string };
/** Lo que hay de un producto en un almacén. */
export type ExistenciaTraslado = { almacenId: string; productoId: string; label: string; cantidad: number };

type Linea = { clave: number; productoId?: string; cantidad: string };

const num = (v: number) => v.toLocaleString("es-CL", { maximumFractionDigits: 6 });
let siguiente = 0;
const lineaVacia = (): Linea => ({ clave: ++siguiente, cantidad: "" });

export function NuevoTrasladoDialog({
  empresaId,
  almacenes,
  existencias,
  hoy,
}: {
  empresaId: string;
  /** Solo los activos. */
  almacenes: AlmacenTraslado[];
  existencias: ExistenciaTraslado[];
  hoy: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [abierto, setAbierto] = useState(false);
  const [origen, setOrigen] = useState("");
  const [destino, setDestino] = useState("");
  const [fecha, setFecha] = useState(hoy);
  const [folioGuia, setFolioGuia] = useState("");
  const [glosa, setGlosa] = useState("");
  const [lineas, setLineas] = useState<Linea[]>(() => [lineaVacia()]);
  const [error, setError] = useState<string | null>(null);

  const enOrigen = existencias.filter((e) => e.almacenId === origen);
  const cambiar = (clave: number, cambios: Partial<Linea>) =>
    setLineas((l) => l.map((x) => (x.clave === clave ? { ...x, ...cambios } : x)));

  function abrir() {
    setOrigen("");
    setDestino("");
    setFecha(hoy);
    setFolioGuia("");
    setGlosa("");
    setLineas([lineaVacia()]);
    setError(null);
    setAbierto(true);
  }

  function guardar(e: React.FormEvent) {
    e.preventDefault();
    if (!origen || !destino) return setError("Elige el almacén de origen y el de destino.");
    const completas = lineas.filter((l) => l.productoId);
    if (!completas.length) return setError("Agrega al menos un producto.");
    startTransition(async () => {
      const r = await crearTrasladoAction(empresaId, {
        fecha,
        almacenOrigenId: origen,
        almacenDestinoId: destino,
        folioGuia,
        glosa,
        lineas: completas.map((l) => ({ productoId: l.productoId!, cantidad: Number(l.cantidad) })),
      });
      if (r.ok) {
        toast.success(`Traslado ${r.codigo} registrado`);
        setAbierto(false);
        router.refresh();
      } else setError(r.error);
    });
  }

  const selector = (id: string, etiqueta: string, valor: string, cambiarValor: (v: string) => void, excluir: string) => (
    <div className="space-y-2">
      <Label htmlFor={id}>{etiqueta}</Label>
      <Select value={valor} onValueChange={cambiarValor}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder="Elige un almacén" />
        </SelectTrigger>
        <SelectContent>
          {almacenes
            .filter((a) => a.id !== excluir)
            .map((a) => (
              <SelectItem key={a.id} value={a.id}>
                {a.label}
              </SelectItem>
            ))}
        </SelectContent>
      </Select>
    </div>
  );

  return (
    <>
      <Button type="button" onClick={abrir}>
        Nuevo traslado
      </Button>
      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Nuevo traslado</DialogTitle>
            <DialogDescription>Mueve mercadería entre almacenes. No cambia el costo ni genera asiento.</DialogDescription>
          </DialogHeader>
          <form onSubmit={guardar} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              {selector("tr-origen", "Origen", origen, (v) => { setOrigen(v); setLineas([lineaVacia()]); }, destino)}
              {selector("tr-destino", "Destino", destino, setDestino, origen)}
              <div className="space-y-2">
                <Label htmlFor="tr-fecha">Fecha</Label>
                <Input id="tr-fecha" type="date" required value={fecha} onChange={(e) => setFecha(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="tr-guia">Folio de la guía de despacho</Label>
                <Input id="tr-guia" maxLength={40} value={folioGuia} onChange={(e) => setFolioGuia(e.target.value)} />
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-sm font-medium">Productos</p>
              {!origen ? (
                <p className="text-sm text-muted-foreground">Elige primero el origen.</p>
              ) : enOrigen.length === 0 ? (
                <p className="text-sm text-muted-foreground">Ese almacén no tiene stock.</p>
              ) : (
                <>
                  {lineas.map((l) => (
                    <div key={l.clave} className="flex items-center gap-2">
                      <div className="min-w-0 flex-1">
                        <SelectorBuscable
                          value={l.productoId}
                          onValueChange={(v) => cambiar(l.clave, { productoId: v })}
                          opciones={enOrigen.map((e) => ({ id: e.productoId, label: `${e.label} (disponible ${num(e.cantidad)})` }))}
                          placeholder="Selecciona un producto"
                        />
                      </div>
                      <Input
                        type="number"
                        step="0.000001"
                        min="0"
                        aria-label="Cantidad"
                        placeholder="Cantidad"
                        className="w-32 text-right"
                        required={!!l.productoId}
                        value={l.cantidad}
                        onChange={(e) => cambiar(l.clave, { cantidad: e.target.value })}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Quitar producto"
                        disabled={lineas.length === 1}
                        onClick={() => setLineas((x) => x.filter((y) => y.clave !== l.clave))}
                      >
                        <Trash2Icon />
                      </Button>
                    </div>
                  ))}
                  <Button type="button" variant="outline" size="sm" onClick={() => setLineas((x) => [...x, lineaVacia()])}>
                    Agregar producto
                  </Button>
                </>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="tr-glosa">Glosa (opcional)</Label>
              <Input id="tr-glosa" maxLength={300} value={glosa} onChange={(e) => setGlosa(e.target.value)} />
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAbierto(false)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending ? "Guardando..." : "Registrar traslado"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function AnularTraslado({ empresaId, id, codigo, hoy }: { empresaId: string; id: string; codigo: string; hoy: string }) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [fechaReversa, setFechaReversa] = useState(hoy);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function anular(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const r = await anularTrasladoAction(empresaId, id, { motivo, fechaReversa });
      if (r.ok) {
        toast.success("Traslado anulado");
        setAbierto(false);
        router.refresh();
      } else setError(r.error);
    });
  }

  return (
    <>
      <Button type="button" size="xs" variant="destructive" onClick={() => { setError(null); setAbierto(true); }}>
        Anular
      </Button>
      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Anular {codigo}</DialogTitle>
            <DialogDescription>La mercadería vuelve al almacén de origen.</DialogDescription>
          </DialogHeader>
          <form onSubmit={anular} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="tr-motivo">Motivo</Label>
              <Input id="tr-motivo" required maxLength={500} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="tr-reversa">Fecha de la anulación</Label>
              <Input id="tr-reversa" type="date" required value={fechaReversa} onChange={(e) => setFechaReversa(e.target.value)} />
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAbierto(false)}>
                Cancelar
              </Button>
              <Button type="submit" variant="destructive" disabled={isPending}>
                {isPending ? "Anulando..." : "Anular traslado"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
