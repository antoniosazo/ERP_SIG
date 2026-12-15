"use client";

import { formatearMonto } from "@/lib/formato";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { BanknoteIcon } from "lucide-react";
import { toast } from "sonner";
import { crearAnticipoCompraAction } from "@/lib/actions/compras";
import { AyudaError } from "@/components/panel/ayuda-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export type DatosAnticipo = {
  /** Total de la orden y lo ya pedido como anticipo, en su moneda. */
  total: number;
  pedido: number;
  moneda: string;
  extranjera: boolean;
  /** Decimales de la moneda de la orden. */
  decimales: number;
  hoy: string;
};

const redondear = (n: number, decimales = 4) => Math.round(n * 10 ** decimales) / 10 ** decimales;

export function PedirAnticipoDialog({ empresaId, pedidoId, datos }: { empresaId: string; pedidoId: string; datos: DatosAnticipo }) {
  const router = useRouter();
  const queda = redondear(datos.total - datos.pedido);
  const [abierto, setAbierto] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [pct, setPct] = useState("");
  const [monto, setMonto] = useState("");
  const [fecha, setFecha] = useState(datos.hoy);
  const [tipoCambio, setTipoCambio] = useState("");
  const [folio, setFolio] = useState("");
  const [error, setError] = useState<string | null>(null);

  function crear() {
    const valor = Number(monto);
    if (!(valor > 0)) return setError("Indica el monto o el porcentaje del anticipo.");
    setError(null);
    startTransition(async () => {
      const r = await crearAnticipoCompraAction(empresaId, {
        pedidoId,
        monto: valor,
        fecha,
        tipoCambio: datos.extranjera && tipoCambio ? Number(tipoCambio) : null,
        folio: folio.trim() || null,
      });
      if (r.ok) {
        toast.success("Anticipo contabilizado");
        setAbierto(false);
        router.push(`/panel/${empresaId}/compras/documentos/${r.docId}`);
      } else setError(r.error);
    });
  }

  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => setAbierto(true)} disabled={queda <= 0}>
        <BanknoteIcon className="mr-1 size-4" />
        Pedir anticipo
      </Button>
      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Pedir anticipo</DialogTitle>
            <DialogDescription>
              Registra la factura de anticipo del proveedor (sin IVA) y la contabiliza. Después se paga como cualquier
              factura. Orden: {formatearMonto(datos.total)} {datos.moneda}; disponible para anticipo:{" "}
              {formatearMonto(queda)}.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="ant-pct">% de la orden</Label>
              <Input
                id="ant-pct"
                type="number"
                min={0}
                max={100}
                step="0.01"
                value={pct}
                onChange={(e) => {
                  setPct(e.target.value);
                  setMonto(e.target.value ? String(redondear((datos.total * Number(e.target.value)) / 100, datos.decimales)) : "");
                }}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ant-monto">Monto ({datos.moneda})</Label>
              <Input
                id="ant-monto"
                type="number"
                min={0}
                step="any"
                value={monto}
                onChange={(e) => {
                  setMonto(e.target.value);
                  setPct("");
                }}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ant-fecha">Fecha</Label>
              <Input id="ant-fecha" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ant-folio">N° de factura proforma</Label>
              <Input id="ant-folio" value={folio} onChange={(e) => setFolio(e.target.value)} />
            </div>
            {datos.extranjera && (
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="ant-tc">Tipo de cambio (pesos por 1 {datos.moneda})</Label>
                <Input
                  id="ant-tc"
                  type="number"
                  min={0}
                  step="0.000001"
                  placeholder="Vacío: el de la tabla para esa fecha"
                  value={tipoCambio}
                  onChange={(e) => setTipoCambio(e.target.value)}
                />
              </div>
            )}
          </div>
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
              {isPending ? "Guardando..." : "Contabilizar anticipo"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
