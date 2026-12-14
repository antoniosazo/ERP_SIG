import Link from "next/link";
import { db, obtenerTerceroConDetalle, pagosDeDocumentoCompra, pagosDeDocumentoVenta, saldosDocumentos } from "@erp/db";
import { formatearRut } from "@erp/shared";
import { AnularSaldoInicial } from "@/components/panel/anular-saldo-inicial";
import { EnlaceDetalle } from "@/components/panel/enlace-detalle";
import { MapaRelacionesDialog } from "@/components/panel/mapa-relaciones-dialog";
import { VolverBoton } from "@/components/panel/volver-boton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TypographyHeading } from "@/components/ui/typography";

type Documento = {
  id: string;
  numeroInterno: string | null;
  folio: string | null;
  terceroId: string;
  fechaEmision: string;
  fechaVencimiento: string | null;
  fechaContabilizacion: string | null;
  tipoCambio: string;
  montoTotal: string;
  glosa: string | null;
  estado: string;
  asientoId: string | null;
  asientoReversaId: string | null;
};

const fecha = (iso: string | null) => (iso ? iso.split("-").reverse().join("-") : "—");
const monto = (v: string | number) => Number(v).toLocaleString("es-CL", { maximumFractionDigits: 4 });

/**
 * Detalle de un saldo cargado al empezar a usar el sistema. No tiene líneas ni IVA, así que no usa
 * el formulario de documento: muestra lo que falta cobrar o pagar y sus movimientos.
 */
export async function SaldoInicialDocumento({
  empresaId,
  origen,
  documento,
  clase,
  tipoDocumento,
  moneda,
  volver,
  puedeAnular,
  puedePagar,
  verMapa,
}: {
  empresaId: string;
  origen: "venta" | "compra";
  documento: Documento;
  clase: string;
  tipoDocumento: string;
  moneda: string;
  volver: string;
  puedeAnular: boolean;
  puedePagar: boolean;
  verMapa: boolean;
}) {
  const venta = origen === "venta";
  const [detalle, pagos, saldos] = await Promise.all([
    obtenerTerceroConDetalle(documento.terceroId, empresaId),
    (venta ? pagosDeDocumentoVenta : pagosDeDocumentoCompra)(empresaId, documento.id),
    saldosDocumentos(db, empresaId, origen, [documento.id]),
  ]);
  const saldo = documento.estado === "contabilizado" ? (saldos.get(documento.id)?.saldo ?? 0) : 0;
  const rutaPagos = `/panel/${empresaId}/tesoreria/${venta ? "pagos-recibidos" : "pagos-efectuados"}`;
  const datos: [string, string][] = [
    [venta ? "Cliente" : "Proveedor", detalle ? `${detalle.tercero.razonSocial} (${formatearRut(detalle.tercero.rut)})` : "—"],
    ["Documento", `${tipoDocumento}${documento.folio ? ` · folio ${documento.folio}` : ""}`],
    ["Emisión", fecha(documento.fechaEmision)],
    ["Vencimiento", fecha(documento.fechaVencimiento)],
    ["Fecha de apertura", fecha(documento.fechaContabilizacion)],
    ["Saldo cargado", `${moneda} ${monto(documento.montoTotal)}`],
    ...(Number(documento.tipoCambio) !== 1 ? ([["Tipo de cambio", monto(documento.tipoCambio)]] as [string, string][]) : []),
    ["Saldo pendiente", `${moneda} ${monto(saldo)}`],
    ["Glosa", documento.glosa ?? "—"],
  ];

  return (
    <>
      <VolverBoton fallbackHref={volver} />
      <TypographyHeading
        title={`${documento.numeroInterno ?? ""} ${clase}`.trim()}
        description="Saldo inicial: un documento anterior al sistema. No lleva IVA ni cuenta como venta o compra; si está mal, se anula y se vuelve a cargar."
      />
      <div className="flex flex-wrap items-center gap-3">
        <Badge variant="secondary">Saldo inicial</Badge>
        <Badge variant={documento.estado === "anulado" ? "destructive" : "default"}>{documento.estado}</Badge>
        {documento.asientoId && (
          <EnlaceDetalle href={`/panel/${empresaId}/contabilidad/asientos/${documento.asientoId}`}>Ver asiento contable</EnlaceDetalle>
        )}
        {documento.asientoReversaId && (
          <EnlaceDetalle href={`/panel/${empresaId}/contabilidad/asientos/${documento.asientoReversaId}`}>Ver asiento de reversa</EnlaceDetalle>
        )}
        {verMapa && <MapaRelacionesDialog empresaId={empresaId} tabla={venta ? "documentos_venta" : "documentos_compra"} id={documento.id} />}
        {puedePagar && saldo > 0.00001 && (
          <Button asChild>
            <Link href={`${rutaPagos}/nuevo?terceroId=${documento.terceroId}&documentoId=${documento.id}`}>{venta ? "Registrar cobro" : "Registrar pago"}</Link>
          </Button>
        )}
        {puedeAnular && documento.estado === "contabilizado" && (
          <AnularSaldoInicial empresaId={empresaId} docId={documento.id} origen={origen} fechaApertura={documento.fechaContabilizacion ?? documento.fechaEmision} />
        )}
      </div>

      <Card>
        <CardContent>
          <dl className="grid gap-3 sm:grid-cols-2">
            {datos.map(([titulo, valor]) => (
              <div key={titulo}>
                <dt className="text-xs text-muted-foreground">{titulo}</dt>
                <dd className="tabular-nums">{valor}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{venta ? "Cobros aplicados" : "Pagos aplicados"}</CardTitle>
        </CardHeader>
        <CardContent>
          {pagos.length === 0 ? (
            <p className="text-sm text-muted-foreground">Todavía no hay {venta ? "cobros" : "pagos"} aplicados.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Número</TableHead>
                  <TableHead>Fecha</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead className="text-right">Aplicado</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pagos.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell>
                      <Link className="font-mono hover:underline" href={`${rutaPagos}/${p.id}`}>
                        {p.numeroInterno}
                      </Link>
                    </TableCell>
                    <TableCell>{fecha(p.fechaPago)}</TableCell>
                    <TableCell>{p.estado}</TableCell>
                    <TableCell className="text-right tabular-nums">{monto(p.montoAplicado)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </>
  );
}
