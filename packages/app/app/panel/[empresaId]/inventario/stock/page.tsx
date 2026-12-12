import { listarAlmacenes, listarStockDeEmpresa, listarStockPorAlmacen } from "@erp/db";
import { StockLista } from "@/components/panel/stock-lista";
import { TypographyHeading } from "@/components/ui/typography";
import { exigirVerRuta } from "@/lib/auth-helpers";

export const dynamic = "force-dynamic";

export default async function StockPage({
  params,
}: {
  params: Promise<{ empresaId: string }>;
}) {
  const { empresaId } = await params;
  await exigirVerRuta(empresaId, "/inventario/stock");
  const [filas, porAlmacen, almacenes] = await Promise.all([
    listarStockDeEmpresa(empresaId),
    listarStockPorAlmacen(empresaId),
    listarAlmacenes(empresaId),
  ]);

  return (
    <>
      <TypographyHeading
        title="Existencias"
        description="Saldo de inventario por producto, valorado a promedio ponderado móvil. El costo promedio es el mismo en todos los almacenes."
      />
      {filas.length === 0 ? (
        <p className="text-sm text-muted-foreground">Todavía no hay movimientos de stock.</p>
      ) : (
        <StockLista
          empresaId={empresaId}
          almacenes={almacenes.map((a) => ({ id: a.id, label: `${a.codigo} — ${a.nombre}` }))}
          filas={filas.map((f) => ({
            productoId: f.productoId,
            codigo: f.codigo,
            nombre: f.nombre,
            grupoId: f.grupoId,
            grupoNombre: f.grupoNombre,
            cantidad: Number(f.cantidad),
            costoPromedio: Number(f.costoPromedio),
            valor: Number(f.valor),
            almacenes: porAlmacen
              .filter((x) => x.productoId === f.productoId)
              .map((x) => ({ id: x.almacenId, codigo: x.almacenCodigo, cantidad: Number(x.cantidad) })),
          }))}
        />
      )}
    </>
  );
}
