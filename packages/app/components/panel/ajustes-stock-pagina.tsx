import { formatearMonto } from "@/lib/formato";
import { hoyEnChile, type AjusteStockClase } from "@erp/shared";
import Link from "next/link";
import {
  listarAjustesStock,
  listarAlmacenes,
  listarCentrosCosto,
  listarConceptosAjuste,
  listarPlanCuentasDeEmpresa,
  listarProductosParaAjuste,
  listarStockPorAlmacen,
} from "@erp/db";
import { AnularAjuste, NuevoAjusteDialog } from "@/components/panel/ajustes-stock";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TypographyHeading } from "@/components/ui/typography";
import { obtenerAccesoEmpresa } from "@/lib/auth-helpers";

const num = (v: unknown, decimales = 2) => Number(v).toLocaleString("es-CL", { maximumFractionDigits: decimales });

/** Pantalla de Entrada o de Salida de mercancías: la lista de documentos y el formulario. La página ya revisó el permiso de ver. */
export async function AjustesStockPagina({ empresaId, clase }: { empresaId: string; clase: AjusteStockClase }) {
  const [acceso, documentos, conceptos, productos, almacenes, cuentas, centros, porAlmacen] = await Promise.all([
    obtenerAccesoEmpresa(empresaId),
    listarAjustesStock(empresaId, clase),
    listarConceptosAjuste(empresaId, clase),
    listarProductosParaAjuste(empresaId),
    listarAlmacenes(empresaId),
    listarPlanCuentasDeEmpresa(empresaId),
    listarCentrosCosto(empresaId),
    clase === "salida" ? listarStockPorAlmacen(empresaId) : Promise.resolve([]),
  ]);
  const permiso = clase === "entrada" ? "inventario.entradas" : "inventario.salidas";
  const puedeCrear = !!acceso?.permisos.has(`${permiso}.crear`);
  const puedeAnular = !!acceso?.permisos.has(`${permiso}.anular`);
  const hoy = hoyEnChile();
  const activos = almacenes.filter((a) => a.estado === "Activo");
  const principal = almacenes.find((a) => a.esPrincipal);
  const entrada = clase === "entrada";

  return (
    <>
      <TypographyHeading
        title={entrada ? "Entrada de mercancías" : "Salida de mercancías"}
        description={
          entrada
            ? "Ingresa stock sin una compra: inventario inicial, sobrantes de una toma física y otros ajustes."
            : "Saca stock sin una venta: mermas, consumo interno, muestras, faltantes de una toma física y otros ajustes."
        }
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          La cuenta que propone cada concepto se configura en{" "}
          <Link href={`/panel/${empresaId}/inventario/conceptos-ajuste`} className="underline">
            Conceptos de ajuste
          </Link>
          .
        </p>
        {puedeCrear && principal && (
          <NuevoAjusteDialog
            empresaId={empresaId}
            clase={clase}
            hoy={hoy}
            conceptos={conceptos.filter((c) => c.activo).map((c) => ({ id: c.id, nombre: c.nombre, cuentaId: c.cuentaId }))}
            productos={productos.map((p) => ({ id: p.id, label: `${p.codigo} — ${p.nombre}`, costoPromedio: p.costoPromedio }))}
            existencias={porAlmacen.map((x) => ({ almacenId: x.almacenId, productoId: x.productoId, cantidad: Number(x.cantidad) }))}
            almacenes={activos.map((a) => ({ id: a.id, label: a.codigo }))}
            principalId={principal.id}
            cuentas={cuentas.filter((c) => c.activa && c.nivelImputable).map((c) => ({ id: c.id, label: `${c.codigoCuenta} ${c.nombreCuenta}` }))}
            centros={centros.filter((c) => c.estado === "Activo").map((c) => ({ id: c.id, label: `${c.codigo} — ${c.nombre}` }))}
          />
        )}
      </div>

      {documentos.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">Todavía no hay {entrada ? "entradas" : "salidas"} de mercancías.</p>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-xl ring-1 ring-foreground/10">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Número</TableHead>
                <TableHead>Fecha</TableHead>
                <TableHead>Concepto</TableHead>
                <TableHead>Productos</TableHead>
                <TableHead className="text-right">Total</TableHead>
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
                    {d.concepto}
                    {d.glosa && <div className="text-xs text-muted-foreground">{d.glosa}</div>}
                  </TableCell>
                  <TableCell>
                    {d.lineas.map((l) => (
                      <div key={l.numeroLinea} className="text-sm">
                        {l.productoCodigo} {l.productoNombre} × {num(l.cantidad, 6)} a ${num(l.costoUnitario, 4)}{" "}
                        <span className="text-muted-foreground">
                          ({l.almacen} · {l.cuentaCodigo} {l.cuentaNombre})
                        </span>
                      </div>
                    ))}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">${formatearMonto(d.montoTotal)}</TableCell>
                  <TableCell>
                    <Badge variant={d.estado === "anulado" ? "secondary" : "default"}>{d.estado}</Badge>
                    {d.motivoAnulacion && <div className="text-xs text-muted-foreground">{d.motivoAnulacion}</div>}
                  </TableCell>
                  <TableCell className="text-right">
                    {puedeAnular && d.estado !== "anulado" && <AnularAjuste empresaId={empresaId} clase={clase} id={d.id} codigo={d.codigo} hoy={d.esApertura ? d.fecha : hoy} />}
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
