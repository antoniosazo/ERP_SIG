"use client";

import { formatearMonto } from "@/lib/formato";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { anularDocumentoCompraAction } from "@/lib/actions/compras";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const fmt = (n: number) => formatearMonto(n);

export function DinDetalle({
  empresaId,
  docId,
  datos,
  puedeAnular,
  hoy,
}: {
  empresaId: string;
  docId: string;
  datos: {
    numeroInterno: string | null;
    folio: string | null;
    fecha: string;
    proveedor: string;
    estado: string;
    cifUsd: number | null;
    cif: number;
    derecho: number;
    otros: number;
    iva: number;
    total: number;
  };
  puedeAnular: boolean;
  hoy: string;
}) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [fechaReversa, setFechaReversa] = useState(hoy);
  const [isPending, startTransition] = useTransition();

  function anular() {
    if (!motivo.trim()) return void toast.error("Indica el motivo de la anulación.");
    startTransition(async () => {
      const r = await anularDocumentoCompraAction(empresaId, docId, { motivo, fechaReversa });
      if (r.ok) {
        toast.success("Declaración anulada y reversada");
        setAbierto(false);
        router.refresh();
      } else toast.error(r.error);
    });
  }

  const dato = (etiqueta: string, valor: string) => (
    <div>
      <p className="text-sm text-muted-foreground">{etiqueta}</p>
      <p className="tabular-nums">{valor}</p>
    </div>
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {datos.numeroInterno} · DIN {datos.folio}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          {dato("Se paga a", datos.proveedor)}
          {dato("Fecha", datos.fecha)}
          {dato("Estado", datos.estado === "anulado" ? "Anulado" : "Contabilizado")}
          {dato("Valor CIF en USD", datos.cifUsd === null ? "—" : fmt(datos.cifUsd))}
          {dato("Valor CIF en pesos", fmt(datos.cif))}
          {dato("Derecho ad valorem (costo)", fmt(datos.derecho))}
          {dato("Otros cargos (costo)", fmt(datos.otros))}
          {dato("IVA de importación (crédito fiscal)", fmt(datos.iva))}
          {dato("Total a pagar", fmt(datos.total))}
        </div>
        {puedeAnular && datos.estado !== "anulado" && (
          <Button type="button" variant="destructive" onClick={() => setAbierto(true)}>
            Anular
          </Button>
        )}
      </CardContent>
      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Anular la declaración</DialogTitle>
            <DialogDescription>Se crea el asiento de reversa. Si tiene un pago, anúlalo primero.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="din-motivo">Motivo</Label>
            <Input id="din-motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="din-reversa">Fecha de la reversa</Label>
            <Input id="din-reversa" type="date" value={fechaReversa} onChange={(e) => setFechaReversa(e.target.value)} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setAbierto(false)}>
              Cancelar
            </Button>
            <Button type="button" variant="destructive" onClick={anular} disabled={isPending}>
              {isPending ? "Anulando..." : "Anular"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
