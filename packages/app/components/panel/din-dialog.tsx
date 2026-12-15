"use client";

import { formatearMonto } from "@/lib/formato";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { crearDinAction } from "@/lib/actions/importaciones";
import { AyudaError } from "@/components/panel/ayuda-error";
import { SelectorBuscable } from "@/components/panel/selector-buscable";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const redondear = (n: number) => Math.round(n);
const fmt = (n: number) => formatearMonto(n);

/** Registro de una declaración de ingreso con los montos en pesos de la declaración. */
export function DinDialog({
  empresaId,
  carpetaId,
  proveedores,
  hoy,
}: {
  empresaId: string;
  carpetaId?: string;
  proveedores: { id: string; label: string }[];
  hoy: string;
}) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [terceroId, setTerceroId] = useState("");
  const [folio, setFolio] = useState("");
  const [fecha, setFecha] = useState(hoy);
  const [cifUsd, setCifUsd] = useState("");
  const [cif, setCif] = useState("");
  const [derecho, setDerecho] = useState("");
  const [otros, setOtros] = useState("");
  const [iva, setIva] = useState("");
  const [error, setError] = useState<string | null>(null);

  const n = (v: string) => Number(v) || 0;
  const ivaEsperado = redondear((n(cif) + n(derecho)) * 0.19);
  const ivaDistinto = n(cif) > 0 && n(iva) > 0 && Math.abs(n(iva) - ivaEsperado) > Math.max(100, ivaEsperado * 0.001);
  const total = n(derecho) + n(otros) + n(iva);

  function crear() {
    if (!terceroId) return setError("Elige a quién se le paga la declaración.");
    setError(null);
    startTransition(async () => {
      const r = await crearDinAction(empresaId, {
        carpetaId: carpetaId ?? null,
        terceroId,
        folio,
        fecha,
        cifUsd: cifUsd ? n(cifUsd) : null,
        cif: n(cif),
        derecho: n(derecho),
        otros: n(otros),
        iva: n(iva),
      });
      if (r.ok) {
        toast.success("Declaración contabilizada");
        setAbierto(false);
        router.push(`/panel/${empresaId}/compras/documentos/${r.id}`);
      } else setError(r.error);
    });
  }

  const monto = (id: string, etiqueta: string, valor: string, poner: (v: string) => void) => (
    <div className="space-y-2">
      <Label htmlFor={id}>{etiqueta}</Label>
      <Input id={id} type="number" min={0} step="1" value={valor} onChange={(e) => poner(e.target.value)} />
    </div>
  );

  return (
    <>
      <Button type="button" onClick={() => setAbierto(true)}>
        Registrar DIN
      </Button>
      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Declaración de ingreso (DIN, 914)</DialogTitle>
            <DialogDescription>
              Copia los montos en pesos de la declaración. El derecho y otros cargos quedan como costo de importación; el
              IVA, como crédito fiscal.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2">
              <Label>Se paga a (agente de aduana o Tesorería)</Label>
              <SelectorBuscable
                value={terceroId}
                onValueChange={(v) => setTerceroId(v ?? "")}
                opciones={proveedores}
                placeholder="Selecciona un proveedor"
                ariaLabel="Se paga a"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="din-folio">N° de la declaración</Label>
              <Input id="din-folio" value={folio} onChange={(e) => setFolio(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="din-fecha">Fecha</Label>
              <Input id="din-fecha" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
            </div>
            {monto("din-cifusd", "Valor CIF en USD (informativo)", cifUsd, setCifUsd)}
            {monto("din-cif", "Valor CIF en pesos", cif, setCif)}
            {monto("din-derecho", "Derecho ad valorem", derecho, setDerecho)}
            {monto("din-otros", "Otros cargos", otros, setOtros)}
            {monto("din-iva", "IVA de importación", iva, setIva)}
            <div className="space-y-1 self-end text-right">
              <p className="text-sm text-muted-foreground">Total a pagar</p>
              <p className="text-lg font-semibold tabular-nums">{fmt(total)}</p>
            </div>
          </div>
          {ivaDistinto && (
            <p className="text-sm text-amber-700 dark:text-amber-400">
              El 19 % de CIF más derecho es {fmt(ivaEsperado)}. Revisa que el IVA sea el de la declaración.
            </p>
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
            <Button type="button" onClick={crear} disabled={isPending}>
              {isPending ? "Guardando..." : "Contabilizar DIN"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
