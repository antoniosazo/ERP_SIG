import {
  listarCategorias,
  listarCentrosCosto,
  listarImpuestosDeEmpresa,
  listarPlanCuentasDeEmpresa,
  listarProductosGrupos,
} from "@erp/db";
import { ProductosGruposManager } from "@/components/panel/productos-grupos-manager";
import { TypographyHeading } from "@/components/ui/typography";
import { exigirVerRuta } from "@/lib/auth-helpers";

export const dynamic = "force-dynamic";

export default async function GruposProductosPage({
  params,
}: {
  params: Promise<{ empresaId: string }>;
}) {
  const { empresaId } = await params;
  await exigirVerRuta(empresaId, "/inventario/grupos-productos");
  const [grupos, cuentas, impuestos, centros, categorias] = await Promise.all([
    listarProductosGrupos(empresaId),
    listarPlanCuentasDeEmpresa(empresaId),
    listarImpuestosDeEmpresa(empresaId),
    listarCentrosCosto(empresaId),
    listarCategorias(empresaId),
  ]);

  return (
    <>
      <TypographyHeading
        title="Grupos de artículos"
        description="Determinación de cuentas por defecto: los productos del grupo heredan estos valores."
      />
      <ProductosGruposManager
        empresaId={empresaId}
        grupos={grupos.map((g) => ({
          id: g.id,
          nombre: g.nombre,
          cuentaIngresoDefaultId: g.cuentaIngresoDefaultId,
          impuestoDefaultId: g.impuestoDefaultId,
          centroCostoDefaultId: g.centroCostoDefaultId,
          categoriaContableDefaultId: g.categoriaContableDefaultId,
          cuentaInventarioDefaultId: g.cuentaInventarioDefaultId,
          cuentaCostoVentaDefaultId: g.cuentaCostoVentaDefaultId,
          cuentaGastoCompraDefaultId: g.cuentaGastoCompraDefaultId,
          impuestoCompraDefaultId: g.impuestoCompraDefaultId,
          cuentaDotacionDefaultId: g.cuentaDotacionDefaultId,
          cuentaDesviacionDefaultId: g.cuentaDesviacionDefaultId,
          cuentaDiferenciaPrecioDefaultId: g.cuentaDiferenciaPrecioDefaultId,
          cuentaAjusteStockNegativoDefaultId: g.cuentaAjusteStockNegativoDefaultId,
          cuentaCompensacionStockReduccionDefaultId: g.cuentaCompensacionStockReduccionDefaultId,
          cuentaCompensacionStockAumentoDefaultId: g.cuentaCompensacionStockAumentoDefaultId,
          cuentaDevolucionVentaDefaultId: g.cuentaDevolucionVentaDefaultId,
          cuentaIngresoExtranjeroDefaultId: g.cuentaIngresoExtranjeroDefaultId,
          cuentaCostoExtranjeroDefaultId: g.cuentaCostoExtranjeroDefaultId,
          cuentaDiferenciaCambioDefaultId: g.cuentaDiferenciaCambioDefaultId,
          cuentaCompensacionMercaderiaDefaultId: g.cuentaCompensacionMercaderiaDefaultId,
          cuentaReduccionLibroMayorDefaultId: g.cuentaReduccionLibroMayorDefaultId,
          cuentaAumentoLibroMayorDefaultId: g.cuentaAumentoLibroMayorDefaultId,
          cuentaStockWipDefaultId: g.cuentaStockWipDefaultId,
          cuentaDesviacionStockWipDefaultId: g.cuentaDesviacionStockWipDefaultId,
          cuentaPygCompensacionWipDefaultId: g.cuentaPygCompensacionWipDefaultId,
          cuentaPygCompensacionStockDefaultId: g.cuentaPygCompensacionStockDefaultId,
        }))}
        cuentas={cuentas
          .filter((c) => c.nivelImputable && c.activa)
          .map((c) => ({ id: c.id, label: `${c.codigoCuenta} — ${c.nombreCuenta}` }))}
        impuestos={impuestos
          .filter((i) => i.activo && (i.aplicaA === "Venta" || i.aplicaA === "Ambos"))
          .map((i) => ({ id: i.id, label: `${i.codigo} — ${i.nombre}` }))}
        centrosCosto={centros
          .filter((c) => c.estado === "Activo")
          .map((c) => ({ id: c.id, label: `${c.codigo} — ${c.nombre}` }))}
        categorias={categorias
          .filter((c) => c.aplicaA === "Venta" || c.aplicaA === "Ambos")
          .map((c) => ({ id: c.id, label: c.nombre }))}
      />
    </>
  );
}
