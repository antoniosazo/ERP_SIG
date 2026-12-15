"use client";

import { formatearMonto } from "@/lib/formato";
import { Fragment, useState } from "react";
import Link from "next/link";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { FilaGrupo, useAgrupado, useExpandidos } from "./tabla-agrupada";

export type StockFila = {
  productoId: string;
  codigo: string;
  nombre: string;
  grupoId: string;
  grupoNombre: string;
  cantidad: number;
  costoPromedio: number;
  valor: number;
  almacenes: { id: string; codigo: string; cantidad: number }[];
};

const num = (v: number, d = 0) => v.toLocaleString("es-CL", { maximumFractionDigits: d });

const TODOS = "__todos__";

export function StockLista({
  empresaId,
  filas: todas,
  almacenes,
}: {
  empresaId: string;
  filas: StockFila[];
  almacenes: { id: string; label: string }[];
}) {
  const [almacenId, setAlmacenId] = useState(TODOS);
  const varios = almacenes.length > 1;
  const desglose = varios && almacenId === TODOS;
  // Filtrado por almacén, la cantidad y el valor son los de ese almacén.
  const filas =
    almacenId === TODOS
      ? todas
      : todas.flatMap((f) => {
          const enAlmacen = f.almacenes.find((a) => a.id === almacenId);
          return enAlmacen ? [{ ...f, cantidad: enAlmacen.cantidad, valor: enAlmacen.cantidad * f.costoPromedio }] : [];
        });
  const columnas = desglose ? 6 : 5;
  const valorTotal = filas.reduce((a, f) => a + f.valor, 0);
  const porGrupo = useAgrupado(filas, (f) => f.grupoId);
  const { expandidos, alternar } = useExpandidos();

  return (
    <div className="space-y-4">
    {varios && (
      <Select value={almacenId} onValueChange={setAlmacenId}>
        <SelectTrigger className="w-72" aria-label="Almacén">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={TODOS}>Todos los almacenes</SelectItem>
          {almacenes.map((a) => (
            <SelectItem key={a.id} value={a.id}>
              {a.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    )}
    <div className="rounded-xl ring-1 ring-foreground/10">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-32">Código</TableHead>
            <TableHead>Producto</TableHead>
            {desglose && <TableHead>Por almacén</TableHead>}
            <TableHead className="text-right">Cantidad</TableHead>
            <TableHead className="text-right">Costo promedio</TableHead>
            <TableHead className="text-right">Valor</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {[...porGrupo.entries()].map(([grupoId, items]) => {
            const abierto = expandidos.has(grupoId);
            const valorGrupo = items.reduce((a, f) => a + f.valor, 0);
            return (
              <Fragment key={grupoId}>
                <FilaGrupo abierto={abierto} onToggle={() => alternar(grupoId)} colSpan={columnas}>
                  {items[0]?.grupoNombre} ({items.length}) — {formatearMonto(valorGrupo)}
                </FilaGrupo>
                {abierto &&
                  items.map((f) => (
                    <TableRow key={f.productoId}>
                      <TableCell className="font-mono">
                        <Link
                          href={`/panel/${empresaId}/inventario/stock/${f.productoId}`}
                          className="hover:underline"
                        >
                          {f.codigo}
                        </Link>
                      </TableCell>
                      <TableCell className="font-medium">{f.nombre}</TableCell>
                      {desglose && (
                        <TableCell className="text-muted-foreground tabular-nums">
                          {f.almacenes.map((a) => `${a.codigo} ${num(a.cantidad, 4)}`).join(" · ") || "—"}
                        </TableCell>
                      )}
                      <TableCell className="text-right tabular-nums">{num(f.cantidad, 4)}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {num(f.costoPromedio, 4)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{formatearMonto(f.valor)}</TableCell>
                    </TableRow>
                  ))}
              </Fragment>
            );
          })}
          <TableRow className="font-medium">
            <TableCell colSpan={columnas - 1} className="text-right">
              Valor total del inventario
            </TableCell>
            <TableCell className="text-right tabular-nums">{formatearMonto(valorTotal)}</TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </div>
    </div>
  );
}
