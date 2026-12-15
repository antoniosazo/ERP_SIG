import { hoyEnChile } from "@erp/shared";
import Link from "next/link";
import { datosConciliacion, db, decimalesDeEmpresa, listarCuentasBancariasEmpresa, type DatosConciliacion } from "@erp/db";
import { ConciliacionPanel } from "@/components/panel/conciliacion-panel";
import { TypographyHeading } from "@/components/ui/typography";
import { exigirVerRuta } from "@/lib/auth-helpers";

export const dynamic = "force-dynamic";


export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ empresaId: string }>;
  searchParams: Promise<{ cuenta?: string; hasta?: string }>;
}) {
  const [{ empresaId }, filtros] = await Promise.all([params, searchParams]);
  const acceso = await exigirVerRuta(empresaId, "/tesoreria/conciliacion");
  const cuentas = (await listarCuentasBancariasEmpresa(empresaId)).filter((c) => c.monedaId === acceso.empresa.monedaFuncionalId);
  const cuenta = cuentas.find((c) => c.id === filtros.cuenta) ?? cuentas.find((c) => c.activa) ?? cuentas[0];
  const hasta = /^\d{4}-\d{2}-\d{2}$/.test(filtros.hasta ?? "") && !Number.isNaN(Date.parse(filtros.hasta!)) ? filtros.hasta! : hoyEnChile();

  let datos: DatosConciliacion | null = null;
  let error: string | null = null;
  if (cuenta) {
    try {
      datos = await datosConciliacion(empresaId, cuenta.id, hasta);
    } catch (e) {
      error = e instanceof Error ? e.message : "No se pudo cargar la conciliación";
    }
  }

  return (
    <>
      <TypographyHeading
        title="Conciliación bancaria"
        description="Calza los movimientos de las cartolas con lo registrado en la cuenta contable del banco. No genera asientos."
      />
      {!cuenta ? (
        <p className="text-sm text-muted-foreground">
          No hay cuentas bancarias en la moneda funcional.{" "}
          <Link href={`/panel/${empresaId}/configuracion/cuentas-bancarias`} className="underline">
            Crea una en Cuentas bancarias
          </Link>
          .
        </p>
      ) : (
        <ConciliacionPanel
          empresaId={empresaId}
          cuentas={cuentas.map((c) => ({ id: c.id, label: `${c.bancoNombre} — ${c.numeroCuenta}${c.alias ? ` (${c.alias})` : ""}` }))}
          cuentaId={cuenta.id}
          hasta={hasta}
          datos={datos}
          error={error}
          decimales={(await decimalesDeEmpresa(db, empresaId)).funcional}
          puedeConciliar={acceso.permisos.has("bancos.conciliacion.conciliar")}
          puedeRegistrar={acceso.permisos.has("bancos.conciliacion.conciliar") && acceso.permisos.has("tesoreria.pagos.crear")}
        />
      )}
    </>
  );
}
