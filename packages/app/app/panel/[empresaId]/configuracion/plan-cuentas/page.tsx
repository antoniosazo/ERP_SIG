import { notFound } from "next/navigation";
import { fechasConsultaCuenta, hoyEnChile } from "@erp/shared";
import { obtenerAccesoEmpresa, exigirVerRuta } from "@/lib/auth-helpers";
import { FiltroFechasCuentas } from "@/components/panel/filtro-fechas-cuentas";
import {
  cuentasConMovimientos,
  listarMonedasDeEmpresa,
  listarPlanCuentasDeEmpresa,
  saldosDelPlan,
} from "@erp/db";
import { PlanCuentasManager } from "@/components/panel/plan-cuentas-manager";
import { TypographyHeading } from "@/components/ui/typography";
import { SelectorLibro } from "@/components/panel/selector-libro";
import { libroDeLaConsulta } from "@/lib/libro-informe";
import { AvisoRecierre } from "@/components/panel/aviso-recierre";

export const dynamic = "force-dynamic";

export default async function PlanCuentasPage({
  params,
  searchParams,
}: {
  params: Promise<{ empresaId: string }>;
  searchParams: Promise<{ hasta?: string | string[]; libro?: string | string[] }>;
}) {
  const { empresaId } = await params;
  await exigirVerRuta(empresaId, "/configuracion/plan-cuentas");
  const acceso = await obtenerAccesoEmpresa(empresaId);
  if (!acceso) notFound();
  const sp = await searchParams;
  const { hasta, error } = fechasConsultaCuenta(sp, hoyEnChile());
  const { aplicaIfrs, libro, porRecerrar } = await libroDeLaConsulta(empresaId, sp.libro);
  if (error) return <>
    <TypographyHeading title="Plan de cuentas" description="Corrige la fecha de corte para consultar los saldos." />
    <FiltroFechasCuentas hasta={hasta} error={error} libro={libro} />
  </>;
  const [cuentas, conMovimientos, monedas, { saldos, descuadre, sinCerrar }] = await Promise.all([
    listarPlanCuentasDeEmpresa(empresaId),
    cuentasConMovimientos(empresaId),
    listarMonedasDeEmpresa(empresaId),
    saldosDelPlan(empresaId, hasta, libro),
  ]);

  return (
    <>
      <TypographyHeading
        title="Plan de cuentas"
        description="Árbol contable con el saldo de cada cuenta a la fecha de corte (debe − haber: los saldos acreedores aparecen en negativo). La flecha junto al saldo abre el detalle de movimientos."
      />
      <AvisoRecierre anios={porRecerrar} />
      <p className={`text-xs ${descuadre === 0 ? "text-muted-foreground" : "text-destructive"}`}>
        Cuadratura al {hasta}: diferencia = {descuadre.toLocaleString("es-CL", { maximumFractionDigits: 4 })}{" "}
        {descuadre === 0 ? "✔ (debe = haber)" : "✘ el plan no cuadra"}
        {/* Con un cierre antiguo que juntó los libros, el monto no es de un año sin cerrar: lo explica el aviso. */}
        {sinCerrar !== 0 && porRecerrar.length === 0 &&
          `. Incluye ${sinCerrar > 0 ? "una pérdida" : "una utilidad"} de ${Math.abs(sinCerrar).toLocaleString("es-CL", { maximumFractionDigits: 4 })} de ejercicios anteriores sin cerrar, que no está en ninguna cuenta.`}
      </p>
      {aplicaIfrs && <SelectorLibro libro={libro} enlace={(l) => `/panel/${empresaId}/configuracion/plan-cuentas?hasta=${hasta}&libro=${l}`} />}
      <PlanCuentasManager
        libro={libro}
        empresaId={empresaId}
        puedeEditar={acceso.permisos.has("contabilidad.plan-cuentas.editar")}
        saldos={saldos}
        hasta={hasta}
        monedas={monedas.map((m) => ({ id: m.id, label: `${m.codigo} — ${m.nombre}` }))}
        cuentas={cuentas.map((c) => ({
          id: c.id,
          codigoCuenta: c.codigoCuenta,
          nombreCuenta: c.nombreCuenta,
          clase: c.clase,
          naturaleza: c.naturaleza,
          tipoCuenta: c.tipoCuenta,
          clasificacionCorriente: c.clasificacionCorriente,
          cuentaPadreId: c.cuentaPadreId,
          nivelImputable: c.nivelImputable,
          requiereCentroCosto: c.requiereCentroCosto,
          requiereAnalisisTerceros: c.requiereAnalisisTerceros,
          modoMoneda: c.modoMoneda,
          monedaFijaId: c.monedaFijaId,
          relevanteFlujoCaja: c.relevanteFlujoCaja,
          esCuentaAjuste: c.esCuentaAjuste,
          activa: c.activa,
          tieneMovimientos: conMovimientos.has(c.id),
        }))}
      />
    </>
  );
}
