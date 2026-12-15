"use client";

import { formatearMonto } from "@/lib/formato";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { PagoTipo } from "@erp/shared";
import { PAGO_META } from "@/lib/pagos";
import { TerceroEnlace } from "@/components/panel/tercero-enlace";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export type PagoFila = {
  id: string;
  numeroInterno: string;
  fechaPago: string;
  /** Nulos en los pagos directos a cuentas. */
  tercero: string | null;
  terceroId: string | null;
  cuentas: string;
  anticipo: number;
  medios: string;
  montoTotal: number;
  montoAplicado: number;
  estado: string;
  monedaExtranjera: string | null;
};

const fmt = (n: number) => formatearMonto(n);

export function PagosLista({
  empresaId,
  tipo,
  filas,
}: {
  empresaId: string;
  tipo: PagoTipo;
  filas: PagoFila[];
}) {
  const router = useRouter();
  const meta = PAGO_META[tipo];
  const base = `/panel/${empresaId}/tesoreria/${meta.slug}`;
  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button asChild>
          <Link href={`${base}/nuevo`}>Nuevo {meta.singular}</Link>
        </Button>
      </div>
      {filas.length === 0 ? (
        <p className="text-sm text-muted-foreground">Aún no hay {meta.titulo.toLowerCase()}.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl ring-1 ring-foreground/10">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-28">N°</TableHead>
                <TableHead className="w-28">Fecha</TableHead>
                <TableHead>{meta.tercero} o cuenta</TableHead>
                <TableHead>Medios</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="text-right">Aplicado</TableHead>
                <TableHead className="text-right">Anticipo</TableHead>
                <TableHead>Estado</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filas.map((p) => (
                <TableRow
                  key={p.id}
                  className="cursor-pointer"
                  onClick={(e) => {
                    if ((e.target as HTMLElement).closest("a")) return;
                    router.push(`${base}/${p.id}`);
                  }}
                >
                  <TableCell className="font-mono font-medium">
                    <Link href={`${base}/${p.id}`} className="hover:underline">
                      {p.numeroInterno}
                    </Link>
                  </TableCell>
                  <TableCell className="tabular-nums text-muted-foreground">{p.fechaPago}</TableCell>
                  <TableCell>
                    <TerceroEnlace empresaId={empresaId} terceroId={p.terceroId}>
                      {p.tercero ?? p.cuentas}
                    </TerceroEnlace>
                  </TableCell>
                  <TableCell className="text-muted-foreground">{p.medios || "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{p.monedaExtranjera && `${p.monedaExtranjera} `}{fmt(p.montoTotal)}</TableCell>
                  <TableCell className="text-right tabular-nums">{p.terceroId ? fmt(p.montoAplicado) : "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{p.terceroId ? fmt(p.anticipo) : "—"}</TableCell>
                  <TableCell>
                    <Badge variant={p.estado === "contabilizado" ? "default" : "secondary"}>
                      {p.estado === "contabilizado" ? "Contabilizado" : "Anulado"}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
