"use client";

import { formatearMonto } from "@/lib/formato";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { DocumentoAbierto } from "@erp/db";
import { aplicarSaldoPagoAction, quitarAplicacionPagoAction } from "@/lib/actions/pagos";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

const fmt = (n: number) => formatearMonto(n);
// Solo limpia el ruido de sumar: los decimales de cada moneda los valida el servidor.
const redondear = (n: number) => Math.round(n * 1e4) / 1e4;

/** Lo que el cobro o pago dejó a cuenta, para saldar con ello documentos posteriores. */
export function PagoAplicar({
  empresaId,
  pagoId,
  disponible,
  documentos,
}: {
  empresaId: string;
  pagoId: string;
  disponible: number;
  documentos: DocumentoAbierto[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [montos, setMontos] = useState<Record<string, string>>({});
  const aplicaciones = documentos
    .map((d) => ({ documentoId: d.id, monto: Number(montos[d.id] || 0) }))
    .filter((a) => a.monto > 0);
  const total = redondear(aplicaciones.reduce((a, x) => a + x.monto, 0));
  const queda = redondear(disponible - total);

  function aplicar() {
    startTransition(async () => {
      const r = await aplicarSaldoPagoAction(empresaId, pagoId, aplicaciones);
      if (r.ok) {
        toast.success("Saldo aplicado a los documentos.");
        setMontos({});
        router.refresh();
      } else toast.error(r.error);
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Aplicar lo que quedó a cuenta ({fmt(disponible)})</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 overflow-x-auto">
        {documentos.length === 0 ? (
          <p className="text-sm text-muted-foreground">No hay documentos con saldo para aplicar.</p>
        ) : (
          <>
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-1">Documento</th>
                  <th>Folio</th>
                  <th>Vence</th>
                  <th className="text-right">Saldo</th>
                  <th className="text-right">Aplicar</th>
                </tr>
              </thead>
              <tbody>
                {documentos.map((d) => (
                  <tr key={d.id} className="border-t">
                    <td className="py-1.5">
                      {d.tipo} <span className="font-mono text-muted-foreground">{d.numeroInterno}</span>
                    </td>
                    <td className="font-mono">{d.folio ?? "—"}</td>
                    <td>{d.fechaVencimiento}</td>
                    <td className="text-right tabular-nums">{fmt(d.saldo)}</td>
                    <td className="py-1">
                      <div className="flex items-center justify-end gap-2">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            const libre = redondear(queda + Number(montos[d.id] || 0));
                            setMontos((m) => ({ ...m, [d.id]: String(Math.max(Math.min(d.saldo, libre), 0)) }));
                          }}
                        >
                          Todo
                        </Button>
                        <Input
                          type="number"
                          min="0"
                          step="any"
                          inputMode="decimal"
                          className="w-32 text-right"
                          aria-label={`Monto a aplicar a ${d.numeroInterno}`}
                          value={montos[d.id] ?? ""}
                          onChange={(e) => setMontos((m) => ({ ...m, [d.id]: e.target.value }))}
                        />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
              <span className={queda < 0 ? "text-destructive" : "text-muted-foreground"}>
                Se aplica {fmt(total)} · quedan {fmt(queda)} a cuenta
              </span>
              <Button type="button" disabled={isPending || total <= 0 || queda < 0} onClick={aplicar}>
                {isPending ? "Aplicando…" : "Aplicar"}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">No genera un asiento: el monto ya está en la cuenta del cliente o proveedor.</p>
          </>
        )}
      </CardContent>
    </Card>
  );
}

export function QuitarAplicacion({ empresaId, pagoId, documentoId }: { empresaId: string; pagoId: string; documentoId: string }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  function quitar() {
    if (!confirm("El documento recupera su saldo y el monto vuelve a quedar a cuenta. ¿Quitar la aplicación?")) return;
    startTransition(async () => {
      const r = await quitarAplicacionPagoAction(empresaId, pagoId, documentoId);
      if (r.ok) {
        toast.success("Aplicación quitada.");
        router.refresh();
      } else toast.error(r.error);
    });
  }
  return (
    <Button type="button" variant="ghost" size="sm" disabled={isPending} onClick={quitar}>
      Quitar
    </Button>
  );
}
