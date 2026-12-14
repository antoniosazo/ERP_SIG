import { SaldoInicialDocumento } from "@/components/panel/saldo-inicial-documento";
import { EnlaceDetalle } from "@/components/panel/enlace-detalle";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  listarCategorias,
  listarCentrosCosto,
  listarImpuestosDeEmpresa,
  listarAlmacenes,
  listarMonedasDeEmpresa,
  listarPlanCuentasDeEmpresa,
  listarProductosParaCompra,
  listarDocumentosCompra,
  listarTerceros,
  listarTiposDocumento,
  obtenerDocumentoCompraConLineas,
  db,
  obtenerEmpresa,
  obtenerPreferenciaFormulario,
  productosPorIds,
  saldosDocumentos,
  pagosDeDocumentoCompra,
  notasDeFacturaCompra,
  anticiposDeFactura,
  anticiposDePedido,
  facturasDeAnticipo,
  listarCarpetasImportacion,
  obtenerDatosDin,
} from "@erp/db";
import { CODIGOS_SII_COMPRA_POR_TIPO, configFormularioDocSchema, hoyEnChile } from "@erp/shared";
import { obtenerAccesoEmpresa, exigirVerRuta } from "@/lib/auth-helpers";
import { facturaDeDocumento } from "@/lib/factura-documento";
import { opcionesFormularioCompra } from "@/lib/compras-catalogos";
import { cadenaDeDocumentos } from "@/lib/mapa-cadena";
import { CadenaDocumentos } from "@/components/panel/cadena-documentos";
import { CLAVE_FORM_DOC_COMPRA } from "@/lib/documento-compra-campos";
import { CarpetaDeDocumento } from "@/components/panel/carpetas-importacion";
import { DinDetalle } from "@/components/panel/din-detalle";
import { DocumentoCompraForm } from "@/components/panel/documento-compra-form";
import { DocumentoCompraToolbar } from "@/components/panel/documento-compra-toolbar";
import { VolverBoton } from "@/components/panel/volver-boton";
import { COMPRA_TIPO_META } from "@/lib/compras";
import { TypographyHeading } from "@/components/ui/typography";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export const dynamic = "force-dynamic";

export default async function DocumentoCompraDetallePage({
  params,
}: {
  params: Promise<{ empresaId: string; docId: string }>;
}) {
  const { empresaId, docId } = await params;
  await exigirVerRuta(empresaId, "/compras/documentos/[docId]");
  const acceso = await obtenerAccesoEmpresa(empresaId);
  if (!acceso) notFound();
  const detalle = await obtenerDocumentoCompraConLineas(docId, empresaId);
  if (!detalle) notFound();
  const { documento, lineas, asiento, reversa } = detalle;
  const puedeEditar = acceso.permisos.has("compras.documentos.crear");
  const puedeAnular = acceso.permisos.has("compras.documentos.anular");
  const puedeConsultar = acceso.permisos.has("compras.documentos.consultar");
  const puedePagar = acceso.permisos.has("tesoreria.pagos.crear");

  if (documento.esApertura) {
    const [tipos, divisas] = await Promise.all([listarTiposDocumento(), listarMonedasDeEmpresa(empresaId)]);
    return (
      <SaldoInicialDocumento
        empresaId={empresaId}
        origen="compra"
        documento={documento}
        clase={documento.docTipo === "nota_debito" ? "Nota de Débito" : "Factura de compra"}
        tipoDocumento={tipos.find((t) => t.id === documento.tipoDocumentoId)?.nombre ?? "Factura"}
        moneda={divisas.find((m) => m.id === documento.monedaId)?.codigo ?? ""}
        volver={`/panel/${empresaId}/compras/${COMPRA_TIPO_META[documento.docTipo].slug}`}
        verMapa={puedeConsultar}
        puedeAnular={puedeAnular}
        puedePagar={puedePagar}
      />
    );
  }

  const [
    terceros,
    tiposDoc,
    cuentas,
    categorias,
    centros,
    impuestos,
    monedas,
    configRaw,
    productos,
    facturasReferencia,
    pagosAplicados,
    notasRelacionadas,
    cadena,
  ] = await Promise.all([
      listarTerceros(empresaId),
      listarTiposDocumento(),
      listarPlanCuentasDeEmpresa(empresaId),
      listarCategorias(empresaId),
      listarCentrosCosto(empresaId),
      listarImpuestosDeEmpresa(empresaId),
      listarMonedasDeEmpresa(empresaId),
      obtenerPreferenciaFormulario(acceso.session.user.id, CLAVE_FORM_DOC_COMPRA),
      listarProductosParaCompra(empresaId),
      listarDocumentosCompra(empresaId, { docTipo: "factura", estado: "contabilizado" }),
      pagosDeDocumentoCompra(empresaId, docId),
      documento.docTipo === "factura" ? notasDeFacturaCompra(empresaId, docId) : Promise.resolve([]),
      puedeConsultar ? cadenaDeDocumentos(empresaId, "documentos_compra", docId) : Promise.resolve(null),
    ]);

  const [anticiposFactura, anticiposPedido, facturasDescuento] = await Promise.all([
    documento.docTipo === "factura" ? anticiposDeFactura(empresaId, docId) : Promise.resolve([]),
    documento.docTipo === "pedido" ? anticiposDePedido(empresaId, docId) : Promise.resolve([]),
    documento.docTipo === "anticipo" ? facturasDeAnticipo(empresaId, docId) : Promise.resolve([]),
  ]);
  const [carpetas, datosDin] = await Promise.all([
    listarCarpetasImportacion(empresaId),
    documento.docTipo === "din" ? obtenerDatosDin(empresaId, docId) : Promise.resolve(null),
  ]);
  const [empresa, productosDoc] = await Promise.all([
    obtenerEmpresa(empresaId),
    productosPorIds(
      empresaId,
      lineas.map((l) => l.productoId).filter((x): x is string => !!x),
    ),
  ]);
  const proveedor = terceros.find((t) => t.id === documento.terceroId);
  const tipoDoc = tiposDoc.find((t) => t.id === documento.tipoDocumentoId);
  const pagable = documento.docTipo === "factura" || documento.docTipo === "nota_debito" || documento.docTipo === "anticipo" || documento.docTipo === "din";
  const saldoDoc =
    documento.estado === "contabilizado" && pagable
      ? (await saldosDocumentos(db, empresaId, "compra", [docId])).get(docId)
      : undefined;
  const factura = facturaDeDocumento({
    origen: "compra",
    documento,
    lineas,
    empresa: { razonSocial: empresa?.razonSocial ?? "", rut: empresa?.rut ?? "" },
    tercero: proveedor && { razonSocial: proveedor.razonSocial, rut: proveedor.rut },
    tipoDocumento: tipoDoc?.nombre ?? documento.docTipo,
    productos: productosDoc,
    saldo: saldoDoc,
  });

  const cfgParsed = configFormularioDocSchema.safeParse(configRaw ?? {});
  const config = cfgParsed.success ? cfgParsed.data : configFormularioDocSchema.parse({});
  const almacenes = await listarAlmacenes(empresaId);
  const opciones = opcionesFormularioCompra(
    { terceros, tiposDoc, cuentas, categorias, centros, impuestos, monedas, almacenes, productos, facturasReferencia },
    documento.docTipo,
    { proveedorActualId: documento.terceroId, excluirDocumentoId: docId },
  );
  const hoy = hoyEnChile();

  const tienePendiente =
    documento.docTipo === "pedido" || documento.docTipo === "entrada_mercaderia";
  const lineasPendientes: Record<number, number> = {};
  if (tienePendiente) {
    lineas.forEach((l, i) => {
      lineasPendientes[i] = Number(l.cantidadPendiente);
    });
  }

  return (
    <>
      <VolverBoton fallbackHref={`/panel/${empresaId}/compras/${COMPRA_TIPO_META[documento.docTipo].slug}`} />
      {(documento.asientoId || documento.asientoReversaId || documento.documentoBaseId || documento.pedidoAnticipoId) && (
        <div className="my-3 flex flex-wrap gap-3">
          {documento.asientoId && <EnlaceDetalle href={`/panel/${empresaId}/contabilidad/asientos/${documento.asientoId}`}>Ver asiento contable completo</EnlaceDetalle>}
          {documento.asientoReversaId && <EnlaceDetalle href={`/panel/${empresaId}/contabilidad/asientos/${documento.asientoReversaId}`}>Ver asiento de reversa{reversa?.correlativo ? ` N° ${reversa.correlativo}` : ""}</EnlaceDetalle>}
          {documento.documentoBaseId && <EnlaceDetalle href={`/panel/${empresaId}/compras/documentos/${documento.documentoBaseId}`}>Ver documento de origen</EnlaceDetalle>}
          {documento.pedidoAnticipoId && <EnlaceDetalle href={`/panel/${empresaId}/compras/documentos/${documento.pedidoAnticipoId}`}>Ver orden de compra</EnlaceDetalle>}
        </div>
      )}
      {carpetas.length > 0 && (
        <>
          {documento.carpetaId && (
            <div className="my-3"><EnlaceDetalle href={`/panel/${empresaId}/compras/importaciones/${documento.carpetaId}`}>Ver carpeta de importación</EnlaceDetalle></div>
          )}
          {acceso.permisos.has("compras.documentos.editar") && (
            <CarpetaDeDocumento
              empresaId={empresaId}
              documentoId={docId}
              carpetaId={documento.carpetaId}
              carpetas={carpetas
                .filter((c) => c.estado === "abierta" || c.id === documento.carpetaId)
                .map((c) => ({ id: c.id, label: `${c.codigo} · ${c.descripcion}` }))}
            />
          )}
        </>
      )}
      {cadena && <div className="my-3"><CadenaDocumentos etapas={cadena} /></div>}
      <TypographyHeading
        title={`${documento.numeroInterno ?? ""} ${documento.docTipo === "pedido" ? "orden de compra" : documento.docTipo === "anticipo" ? "anticipo a proveedor" : documento.docTipo === "din" ? "declaración de ingreso" : documento.docTipo}`.trim()}
        description={
          documento.docTipo === "factura"
            ? "Factura contabilizada automáticamente. Una vez contabilizada solo se editan la fecha de vencimiento y la de contabilización."
            : documento.docTipo === "din"
              ? "Declaración de ingreso: derechos e IVA de importación. No se edita: si está mal, se anula."
            : documento.docTipo === "anticipo"
              ? "Factura de anticipo pedida desde una orden de compra. No lleva IVA y no se edita: si está mal, se anula."
            : documento.docTipo === "pedido"
              ? "Orden de compra: formaliza el pedido al proveedor y no es un documento tributario. El tipo SII y el folio se registran en la factura."
              : "Documento de compra. Solo se edita en borrador; al contabilizar se genera el asiento."
        }
      />
      <DocumentoCompraToolbar
        tiposFactura={tiposDoc
          .filter((t) => CODIGOS_SII_COMPRA_POR_TIPO.factura?.includes(t.codigoSii) && (t.tipoOperacion === "Compra" || t.tipoOperacion === "Ambos"))
          .map((t) => ({ id: t.id, label: `${t.codigoSii} — ${t.nombre}` }))}
        empresaId={empresaId}
        factura={factura}
        docId={docId}
        docTipo={documento.docTipo}
        estado={documento.estado}
        config={config}
        puedeVerContabilidad={puedeConsultar}
        anticipo={
          puedeEditar && documento.docTipo === "pedido" && documento.estado === "abierto"
            ? {
                total: Number(documento.montoTotal),
                pedido: anticiposPedido.filter((a) => a.estado === "contabilizado").reduce((s, a) => s + a.total, 0),
                moneda: monedas.find((m) => m.id === documento.monedaId)?.codigo ?? "",
                extranjera: documento.monedaId !== empresa?.monedaFuncionalId,
                decimales: Math.min(monedas.find((m) => m.id === documento.monedaId)?.decimales ?? 0, 4),
                hoy,
              }
            : undefined
        }
        lineasPendientes={lineas
          .filter((l) => Number(l.cantidadPendiente) > 0)
          .map((l) => ({
            id: l.id,
            numeroLinea: l.numeroLinea,
            glosa: l.glosa,
            cantidadPendiente: Number(l.cantidadPendiente),
            precioUnitario: Number(l.precioUnitario),
            esInventario: productos.find((p) => p.id === l.productoId)?.esInventario ?? false,
          }))}
      />
      {documento.docTipo === "din" ? (
        <DinDetalle
          empresaId={empresaId}
          docId={docId}
          puedeAnular={puedeAnular}
          hoy={hoy}
          datos={{
            numeroInterno: documento.numeroInterno,
            folio: documento.folio,
            fecha: documento.fechaEmision,
            proveedor: proveedor?.razonSocial ?? "—",
            estado: documento.estado,
            cifUsd: datosDin?.cifUsd == null ? null : Number(datosDin.cifUsd),
            cif: Number(datosDin?.cif ?? 0),
            derecho: Number(datosDin?.derecho ?? 0),
            otros: Number(datosDin?.otros ?? 0),
            iva: Number(documento.montoImpuesto),
            total: Number(documento.montoTotal),
          }}
        />
      ) : <DocumentoCompraForm
        empresaId={empresaId}
        docId={docId}
        docTipo={documento.docTipo}
        estado={documento.estado}
        numeroInterno={documento.numeroInterno}
        asientoCorrelativo={asiento?.correlativo ?? null}
        puedeEditar={puedeEditar}
        puedeAnular={puedeAnular}
        hoy={hoy}
        config={config}
        lineasPendientes={tienePendiente ? lineasPendientes : undefined}
        lineasFijas={
          !!documento.documentoBaseId &&
          documento.docTipo !== "nota_credito" &&
          documento.docTipo !== "nota_debito"
        }
        {...opciones}
        monedaFuncionalId={empresa?.monedaFuncionalId ?? ""}
        valoresIniciales={{
          modalidad: documento.modalidad,
          docTipo: documento.docTipo,
          terceroId: documento.terceroId,
          tipoDocumentoId: documento.tipoDocumentoId ?? undefined,
          folio: documento.folio ?? "",
          fechaEmision: documento.fechaEmision,
          fechaVencimiento: documento.fechaVencimiento ?? documento.fechaEmision,
          fechaContabilizacion: documento.fechaContabilizacion ?? documento.fechaEmision,
          numAtCard: documento.numAtCard ?? "",
          monedaId: documento.monedaId,
          tipoCambio: Number(documento.tipoCambio),
          descuentoGlobalPct: Number(documento.descuentoGlobalPct),
          condicionPagoDias: documento.condicionPagoDias ?? null,
          glosa: documento.glosa ?? "",
          documentoBaseId: documento.documentoBaseId ?? undefined,
          anticipos:
            documento.docTipo === "factura"
              ? anticiposFactura.map((a) => ({ anticipoId: a.anticipoId, monto: a.monto }))
              : undefined,
          lineas:
            lineas.length > 0
              ? lineas.map((l) => ({
                  glosa: l.glosa ?? "",
                  productoId: l.productoId ?? undefined,
                  almacenId: l.almacenId ?? undefined,
                  cuentaImputacionId: l.cuentaImputacionId,
                  categoriaContableId: l.categoriaContableId ?? undefined,
                  centroCostoId: l.centroCostoId ?? undefined,
                  impuestoId: l.impuestoId ?? undefined,
                  cantidad: Number(l.cantidad),
                  precioUnitario: Number(l.precioUnitario),
                  descuentoLineaPct: Number(l.descuentoLineaPct),
                  esExento: l.esExento,
                  ivaRecuperable: l.ivaRecuperable ?? undefined,
                }))
              : [
                  {
                    glosa: "",
                    productoId: undefined,
                    cuentaImputacionId: "",
                    categoriaContableId: undefined,
                    centroCostoId: undefined,
                    impuestoId: undefined,
                    cantidad: 1,
                    precioUnitario: 0,
                    descuentoLineaPct: 0,
                    esExento: false,
                    ivaRecuperable: undefined,
                  },
                ],
        }}
      />}

      {anticiposFactura.length > 0 && documento.estado === "contabilizado" && (
        <TablaAnticipos
          empresaId={empresaId}
          titulo="Anticipos descontados"
          columna="Descontado"
          filas={anticiposFactura.map((a) => ({ id: a.anticipoId, numero: a.numeroInterno, monto: a.monto }))}
        />
      )}
      {facturasDescuento.length > 0 && (
        <TablaAnticipos
          empresaId={empresaId}
          titulo="Descontado en facturas"
          columna="Descontado"
          filas={facturasDescuento.map((a) => ({ id: a.facturaId, numero: a.numeroInterno, monto: a.monto }))}
        />
      )}
      {anticiposPedido.length > 0 && (
        <Card><CardHeader><CardTitle>Anticipos de esta orden</CardTitle></CardHeader><CardContent>
          <div className="overflow-x-auto rounded-xl ring-1 ring-foreground/10"><Table><TableHeader><TableRow><TableHead>Anticipo</TableHead><TableHead>Fecha</TableHead><TableHead>Estado</TableHead><TableHead className="text-right">Total</TableHead><TableHead className="text-right">Pagado</TableHead><TableHead className="text-right">Descontado</TableHead></TableRow></TableHeader><TableBody>
            {anticiposPedido.map((a) => <TableRow key={a.id}><TableCell><Link className="font-mono hover:underline" href={`/panel/${empresaId}/compras/documentos/${a.id}`}>{a.numeroInterno}</Link></TableCell><TableCell>{a.fechaEmision}</TableCell><TableCell><Badge variant={a.estado === "anulado" ? "destructive" : "secondary"}>{a.estado}</Badge></TableCell><TableCell className="text-right tabular-nums">{a.total.toLocaleString("es-CL")}</TableCell><TableCell className="text-right tabular-nums">{a.pagado.toLocaleString("es-CL")}</TableCell><TableCell className="text-right tabular-nums">{a.aplicado.toLocaleString("es-CL")}</TableCell></TableRow>)}
          </TableBody></Table></div>
        </CardContent></Card>
      )}

      {pagable && (
        <Card>
          <CardHeader className="flex-row items-center justify-between gap-3">
            <div><CardTitle>Pagos aplicados</CardTitle><p className="text-sm text-muted-foreground">Saldo pendiente: {(saldoDoc?.saldo ?? Number(documento.montoTotal)).toLocaleString("es-CL")}</p></div>
            {puedePagar && documento.estado === "contabilizado" && (saldoDoc?.saldo ?? 0) > 0.00001 && (
              <Button asChild><Link href={`/panel/${empresaId}/tesoreria/pagos-efectuados/nuevo?terceroId=${documento.terceroId}&documentoId=${docId}`}>Registrar pago</Link></Button>
            )}
          </CardHeader>
          <CardContent>
            {pagosAplicados.length === 0 ? <p className="text-sm text-muted-foreground">Todavía no hay pagos aplicados a este documento.</p> : (
              <div className="rounded-xl ring-1 ring-foreground/10"><Table><TableHeader><TableRow><TableHead>Pago</TableHead><TableHead>Fecha</TableHead><TableHead>Estado</TableHead><TableHead className="text-right">Aplicado</TableHead></TableRow></TableHeader><TableBody>
                {pagosAplicados.map((pago) => <TableRow key={pago.id}><TableCell><Link className="font-mono hover:underline" href={`/panel/${empresaId}/tesoreria/pagos-efectuados/${pago.id}`}>{pago.numeroInterno}</Link></TableCell><TableCell>{pago.fechaPago}</TableCell><TableCell><Badge variant={pago.estado === "anulado" ? "destructive" : "secondary"}>{pago.estado}</Badge></TableCell><TableCell className="text-right tabular-nums">{Number(pago.montoAplicado).toLocaleString("es-CL")}</TableCell></TableRow>)}
              </TableBody></Table></div>
            )}
          </CardContent>
        </Card>
      )}

      {documento.docTipo === "factura" && (
        <Card><CardHeader><CardTitle>Notas relacionadas</CardTitle></CardHeader><CardContent>
          {notasRelacionadas.length === 0 ? <p className="text-sm text-muted-foreground">Esta factura no tiene notas de crédito o débito vinculadas.</p> : (
            <div className="rounded-xl ring-1 ring-foreground/10"><Table><TableHeader><TableRow><TableHead>Documento</TableHead><TableHead>Folio</TableHead><TableHead>Fecha</TableHead><TableHead>Estado</TableHead><TableHead className="text-right">Total</TableHead></TableRow></TableHeader><TableBody>
              {notasRelacionadas.map((nota) => <TableRow key={nota.id}><TableCell><Link className="font-mono hover:underline" href={`/panel/${empresaId}/compras/documentos/${nota.id}`}>{nota.numeroInterno ?? nota.docTipo}</Link></TableCell><TableCell>{nota.folio ?? "—"}</TableCell><TableCell>{nota.fechaEmision}</TableCell><TableCell><Badge variant={nota.estado === "anulado" ? "destructive" : "secondary"}>{nota.estado}</Badge></TableCell><TableCell className="text-right tabular-nums">{Number(nota.montoTotal).toLocaleString("es-CL")}</TableCell></TableRow>)}
            </TableBody></Table></div>
          )}
        </CardContent></Card>
      )}
    </>
  );
}

function TablaAnticipos({ empresaId, titulo, columna, filas }: {
  empresaId: string;
  titulo: string;
  columna: string;
  filas: { id: string; numero: string | null; monto: number }[];
}) {
  return (
    <Card><CardHeader><CardTitle>{titulo}</CardTitle></CardHeader><CardContent>
      <div className="overflow-x-auto rounded-xl ring-1 ring-foreground/10"><Table><TableHeader><TableRow><TableHead>Documento</TableHead><TableHead className="text-right">{columna}</TableHead></TableRow></TableHeader><TableBody>
        {filas.map((f) => <TableRow key={f.id}><TableCell><Link className="font-mono hover:underline" href={`/panel/${empresaId}/compras/documentos/${f.id}`}>{f.numero}</Link></TableCell><TableCell className="text-right tabular-nums">{f.monto.toLocaleString("es-CL")}</TableCell></TableRow>)}
      </TableBody></Table></div>
    </CardContent></Card>
  );
}
