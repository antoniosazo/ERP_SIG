import { formatearMonto } from "@/lib/formato";
import { notFound } from "next/navigation";
import Link from "next/link";
import { listarAlmacenes, listarKardex, listarProductos } from "@erp/db";
import { TypographyHeading } from "@/components/ui/typography";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { exigirVerRuta } from "@/lib/auth-helpers";

export const dynamic = "force-dynamic";

const num = (v: unknown, d = 0) =>
  Number(v).toLocaleString("es-CL", { maximumFractionDigits: d });

const TIPO_LABEL: Record<string, string> = {
  entrada: "Entrada",
  salida: "Salida",
  ajuste: "Ajuste",
};

export default async function KardexPage({
  params,
  searchParams,
}: {
  params: Promise<{ empresaId: string; productoId: string }>;
  searchParams: Promise<{ almacen?: string }>;
}) {
  const { empresaId, productoId } = await params;
  await exigirVerRuta(empresaId, "/inventario/stock/[productoId]");
  const [{ almacen }, productos, todos, almacenes] = await Promise.all([
    searchParams,
    listarProductos(empresaId),
    listarKardex(empresaId, productoId),
    listarAlmacenes(empresaId),
  ]);
  const varios = almacenes.length > 1;
  const elegido = almacenes.find((a) => a.id === almacen);
  const movimientos = elegido ? todos.filter((m) => m.almacenId === elegido.id) : todos;
  const base = `/panel/${empresaId}/inventario/stock/${productoId}`;
  const producto = productos.find((p) => p.id === productoId);
  if (!producto) notFound();

  return (
    <>
      <TypographyHeading
        title={`Kardex — ${producto.codigo} ${producto.nombre}`}
        description="Movimientos de inventario del producto, más recientes primero. El saldo es el estado justo después del movimiento."
      />
      {varios && (
        <nav aria-label="Filtrar por almacén" className="mb-4 flex flex-wrap gap-2">
          {[{ id: "", label: "Todos" }, ...almacenes.map((a) => ({ id: a.id, label: a.codigo }))].map((a) => (
            <Link key={a.id} href={a.id ? `${base}?almacen=${a.id}` : base}>
              <Badge variant={(elegido?.id ?? "") === a.id ? "default" : "outline"}>{a.label}</Badge>
            </Link>
          ))}
        </nav>
      )}
      {movimientos.length === 0 ? (
        <p className="text-sm text-muted-foreground">No hay movimientos para mostrar.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl ring-1 ring-foreground/10">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-28">Fecha</TableHead>
                <TableHead>Tipo</TableHead>
                <TableHead>Glosa</TableHead>
                {varios && <TableHead>Almacén</TableHead>}
                <TableHead className="text-right">Cantidad</TableHead>
                <TableHead className="text-right">Costo unit.</TableHead>
                <TableHead className="text-right">Costo total</TableHead>
                <TableHead className="text-right">Saldo cant.</TableHead>
                {varios && <TableHead className="text-right">Saldo almacén</TableHead>}
                <TableHead className="text-right">Saldo prom.</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {movimientos.map((m) => (
                <TableRow key={m.id}>
                  <TableCell className="text-muted-foreground tabular-nums">{m.fecha}</TableCell>
                  <TableCell>
                    <Badge variant={m.tipo === "entrada" ? "secondary" : "outline"}>
                      {m.origenTabla === "traslados_stock" ? "Traslado" : m.origenTabla === "revalorizaciones_stock" ? "Revalorización" : m.origenTabla === "ajustes_stock" ? `${TIPO_LABEL[m.tipo] ?? m.tipo} por ajuste` : (TIPO_LABEL[m.tipo] ?? m.tipo)}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-muted-foreground">{m.glosa ?? "—"}</TableCell>
                  {varios && <TableCell className="font-mono">{m.almacenCodigo ?? "—"}</TableCell>}
                  <TableCell className="text-right tabular-nums">{num(m.cantidad, 4)}</TableCell>
                  <TableCell className="text-right tabular-nums">{num(m.costoUnitario, 4)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatearMonto(m.costoTotal)}</TableCell>
                  <TableCell className="text-right tabular-nums">{num(m.saldoCantidad, 4)}</TableCell>
                  {varios && (
                    <TableCell className="text-right tabular-nums">{m.saldoAlmacen == null ? "—" : num(m.saldoAlmacen, 4)}</TableCell>
                  )}
                  <TableCell className="text-right tabular-nums">
                    {num(m.saldoCostoPromedio, 4)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </>
  );
}
