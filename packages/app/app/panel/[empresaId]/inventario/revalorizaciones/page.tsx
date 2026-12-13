import { hoyEnChile } from "@erp/shared";
import { listarProductosParaRevalorizar, listarRevalorizaciones } from "@erp/db";
import { AnularRevalorizacion, NuevaRevalorizacionDialog } from "@/components/panel/revalorizaciones-stock";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TypographyHeading } from "@/components/ui/typography";
import { exigirVerRuta, obtenerAccesoEmpresa } from "@/lib/auth-helpers";

export const dynamic = "force-dynamic";

const num = (v: unknown, decimales = 2) => Number(v).toLocaleString("es-CL", { maximumFractionDigits: decimales });

export default async function RevalorizacionesPage({ params }: { params: Promise<{ empresaId: string }> }) {
  const { empresaId } = await params;
  await exigirVerRuta(empresaId, "/inventario/revalorizaciones");
  const [acceso, documentos, productos] = await Promise.all([
    obtenerAccesoEmpresa(empresaId),
    listarRevalorizaciones(empresaId),
    listarProductosParaRevalorizar(empresaId),
  ]);
  const puedeCrear = !!acceso?.permisos.has("inventario.revalorizaciones.crear");
  const puedeAnular = !!acceso?.permisos.has("inventario.revalorizaciones.anular");
  const hoy = hoyEnChile();

  return (
    <>
      <TypographyHeading
        title="Revalorización de inventario"
        description="Cambia el costo unitario del stock que hay y contabiliza la diferencia, sin mover cantidades."
      />
      {puedeCrear && (
        <div className="flex justify-end">
          <NuevaRevalorizacionDialog
            empresaId={empresaId}
            hoy={hoy}
            productos={productos.map((p) => ({
              id: p.id,
              label: `${p.codigo} — ${p.nombre}`,
              cantidad: p.cantidad,
              costoPromedio: p.costoPromedio,
              aumento: p.aumento,
              reduccion: p.reduccion,
            }))}
          />
        </div>
      )}

      {documentos.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">Todavía no hay revalorizaciones.</p>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-xl ring-1 ring-foreground/10">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Número</TableHead>
                <TableHead>Fecha</TableHead>
                <TableHead>Productos</TableHead>
                <TableHead className="text-right">Cambio de valor</TableHead>
                <TableHead>Estado</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {documentos.map((d) => (
                <TableRow key={d.id} id={d.id} className="target:bg-muted">
                  <TableCell className="font-mono">{d.codigo}</TableCell>
                  <TableCell className="tabular-nums">{d.fecha}</TableCell>
                  <TableCell>
                    {d.glosa && <div className="text-xs text-muted-foreground">{d.glosa}</div>}
                    {d.lineas.map((l) => (
                      <div key={l.numeroLinea} className="text-sm">
                        {l.productoCodigo} {l.productoNombre}: {num(l.cantidad, 6)} un. de ${num(l.costoAnterior, 4)} a ${num(l.costoNuevo, 4)}{" "}
                        <span className="text-muted-foreground">
                          ({num(l.monto, 4)} · {l.cuentaCodigo} {l.cuentaNombre})
                        </span>
                      </div>
                    ))}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">${num(d.montoTotal, 4)}</TableCell>
                  <TableCell>
                    <Badge variant={d.estado === "anulado" ? "secondary" : "default"}>{d.estado}</Badge>
                    {d.motivoAnulacion && <div className="text-xs text-muted-foreground">{d.motivoAnulacion}</div>}
                  </TableCell>
                  <TableCell className="text-right">
                    {puedeAnular && d.estado !== "anulado" && <AnularRevalorizacion empresaId={empresaId} id={d.id} codigo={d.codigo} hoy={hoy} />}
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
