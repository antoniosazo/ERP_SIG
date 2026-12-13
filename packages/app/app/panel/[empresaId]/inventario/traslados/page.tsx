import { hoyEnChile } from "@erp/shared";
import Link from "next/link";
import { listarAlmacenes, listarStockDeEmpresa, listarStockPorAlmacen, listarTraslados } from "@erp/db";
import { AnularTraslado, NuevoTrasladoDialog } from "@/components/panel/traslados";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TypographyHeading } from "@/components/ui/typography";
import { exigirVerRuta, obtenerAccesoEmpresa } from "@/lib/auth-helpers";

export const dynamic = "force-dynamic";

const num = (v: unknown) => Number(v).toLocaleString("es-CL", { maximumFractionDigits: 6 });

export default async function TrasladosPage({ params }: { params: Promise<{ empresaId: string }> }) {
  const { empresaId } = await params;
  await exigirVerRuta(empresaId, "/inventario/traslados");
  const [acceso, traslados, almacenes, porAlmacen, productos] = await Promise.all([
    obtenerAccesoEmpresa(empresaId),
    listarTraslados(empresaId),
    listarAlmacenes(empresaId),
    listarStockPorAlmacen(empresaId),
    listarStockDeEmpresa(empresaId),
  ]);
  const puedeCrear = !!acceso?.permisos.has("inventario.traslados.crear");
  const puedeAnular = !!acceso?.permisos.has("inventario.traslados.anular");
  const hoy = hoyEnChile();
  const activos = almacenes.filter((a) => a.estado === "Activo");
  const nombreAlmacen = new Map(almacenes.map((a) => [a.id, a.codigo]));
  const producto = new Map(productos.map((p) => [p.productoId, `${p.codigo} — ${p.nombre}`]));

  return (
    <>
      <TypographyHeading title="Traslados" description="Movimientos de mercadería entre tus almacenes." />
      {activos.length < 2 ? (
        <p className="text-sm text-muted-foreground">
          Para trasladar mercadería necesitas dos almacenes activos.{" "}
          <Link href={`/panel/${empresaId}/inventario/almacenes`} className="underline">
            Ir a Almacenes
          </Link>
        </p>
      ) : (
        puedeCrear && (
          <div className="flex justify-end">
            <NuevoTrasladoDialog
              empresaId={empresaId}
              hoy={hoy}
              almacenes={activos.map((a) => ({ id: a.id, label: `${a.codigo} — ${a.nombre}` }))}
              existencias={porAlmacen
                .filter((x) => Number(x.cantidad) > 0)
                .map((x) => ({ almacenId: x.almacenId, productoId: x.productoId, label: producto.get(x.productoId) ?? "", cantidad: Number(x.cantidad) }))}
            />
          </div>
        )
      )}

      {traslados.length === 0 ? (
        <p className="text-sm text-muted-foreground">Todavía no hay traslados.</p>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-xl ring-1 ring-foreground/10">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Número</TableHead>
                <TableHead>Fecha</TableHead>
                <TableHead>Origen → Destino</TableHead>
                <TableHead>Productos</TableHead>
                <TableHead>Guía</TableHead>
                <TableHead>Estado</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {traslados.map((t) => (
                <TableRow key={t.id}>
                  <TableCell className="font-mono">{t.codigo}</TableCell>
                  <TableCell className="tabular-nums">{t.fecha}</TableCell>
                  <TableCell>
                    {nombreAlmacen.get(t.almacenOrigenId)} → {nombreAlmacen.get(t.almacenDestinoId)}
                  </TableCell>
                  <TableCell>
                    {t.lineas.map((l) => (
                      <div key={l.productoId}>
                        {l.codigo} {l.nombre} × {num(l.cantidad)}
                      </div>
                    ))}
                    {t.glosa && <div className="text-muted-foreground">{t.glosa}</div>}
                  </TableCell>
                  <TableCell>{t.folioGuia ?? "—"}</TableCell>
                  <TableCell>
                    <Badge variant={t.estado === "anulado" ? "secondary" : "default"}>{t.estado}</Badge>
                    {t.motivoAnulacion && <div className="text-xs text-muted-foreground">{t.motivoAnulacion}</div>}
                  </TableCell>
                  <TableCell className="text-right">
                    {puedeAnular && t.estado !== "anulado" && (
                      <AnularTraslado empresaId={empresaId} id={t.id} codigo={t.codigo} hoy={hoy} />
                    )}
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
