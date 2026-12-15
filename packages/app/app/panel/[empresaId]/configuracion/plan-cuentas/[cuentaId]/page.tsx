import { formatearMonto } from "@/lib/formato";
import { fechasConsultaCuenta, hoyEnChile } from "@erp/shared";
import { obtenerAccesoEmpresa, exigirVerRuta } from "@/lib/auth-helpers";
import { FiltroFechasCuentas } from "@/components/panel/filtro-fechas-cuentas";
import Link from "next/link";
import { notFound } from "next/navigation";
import { movimientosCuenta, db, decimalesDeEmpresa } from "@erp/db";
import { FilaEnlace } from "@/components/panel/fila-enlace";
import { FlechaDetalle } from "@/components/panel/flecha-detalle";
import { ETIQUETA_ORIGEN, rutaOrigen } from "@/lib/origen-asiento";
import { TerceroEnlace } from "@/components/panel/tercero-enlace";
import { VolverBoton } from "@/components/panel/volver-boton";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TypographyHeading } from "@/components/ui/typography";
import { SelectorLibro } from "@/components/panel/selector-libro";
import { libroDeLaConsulta } from "@/lib/libro-informe";
import { AvisoRecierre } from "@/components/panel/aviso-recierre";

export const dynamic = "force-dynamic";


export default async function LibroMayorPage({
  params,
  searchParams,
}: {
  params: Promise<{ empresaId: string; cuentaId: string }>;
  searchParams: Promise<{ desde?: string | string[]; hasta?: string | string[]; libro?: string | string[] }>;
}) {
  const { empresaId, cuentaId } = await params;
  await exigirVerRuta(empresaId, "/configuracion/plan-cuentas/[cuentaId]");
  if (!await obtenerAccesoEmpresa(empresaId)) notFound();
  const sp = await searchParams;
  const { desde, hasta, error } = fechasConsultaCuenta(sp, hoyEnChile());
  const { aplicaIfrs, libro, sufijo, porRecerrar } = await libroDeLaConsulta(empresaId, sp.libro);
  if (error) return <>
    <VolverBoton fallbackHref={`/panel/${empresaId}/configuracion/plan-cuentas${libro === "IFRS" ? "?libro=IFRS" : ""}`} />
    <TypographyHeading title="Libro mayor" description="Corrige el rango de fechas para consultar los movimientos." />
    <FiltroFechasCuentas desde={desde} hasta={hasta} error={error} libro={libro} />
  </>;

  const r = await movimientosCuenta(empresaId, cuentaId, desde, hasta, libro);
  if (!r) notFound();
  const { funcional: decimales } = await decimalesDeEmpresa(db, empresaId);
  const fmt = (n: number) => formatearMonto(n, decimales);
  const { cuenta } = r;
  const filas = r.movimientos.map((m) => ({ m, acumulado: m.acumulado }));

  return (
    <>
      <VolverBoton fallbackHref={`/panel/${empresaId}/configuracion/plan-cuentas?hasta=${hasta}${sufijo}`} />
      <TypographyHeading
        title={`Libro mayor · ${cuenta.codigoCuenta} ${cuenta.nombreCuenta}`}
        description={`${cuenta.clase} · naturaleza ${cuenta.naturaleza.toLowerCase()}${r.incluyeHijas ? " · incluye las cuentas hijas" : ""}. Saldo = debe − haber: un saldo acreedor aparece en negativo. Solo asientos contabilizados, en moneda funcional.${aplicaIfrs ? ` Libro ${libro}.` : ""}`}
      />

      <FiltroFechasCuentas desde={desde} hasta={hasta} libro={libro} />
      <AvisoRecierre anios={porRecerrar} />
      {aplicaIfrs && (
        <SelectorLibro libro={libro} enlace={(l) => `/panel/${empresaId}/configuracion/plan-cuentas/${cuentaId}?desde=${desde}&hasta=${hasta}&libro=${l}`} />
      )}
        {r.reinicioAnual && (
          <Badge variant="outline">Cuenta de resultado: el saldo parte de cero cada enero{desde.slice(0, 4) !== hasta.slice(0, 4) ? `; el saldo final es el de ${hasta.slice(0, 4)}` : ""}</Badge>
        )}

      <div className="grid gap-4 sm:grid-cols-4">
        {[
          ["Saldo inicial", r.saldoInicial],
          ["Total debe", r.totalDebe],
          ["Total haber", r.totalHaber],
          ["Saldo final", r.saldoFinal],
        ].map(([etiqueta, valor]) => (
          <Card key={etiqueta as string}>
            <CardContent className="pt-6">
              <div className="text-xs text-muted-foreground">{etiqueta as string}</div>
              <div className={`text-lg font-semibold tabular-nums ${(valor as number) < 0 ? "text-destructive" : ""}`}>
                {fmt(valor as number)}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {r.movimientos.length === 0 ? (
        <p className="text-sm text-muted-foreground">Sin movimientos en el período seleccionado.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl ring-1 ring-foreground/10">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-28">Fecha</TableHead>
                <TableHead className="w-32">Asiento</TableHead>
                {r.incluyeHijas && <TableHead>Cuenta</TableHead>}
                <TableHead>Glosa</TableHead>
                <TableHead>Tercero</TableHead>
                <TableHead>Origen</TableHead>
                <TableHead className="text-right">Debe</TableHead>
                <TableHead className="text-right">Haber</TableHead>
                <TableHead className="text-right">Saldo</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow className="bg-muted/40">
                <TableCell colSpan={r.incluyeHijas ? 8 : 7} className="text-muted-foreground">
                  Saldo inicial al {desde}
                </TableCell>
                <TableCell className={`text-right tabular-nums ${r.saldoInicial < 0 ? "text-destructive" : ""}`}>{fmt(r.saldoInicial)}</TableCell>
              </TableRow>
              {filas.map(({ m, acumulado }) => {
                const ruta = rutaOrigen(empresaId, m);
                return (
                  <FilaEnlace key={m.lineaId} href={ruta} title="Ir al documento">
                    <TableCell className="tabular-nums text-muted-foreground">{m.fecha}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1.5">
                        {ruta ? <FlechaDetalle href={ruta} title="Ir al documento" /> : <span className="size-6 shrink-0" />}
                        <span className="font-mono">{m.correlativo}</span>
                      </div>
                    </TableCell>
                    {r.incluyeHijas && (
                      <TableCell className="whitespace-nowrap">
                        <span className="font-mono text-muted-foreground">{m.cuentaCodigo}</span> {m.cuentaNombre}
                      </TableCell>
                    )}
                    <TableCell>{m.glosaLinea || m.glosaAsiento}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {m.tercero ? (
                        <TerceroEnlace empresaId={empresaId} terceroId={m.terceroId}>
                          {m.tercero}
                        </TerceroEnlace>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell>
                      {ruta ? (
                        <Link href={ruta} className="hover:underline">
                          {m.origenTabla ? (ETIQUETA_ORIGEN[m.origenTabla] ?? m.origenTabla) : "Manual"}
                        </Link>
                      ) : (
                        <span className="text-muted-foreground">{m.origenTabla ? (ETIQUETA_ORIGEN[m.origenTabla] ?? m.origenTabla) : "Manual"}</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{m.debe ? fmt(m.debe) : ""}</TableCell>
                    <TableCell className="text-right tabular-nums">{m.haber ? fmt(m.haber) : ""}</TableCell>
                    <TableCell className={`text-right tabular-nums ${acumulado < 0 ? "text-destructive" : ""}`}>
                      {fmt(acumulado)}
                    </TableCell>
                  </FilaEnlace>
                );
              })}
              <TableRow className="border-t-2 font-medium">
                <TableCell colSpan={r.incluyeHijas ? 6 : 5}>
                  Totales del período
                  {r.reinicioAnual && desde.slice(0, 4) !== hasta.slice(0, 4) && ` (el saldo es solo el de ${hasta.slice(0, 4)})`}
                </TableCell>
                <TableCell className="text-right tabular-nums">{fmt(r.totalDebe)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(r.totalHaber)}</TableCell>
                <TableCell className={`text-right tabular-nums ${r.saldoFinal < 0 ? "text-destructive" : ""}`}>{fmt(r.saldoFinal)}</TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>
      )}
    </>
  );
}
