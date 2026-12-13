"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { anularDocumentoCompraAction } from "@/lib/actions/compras";
import { anularDocumentoVentaAction } from "@/lib/actions/ventas";

export function AnularSaldoInicial({
  empresaId,
  docId,
  origen,
  fechaApertura,
}: {
  empresaId: string;
  docId: string;
  origen: "venta" | "compra";
  fechaApertura: string;
}) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [pendiente, iniciar] = useTransition();
  const [motivo, setMotivo] = useState("");
  const [fechaReversa, setFechaReversa] = useState(fechaApertura);

  function anular() {
    iniciar(async () => {
      const accion = origen === "venta" ? anularDocumentoVentaAction : anularDocumentoCompraAction;
      const r = await accion(empresaId, docId, { motivo, fechaReversa });
      if (r.ok) {
        toast.success("Saldo inicial anulado");
        setAbierto(false);
        router.refresh();
      } else {
        toast.error(r.error);
      }
    });
  }

  return (
    <>
      <Button variant="outline" onClick={() => setAbierto(true)}>
        Anular
      </Button>
      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Anular saldo inicial</DialogTitle>
            <DialogDescription>Se reversa su asiento y el folio queda libre para volver a cargarlo. Con la fecha de la apertura, el saldo errado no aparece en ningún corte.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2">
              <Label htmlFor="motivo-anulacion">Motivo</Label>
              <Input id="motivo-anulacion" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="fecha-reversa">Fecha de reversa</Label>
              <Input id="fecha-reversa" type="date" min={fechaApertura} value={fechaReversa} onChange={(e) => setFechaReversa(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAbierto(false)} disabled={pendiente}>
              Cancelar
            </Button>
            <Button variant="destructive" onClick={anular} disabled={pendiente || !motivo.trim()}>
              {pendiente ? "Anulando..." : "Anular"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
