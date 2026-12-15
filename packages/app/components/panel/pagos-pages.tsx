import { formatearMonto } from "@/lib/formato";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  db,
  decimalesDeEmpresa,
  listarBancos,
  listarCentrosCosto,
  listarPlanCuentasDeEmpresa,
  listarMetodosPago,
  listarPagos,
  listarDocumentosAbiertos,
  listarTerceros,
  obtenerMovimientoPorRegistrar,
  obtenerPagoConDetalle,
} from "@erp/db";
import type { PagoTipo } from "@erp/shared";
import { PAGO_META } from "@/lib/pagos";
import { historialPagoAction } from "@/lib/actions/pagos";
import { obtenerAccesoEmpresa } from "@/lib/auth-helpers";
import { AsientoTabla } from "@/components/panel/asiento-tabla";
import { HistorialDocumentoDialog } from "@/components/panel/historial-documento-dialog";
import { MapaRelacionesDialog } from "@/components/panel/mapa-relaciones-dialog";
import { TerceroEnlace } from "@/components/panel/tercero-enlace";
import { PagoAnularBoton } from "@/components/panel/pago-anular-boton";
import { PagoAplicar, QuitarAplicacion } from "@/components/panel/pago-aplicar";
import { PagoForm } from "@/components/panel/pago-form";
import { PagosLista } from "@/components/panel/pagos-lista";
import { VolverBoton } from "@/components/panel/volver-boton";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { TypographyHeading } from "@/components/ui/typography";

const fmt = (n: number) => formatearMonto(n);

export async function PagosListaPage({ empresaId, tipo }: { empresaId: string; tipo: PagoTipo }) {
  const meta = PAGO_META[tipo];
  const pagos = await listarPagos(empresaId, tipo);
  return (
    <>
      <TypographyHeading
        title={meta.titulo}
        description={
          tipo === "Recibido"
            ? "Cobros a clientes o directos a una cuenta contable. Se contabilizan al registrarse, contra banco o caja."
            : "Pagos a proveedores o directos a una cuenta contable. Se contabilizan al registrarse, contra banco o caja."
        }
      />
      <PagosLista
        empresaId={empresaId}
        tipo={tipo}
        filas={pagos.map((p) => ({
          id: p.id,
          numeroInterno: p.numeroInterno,
          fechaPago: p.fechaPago,
          tercero: p.tercero,
          terceroId: p.terceroId,
          cuentas: p.cuentas,
          anticipo: p.anticipo,
          medios: p.medios,
          montoTotal: Number(p.montoTotal),
          montoAplicado: Number(p.montoAplicado),
          estado: p.estado,
          monedaExtranjera: p.monedaExtranjera,
        }))}
      />
    </>
  );
}

export async function PagoNuevoPage({
  empresaId,
  tipo,
  terceroInicialId,
  documentoInicialId,
  movimientoId,
}: {
  empresaId: string;
  tipo: PagoTipo;
  terceroInicialId?: string;
  documentoInicialId?: string;
  /** Movimiento de cartola que se viene a registrar desde Conciliación. */
  movimientoId?: string;
}) {
  const meta = PAGO_META[tipo];
  const { funcional: decimales } = await decimalesDeEmpresa(db, empresaId);
  const [terceros, metodos, bancos, cuentas, centros] = await Promise.all([
    listarTerceros(empresaId),
    listarMetodosPago(empresaId),
    listarBancos(),
    listarPlanCuentasDeEmpresa(empresaId),
    listarCentrosCosto(empresaId),
  ]);
  // El id viene de la URL: solo se lee la cartola si la persona puede conciliar.
  const movimiento =
    /^[0-9a-f-]{36}$/i.test(movimientoId ?? "") &&
    (await obtenerAccesoEmpresa(empresaId))?.permisos.has("bancos.conciliacion.conciliar")
      ? await obtenerMovimientoPorRegistrar(empresaId, movimientoId!)
      : null;
  // Un abono se registra como cobro y un cargo como pago.
  const desdeCartola =
    movimiento && (movimiento.monto > 0) === (tipo === "Recibido")
      ? {
          movimientoId: movimiento.id,
          cuentaBancariaId: movimiento.cuentaBancariaId,
          fecha: movimiento.fecha,
          monto: Math.abs(movimiento.monto),
          descripcion: movimiento.descripcion,
          referencia: movimiento.nroDocumento ?? "",
          // Solo sirven los medios que mueven la cuenta contable de ese banco.
          metodoIds: metodos
            .filter((m) => m.activo && m.cuentaEfectivaId === movimiento.cuentaContableId && m.tipo !== "Cheque")
            .map((m) => m.id),
        }
      : undefined;
  // Con el enlace vencido no se muestra un formulario común: registraría el pago por segunda vez.
  if (movimientoId && !desdeCartola) {
    return (
      <div className="space-y-4">
        <TypographyHeading title={`Nuevo pago ${tipo.toLowerCase()}`} />
        <p role="alert" className="text-sm">
          Ese movimiento de la cartola ya no está pendiente, o no puedes registrarlo desde aquí. Revisa la conciliación
          antes de crear otro pago.
        </p>
        <Link href={`/panel/${empresaId}/tesoreria/conciliacion`} className="text-sm underline">
          Volver a Conciliación bancaria
        </Link>
      </div>
    );
  }
  const opcionesTerceros = terceros
    .filter((t) => t.tipoTercero === meta.terceroTipo && t.activo && !t.bloqueado)
    .map((t) => ({ id: t.id, label: `${t.razonSocial} (${t.rut})` }));
  const terceroValido = opcionesTerceros.some((t) => t.id === terceroInicialId)
    ? terceroInicialId
    : undefined;
  return (
    <>
      <TypographyHeading
        title={`Nuevo ${meta.singular}`}
        description="Salda documentos de un tercero (lo que exceda queda como anticipo) o registra directo a cuentas contables."
      />
      <PagoForm
        decimales={decimales}
        desdeCartola={desdeCartola}
        empresaId={empresaId}
        tipo={tipo}
        terceros={opcionesTerceros}
        terceroInicialId={terceroValido}
        documentoInicialId={terceroValido ? documentoInicialId : undefined}
        metodos={metodos
          .filter((m) => m.activo && (m.sentido === "Ambos" || m.sentido === tipo))
          .map((m) => ({ id: m.id, nombre: m.nombre, tipo: m.tipo }))}
        bancos={bancos.map((b) => ({ id: b.id, label: b.nombre }))}
        cuentas={cuentas
          .filter((c) => c.activa && c.nivelImputable && c.modoMoneda !== "Extranjera fija" && c.tipoCuenta !== "Cliente" && c.tipoCuenta !== "Proveedor")
          .map((c) => ({
            id: c.id,
            label: `${c.codigoCuenta} ${c.nombreCuenta}`,
            requiereCentroCosto: c.requiereCentroCosto,
            requiereTercero: c.requiereAnalisisTerceros,
          }))}
        centrosCosto={centros
          .filter((c) => c.estado === "Activo")
          .map((c) => ({ id: c.id, label: `${c.codigo} ${c.nombre}` }))}
        socios={terceros.filter((t) => t.activo).map((t) => ({ id: t.id, label: t.razonSocial, detalle: t.rut }))}
      />
    </>
  );
}

export async function PagoDetallePage({
  empresaId,
  tipo,
  pagoId,
}: {
  empresaId: string;
  tipo: PagoTipo;
  pagoId: string;
}) {
  const meta = PAGO_META[tipo];
  const d = await obtenerPagoConDetalle(pagoId, empresaId);
  if (!d || d.pago.tipo !== tipo) notFound();
  const { pago, monedaExtranjera, tercero, medios, cuentas, aplicaciones, anticipo, aplicable, asiento, reversa } = d;
  const permisos = aplicable ? (await obtenerAccesoEmpresa(empresaId))?.permisos : undefined;
  const puedeAplicar = !!permisos?.has("tesoreria.pagos.crear");
  const puedeQuitar = !!permisos?.has("tesoreria.pagos.anular");
  const porAplicar =
    puedeAplicar && anticipo > 0.00001
      ? (await listarDocumentosAbiertos(empresaId, tipo, tercero!.id)).filter((doc) => doc.saldo > 0.00001 && !doc.monedaExtranjera)
      : null;
  const total = Number(pago.montoTotal);
  const aplicado = Number(pago.montoAplicado);
  const anulado = pago.estado === "anulado";
  const rutaDoc = (origen: "venta" | "compra", id: string) =>
    `/panel/${empresaId}/${origen === "venta" ? "ventas" : "compras"}/documentos/${id}`;

  return (
    <>
      <VolverBoton fallbackHref={`/panel/${empresaId}/tesoreria/${meta.slug}`} />
      <TypographyHeading
        title={`${meta.singular[0]!.toUpperCase()}${meta.singular.slice(1)} ${pago.numeroInterno}`}
        description={
          tercero ? (
            <TerceroEnlace empresaId={empresaId} terceroId={tercero.id}>
              {meta.tercero}: {tercero.razonSocial} ({tercero.rut})
            </TerceroEnlace>
          ) : (
            "Directo a cuentas contables"
          )
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <Badge variant={anulado ? "secondary" : "default"}>{anulado ? "Anulado" : "Contabilizado"}</Badge>
        {!anulado && <PagoAnularBoton empresaId={empresaId} pagoId={pago.id} />}
        <HistorialDocumentoDialog empresaId={empresaId} docId={pago.id} historial={historialPagoAction} />
        <MapaRelacionesDialog empresaId={empresaId} tabla="pagos" id={pago.id} />
        {anulado && pago.motivoAnulacion && (
          <span className="text-sm text-muted-foreground">Motivo: {pago.motivoAnulacion}</span>
        )}
      </div>

      <Card>
        <CardContent className="grid gap-4 pt-6 sm:grid-cols-2 lg:grid-cols-4">
          <Dato etiqueta={`Fecha del ${meta.accion}`}>{pago.fechaPago}</Dato>
          <Dato etiqueta="Fecha de contabilización">{pago.fechaContabilizacion}</Dato>
          <Dato etiqueta="Total">{monedaExtranjera && `${monedaExtranjera} `}{fmt(total)}</Dato>
          {monedaExtranjera && <Dato etiqueta={`Tipo de cambio del ${meta.accion}`}>{Number(pago.tipoCambio).toLocaleString("es-CL", { maximumFractionDigits: 6 })}</Dato>}
          {tercero && <Dato etiqueta="Aplicado a documentos">{monedaExtranjera && `${monedaExtranjera} `}{fmt(aplicado)}</Dato>}
          {anticipo > 0.00001 && <Dato etiqueta="Anticipo (sin documento)">{fmt(anticipo)}</Dato>}
          {pago.referencia && <Dato etiqueta="Referencia">{pago.referencia}</Dato>}
          {pago.glosa && <Dato etiqueta="Glosa">{pago.glosa}</Dato>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Medios</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-1">Método</th>
                <th>Cuenta contable</th>
                <th>Detalle</th>
                <th className="text-right">Monto</th>
              </tr>
            </thead>
            <tbody>
              {medios.map((m) => (
                <tr key={m.id} className="border-t">
                  <td className="py-1.5">
                    {m.metodo} <span className="text-xs text-muted-foreground">({m.tipo})</span>
                  </td>
                  <td>
                    {m.cuentaCodigo} — {m.cuentaNombre}
                  </td>
                  <td className="text-muted-foreground">
                    {[m.referencia, m.chequeNumero && `cheque ${m.chequeNumero}`, m.chequeBanco, m.fechaCobro && `cobro ${m.fechaCobro}`]
                      .filter(Boolean)
                      .join(" · ") || "—"}
                  </td>
                  <td className="text-right tabular-nums">{monedaExtranjera && `${monedaExtranjera} `}{fmt(Number(m.monto))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      {!tercero ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Cuentas contables</CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-1">Cuenta</th>
                  <th>Centro de costo</th>
                  <th>Detalle</th>
                  <th className="text-right">Monto</th>
                </tr>
              </thead>
              <tbody>
                {cuentas.map((c) => (
                  <tr key={c.id} className="border-t">
                    <td className="py-1.5">
                      {c.cuentaCodigo} — {c.cuentaNombre}
                    </td>
                    <td>{c.centroCosto ?? "—"}</td>
                    <td className="text-muted-foreground">{[c.tercero, c.glosa].filter(Boolean).join(" · ") || "—"}</td>
                    <td className="text-right tabular-nums">{fmt(Number(c.monto))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Documentos pagados</CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            {aplicaciones.length === 0 ? (
              <p className="text-sm text-muted-foreground">{Math.abs(anticipo - total) <= 0.00001 ? "Sin documentos: todo el monto es anticipo." : "Sin documentos."}</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="py-1">Documento</th>
                    <th>Folio</th>
                    <th>Emisión</th>
                    <th className="text-right">Total</th>
                    <th className="text-right">Aplicado</th>
                    {puedeQuitar && <th />}
                  </tr>
                </thead>
                <tbody>
                  {aplicaciones.map((a) => (
                    <tr key={a.id} className="border-t">
                      <td className="py-1.5">
                        <Link href={rutaDoc(a.origen, a.documentoId)} className="hover:underline">
                          {a.tipo} <span className="font-mono text-muted-foreground">{a.numeroInterno}</span>
                        </Link>
                        {a.montoAplicado < 0 && (
                          <span className="ml-2 text-xs text-destructive">reapertura por cheque protestado</span>
                        )}
                      </td>
                      <td className="font-mono">{a.folio ?? "—"}</td>
                      <td>{a.fechaEmision}</td>
                      <td className="text-right tabular-nums">{monedaExtranjera && `${monedaExtranjera} `}{fmt(a.total)}</td>
                      <td className="text-right tabular-nums">{monedaExtranjera && `${monedaExtranjera} `}{fmt(a.montoAplicado)}</td>
                      {puedeQuitar && (
                        <td className="text-right">
                          <QuitarAplicacion empresaId={empresaId} pagoId={pago.id} documentoId={a.documentoId} />
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      )}

      {porAplicar && <PagoAplicar empresaId={empresaId} pagoId={pago.id} disponible={anticipo} documentos={porAplicar} />}

      {asiento && <AsientoTabla empresaId={empresaId} a={asiento} titulo="Asiento" />}
      {reversa && <AsientoTabla empresaId={empresaId} a={reversa} titulo="Asiento de reversa" />}
    </>
  );
}

function Dato({ etiqueta, children }: { etiqueta: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{etiqueta}</div>
      <div className="text-sm">{children}</div>
    </div>
  );
}
