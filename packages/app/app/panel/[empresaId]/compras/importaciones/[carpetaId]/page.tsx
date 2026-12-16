import { formatearMonto } from "@/lib/formato";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  costosPorDistribuir,
  db,
  documentosSinCarpeta,
  listarMonedasDeEmpresa,
  listarPreciosEntrega,
  listarTerceros,
  obtenerCarpetaImportacion,
} from "@erp/db";
import { uuid, hoyEnChile } from "@erp/shared";
import { exigirVerRuta, obtenerAccesoEmpresa } from "@/lib/auth-helpers";
import { COMPRA_TIPO_META } from "@/lib/compras";
import { AgregarDocumentoCarpeta, EstadoCarpetaBoton, QuitarDeCarpeta } from "@/components/panel/carpetas-importacion";
import { DinDialog } from "@/components/panel/din-dialog";
import { AnularPrecioEntrega, RepartirCostosDialog } from "@/components/panel/precio-entrega";
import { NOMBRE_CRITERIO } from "@/lib/criterio-reparto";
import { VolverBoton } from "@/components/panel/volver-boton";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TypographyHeading } from "@/components/ui/typography";

export const dynamic = "force-dynamic";

const fmt = (n: number) => formatearMonto(n);
const cantidad = (n: number) => n.toLocaleString("es-CL", { maximumFractionDigits: 6 });

export default async function CarpetaImportacionPage({ params }: { params: Promise<{ empresaId: string; carpetaId: string }> }) {
  const { empresaId, carpetaId } = await params;
  await exigirVerRuta(empresaId, "/compras/importaciones/[carpetaId]");
  const acceso = await obtenerAccesoEmpresa(empresaId);
  if (!acceso || !uuid.safeParse(carpetaId).success) notFound();
  const datos = await obtenerCarpetaImportacion(empresaId, carpetaId);
  if (!datos) notFound();
  const { carpeta, documentos, resumen, cuentaCostos } = datos;
  const abierta = carpeta.estado === "abierta";
  const puedeCrear = acceso.permisos.has("compras.documentos.crear");
  const puedeEditar = acceso.permisos.has("compras.documentos.editar");
  const puedeAnular = acceso.permisos.has("compras.documentos.anular");
  const hoy = hoyEnChile();
  const [monedas, terceros, sueltos, pendientes, repartos] = await Promise.all([
    listarMonedasDeEmpresa(empresaId),
    listarTerceros(empresaId),
    abierta && puedeEditar ? documentosSinCarpeta(empresaId) : Promise.resolve([]),
    abierta && puedeCrear ? costosPorDistribuir(db, empresaId, carpetaId) : Promise.resolve([]),
    listarPreciosEntrega(empresaId, carpetaId),
  ]);
  const hayRecepciones = documentos.some((d) => d.docTipo === "entrada_mercaderia" && (d.estado === "contabilizado" || d.estado === "cerrado"));

  // Costo puesto en bodega de cada recepción: lo recibido más lo que le asignaron los repartos vigentes.
  const porProducto = new Map<string, { producto: string; entrada: string; cantidad: number; valor: number; asignado: number }>();
  for (const l of repartos.filter((r) => r.estado === "contabilizado").flatMap((r) => r.lineas)) {
    const clave = `${l.entrada}|${l.codigo}`;
    const fila = porProducto.get(clave) ?? { producto: `${l.codigo} ${l.nombre}`, entrada: l.entrada ?? "", cantidad: Number(l.cantidad), valor: Number(l.valor), asignado: 0 };
    fila.asignado += Number(l.asignado);
    porProducto.set(clave, fila);
  }
  const codigo = new Map(monedas.map((m) => [m.id, m.codigo]));
  const nombre = (t: keyof typeof COMPRA_TIPO_META) => {
    const s = COMPRA_TIPO_META[t].singular;
    return s.charAt(0).toUpperCase() + s.slice(1);
  };
  const tarjeta = (titulo: string, valor: number, nota: string) => (
    <Card>
      <CardContent className="space-y-1">
        <p className="text-sm text-muted-foreground">{titulo}</p>
        <p className="text-2xl font-semibold tabular-nums">{fmt(valor)}</p>
        <p className="text-xs text-muted-foreground">{nota}</p>
      </CardContent>
    </Card>
  );

  return (
    <>
      <VolverBoton fallbackHref={`/panel/${empresaId}/compras/importaciones`} />
      <TypographyHeading
        title={`${carpeta.codigo} · ${carpeta.descripcion}`}
        description={[carpeta.referencia && `Embarque ${carpeta.referencia}`, `Abierta el ${carpeta.fechaApertura}`, abierta ? null : "Cerrada"].filter(Boolean).join(" · ")}
      />
      <div className="flex flex-wrap justify-end gap-2">
        {puedeEditar && <EstadoCarpetaBoton empresaId={empresaId} carpetaId={carpeta.id} estado={carpeta.estado} />}
        {abierta && puedeCrear && (
          <DinDialog
            empresaId={empresaId}
            carpetaId={carpeta.id}
            hoy={hoy}
            proveedores={terceros
              .filter((t) => t.tipoTercero === "Proveedor" && t.activo && !t.bloqueado)
              .map((t) => ({ id: t.id, label: `${t.razonSocial} (${t.rut})` }))}
          />
        )}
        {pendientes.length > 0 && hayRecepciones && (
          <RepartirCostosDialog
            empresaId={empresaId}
            carpetaId={carpeta.id}
            hoy={hoy}
            costos={pendientes.map((p) => ({ id: p.id, pendiente: p.pendiente, label: `${p.numeroInterno ?? "Sin número"} · ${nombre(p.docTipo)}` }))}
          />
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {tarjeta("Mercadería recibida", resumen.mercaderia, "Entradas de mercadería, en pesos")}
        {tarjeta("Costos de importación", resumen.costos, `Repartido ${fmt(resumen.distribuido)} · falta ${fmt(resumen.porDistribuir)}`)}
        {tarjeta("Costo puesto en bodega", resumen.total, "Mercadería más costos de importación")}
        {tarjeta("IVA de importación", resumen.ivaImportacion, "Crédito fiscal, no es costo")}
      </div>

      <p className="text-sm text-muted-foreground">
        {cuentaCostos
          ? `En las facturas de flete, seguro, agente de aduana o transporte, usa en la línea la cuenta ${cuentaCostos} y agrégalas a esta carpeta: así suman al costo.`
          : "Falta la regla «Costos de importación por distribuir» en Determinación de cuentas. Sin ella no se suman costos ni se puede registrar un derecho."}
      </p>

      <Card>
        <CardHeader>
          <CardTitle>Documentos</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {abierta && puedeEditar && (
            <AgregarDocumentoCarpeta
              empresaId={empresaId}
              carpetaId={carpeta.id}
              documentos={sueltos.map((d) => ({
                id: d.id,
                label: `${d.numeroInterno ?? "Sin número"} · ${nombre(d.docTipo)} · ${d.proveedor} · ${codigo.get(d.monedaId) ?? ""} ${fmt(Number(d.montoTotal))}`,
              }))}
            />
          )}
          {documentos.length === 0 ? (
            <p className="text-sm text-muted-foreground">La carpeta todavía no tiene documentos. Empieza agregando la orden de compra.</p>
          ) : (
            <div className="overflow-x-auto rounded-xl ring-1 ring-foreground/10">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Documento</TableHead>
                    <TableHead>Tipo</TableHead>
                    <TableHead>Proveedor</TableHead>
                    <TableHead>Fecha</TableHead>
                    <TableHead>Estado</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                    <TableHead className="text-right">Costo de importación</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {documentos.map((d) => (
                    <TableRow key={d.id}>
                      <TableCell>
                        <Link className="font-mono hover:underline" href={`/panel/${empresaId}/compras/documentos/${d.id}`}>
                          {d.numeroInterno ?? "Sin número"}
                        </Link>
                      </TableCell>
                      <TableCell>{nombre(d.docTipo)}</TableCell>
                      <TableCell>{d.proveedor}</TableCell>
                      <TableCell>{d.fechaEmision}</TableCell>
                      <TableCell>
                        <Badge variant={d.estado === "anulado" ? "destructive" : "secondary"}>{d.estado}</Badge>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {codigo.get(d.monedaId)} {fmt(Number(d.montoTotal))}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{d.costo ? fmt(d.costo) : "—"}</TableCell>
                      <TableCell className="text-right">{abierta && puedeEditar && <QuitarDeCarpeta empresaId={empresaId} documentoId={d.id} />}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {porProducto.size > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Costo puesto en bodega por producto</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto rounded-xl ring-1 ring-foreground/10">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Producto</TableHead>
                    <TableHead>Entrada</TableHead>
                    <TableHead className="text-right">Cantidad</TableHead>
                    <TableHead className="text-right">Mercadería</TableHead>
                    <TableHead className="text-right">Costos asignados</TableHead>
                    <TableHead className="text-right">Costo unitario</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {[...porProducto].map(([clave, f]) => (
                    <TableRow key={clave}>
                      <TableCell>{f.producto}</TableCell>
                      <TableCell className="font-mono">{f.entrada}</TableCell>
                      <TableCell className="text-right tabular-nums">{cantidad(f.cantidad)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(f.valor)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(f.asignado)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt((f.valor + f.asignado) / f.cantidad)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      {repartos.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Precios de entrega</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto rounded-xl ring-1 ring-foreground/10">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Reparto</TableHead>
                    <TableHead>Fecha</TableHead>
                    <TableHead>Según</TableHead>
                    <TableHead>Estado</TableHead>
                    <TableHead className="text-right">Monto</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {repartos.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell>
                        {r.asientoId ? (
                          <Link className="font-mono hover:underline" href={`/panel/${empresaId}/contabilidad/asientos/${r.asientoId}`}>{r.codigo}</Link>
                        ) : (
                          <span className="font-mono">{r.codigo}</span>
                        )}
                      </TableCell>
                      <TableCell>{r.fecha}</TableCell>
                      <TableCell>{NOMBRE_CRITERIO[r.criterio]}</TableCell>
                      <TableCell>
                        <Badge variant={r.estado === "anulado" ? "destructive" : "secondary"}>{r.estado}</Badge>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(Number(r.montoTotal))}</TableCell>
                      <TableCell className="text-right">
                        {abierta && puedeAnular && r.estado === "contabilizado" && (
                          <AnularPrecioEntrega empresaId={empresaId} carpetaId={carpeta.id} id={r.id} codigo={r.codigo} hoy={hoy} />
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}
    </>
  );
}
