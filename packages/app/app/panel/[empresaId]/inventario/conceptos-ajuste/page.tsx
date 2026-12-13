import { listarConceptosAjuste, listarPlanCuentasDeEmpresa } from "@erp/db";
import { ConceptoEditable, NuevoConcepto } from "@/components/panel/ajustes-stock";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { TypographyHeading } from "@/components/ui/typography";
import { exigirVerRuta, obtenerAccesoEmpresa } from "@/lib/auth-helpers";

export const dynamic = "force-dynamic";

export default async function ConceptosAjustePage({ params }: { params: Promise<{ empresaId: string }> }) {
  const { empresaId } = await params;
  await exigirVerRuta(empresaId, "/inventario/conceptos-ajuste");
  const [acceso, conceptos, plan] = await Promise.all([obtenerAccesoEmpresa(empresaId), listarConceptosAjuste(empresaId), listarPlanCuentasDeEmpresa(empresaId)]);
  const puedeEditar = !!acceso?.permisos.has("inventario.conceptos.editar");
  const cuentas = plan.filter((c) => c.activa && c.nivelImputable).map((c) => ({ id: c.id, label: `${c.codigoCuenta} ${c.nombreCuenta}` }));

  return (
    <>
      <TypographyHeading
        title="Conceptos de ajuste"
        description="El motivo de cada entrada o salida de mercancías. La cuenta del concepto se propone en cada línea del documento y ahí se puede cambiar."
      />
      {(["entrada", "salida"] as const).map((clase) => (
        <Card key={clase}>
          <CardHeader>
            <CardTitle>{clase === "entrada" ? "Entrada de mercancías" : "Salida de mercancías"}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {conceptos
              .filter((c) => c.clase === clase)
              .map((c) => (
                <ConceptoEditable key={c.id} empresaId={empresaId} concepto={c} cuentas={cuentas} puedeEditar={puedeEditar} />
              ))}
            {puedeEditar && <NuevoConcepto empresaId={empresaId} clase={clase} cuentas={cuentas} />}
          </CardContent>
        </Card>
      ))}
    </>
  );
}
