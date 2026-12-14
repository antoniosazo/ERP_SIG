import { cuadraturaApertura, cuentaSirveDePuente, db, listarPlanCuentasDeEmpresa, resolverCuentaGeneral } from "@erp/db";
import { CargaInicial } from "@/components/panel/carga-inicial";
import { TypographyHeading } from "@/components/ui/typography";
import { exigirVerRuta } from "@/lib/auth-helpers";

export const dynamic = "force-dynamic";
// Grabar un archivo grande puede tardar más que el límite normal de una acción.
export const maxDuration = 300;

export default async function CargaInicialPage({ params }: { params: Promise<{ empresaId: string }> }) {
  const { empresaId } = await params;
  const acceso = await exigirVerRuta(empresaId, "/configuracion/carga-inicial");
  const conApertura = (["ventas.documentos.crear", "compras.documentos.crear", "inventario.entradas.crear", "contabilidad.asientos.crear"] as const).some((p) => acceso.permisos.has(p));
  const [plan, cuentaApertura] = conApertura
    ? await Promise.all([listarPlanCuentasDeEmpresa(empresaId), resolverCuentaGeneral(db, empresaId, "general", "apertura")])
    : [[], null];
  // El desglose trae montos de toda la contabilidad: solo para quien puede ver asientos.
  const cuadratura = cuentaApertura && acceso.permisos.has("contabilidad.asientos.ver") ? await cuadraturaApertura(empresaId, cuentaApertura) : null;

  return (
    <>
      <TypographyHeading
        title="Carga inicial"
        description="Sube desde Excel los maestros, los saldos pendientes, el inventario y el balance de apertura de la empresa. Solo agrega: lo que ya existe no se toca."
      />
      <CargaInicial
        empresaId={empresaId}
        maestros={[
          ...(acceso.permisos.has("contabilidad.plan-cuentas.editar") ? (["cuentas"] as const) : []),
          ...(acceso.permisos.has("socios.terceros.editar") ? (["terceros"] as const) : []),
          ...(acceso.permisos.has("inventario.productos.editar") ? (["productos"] as const) : []),
          ...(acceso.permisos.has("ventas.documentos.crear") ? (["porCobrar"] as const) : []),
          ...(acceso.permisos.has("compras.documentos.crear") ? (["porPagar"] as const) : []),
          ...(acceso.permisos.has("inventario.entradas.crear") ? (["inventario"] as const) : []),
          ...(acceso.permisos.has("contabilidad.asientos.crear") ? (["balance"] as const) : []),
        ]}
        cuentasApertura={plan.filter(cuentaSirveDePuente).map((c) => ({ id: c.id, label: `${c.codigoCuenta} ${c.nombreCuenta}` }))}
        cuentaApertura={cuentaApertura ?? ""}
        fechaApertura={acceso.empresa.fechaPrimerPeriodoContable ?? ""}
        cuadratura={cuadratura}
      />
    </>
  );
}
