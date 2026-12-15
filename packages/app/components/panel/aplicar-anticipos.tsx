"use client";

import { formatearMonto } from "@/lib/formato";
import { useEffect, useState } from "react";
import type { AnticipoDisponible } from "@erp/db";
import { anticiposDisponiblesAction } from "@/lib/actions/compras";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export type AnticipoAplicado = { anticipoId: string; monto: number };

const fmt = (n: number) => formatearMonto(n);
// Solo limpia el ruido de sumar: los decimales de cada moneda los valida el servidor.
const redondear = (n: number) => Math.round(n * 1e4) / 1e4;

/** Descuento de anticipos ya pagados en la factura que se está registrando. */
export function AplicarAnticipos({
  empresaId,
  terceroId,
  monedaId,
  docId,
  total,
  valor,
  onChange,
}: {
  empresaId: string;
  terceroId: string;
  monedaId: string;
  docId: string | null;
  total: number;
  valor: AnticipoAplicado[];
  onChange: (valor: AnticipoAplicado[]) => void;
}) {
  const clave = `${terceroId}|${monedaId}`;
  const [carga, setCarga] = useState<{ clave: string; lista: AnticipoDisponible[] } | null>(null);

  useEffect(() => {
    let vigente = true;
    if (!terceroId || !monedaId) return;
    anticiposDisponiblesAction(empresaId, terceroId, monedaId, docId ?? undefined).then((lista) => {
      if (vigente) setCarga({ clave, lista });
    });
    return () => {
      vigente = false;
    };
  }, [empresaId, terceroId, monedaId, docId, clave]);

  const lista = carga?.clave === clave ? carga.lista : [];
  if (carga?.clave !== clave) return null;
  // Guardados en un borrador pero ya sin saldo (p. ej. descontados en otra factura).
  const sobrantes = valor.filter((v) => !lista.some((a) => a.id === v.anticipoId));
  if (lista.length === 0 && sobrantes.length === 0) return null;

  const montoDe = (id: string) => valor.find((v) => v.anticipoId === id)?.monto ?? 0;
  // Solo cuentan los anticipos de este proveedor y moneda.
  const vigentes = valor.filter((v) => lista.some((a) => a.id === v.anticipoId));
  const descontado = redondear(vigentes.reduce((a, v) => a + v.monto, 0));
  const poner = (anticipoId: string, monto: number) => {
    const resto = vigentes.filter((v) => v.anticipoId !== anticipoId);
    onChange(monto > 0 ? [...resto, { anticipoId, monto }] : resto);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Anticipos pagados a este proveedor</CardTitle>
        <p className="text-sm text-muted-foreground">
          Indica cuánto descontar de esta factura. Lo descontado no se vuelve a pagar.
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        {sobrantes.length > 0 && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
            <p>Este documento tiene guardado un anticipo que ya no tiene saldo disponible.</p>
            <Button type="button" size="xs" variant="outline" onClick={() => onChange(vigentes)}>
              Quitar
            </Button>
          </div>
        )}
        <div className="overflow-x-auto rounded-xl ring-1 ring-foreground/10">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Anticipo</TableHead>
                <TableHead>Fecha</TableHead>
                <TableHead className="text-right">Disponible</TableHead>
                <TableHead className="text-right">A descontar</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {lista.map((a) => (
                <TableRow key={a.id}>
                  <TableCell className="font-mono">{a.numeroInterno}</TableCell>
                  <TableCell>{a.fechaEmision}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(a.disponible)}</TableCell>
                  <TableCell className="text-right">
                    <Input
                      type="number"
                      step="any"
                      min={0}
                      max={a.disponible}
                      aria-label={`Monto a descontar del anticipo ${a.numeroInterno}`}
                      className="ml-auto w-36 text-right"
                      value={montoDe(a.id) || ""}
                      onChange={(e) => poner(a.id, Number(e.target.value))}
                    />
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        const libre = redondear(total - (descontado - montoDe(a.id)));
                        poner(a.id, Math.max(0, Math.min(a.disponible, libre)));
                      }}
                    >
                      Usar
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <p className="text-right text-sm">
          Total {fmt(total)} − anticipos {fmt(descontado)} ={" "}
          <span className="font-medium tabular-nums">por pagar {fmt(redondear(total - descontado))}</span>
        </p>
      </CardContent>
    </Card>
  );
}
