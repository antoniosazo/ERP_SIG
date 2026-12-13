import { hoyEnChile } from "@erp/shared";
import Link from "next/link";
import { notFound } from "next/navigation";
import { listarCarpetasImportacion } from "@erp/db";
import { exigirVerRuta, obtenerAccesoEmpresa } from "@/lib/auth-helpers";
import { NuevaCarpetaDialog } from "@/components/panel/carpetas-importacion";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TypographyHeading } from "@/components/ui/typography";

export const dynamic = "force-dynamic";

export default async function CarpetasImportacionPage({ params }: { params: Promise<{ empresaId: string }> }) {
  const { empresaId } = await params;
  await exigirVerRuta(empresaId, "/compras/importaciones");
  const acceso = await obtenerAccesoEmpresa(empresaId);
  if (!acceso) notFound();
  const carpetas = await listarCarpetasImportacion(empresaId);

  return (
    <>
      <TypographyHeading
        title="Importaciones"
        description="Una carpeta por embarque: junta sus documentos y muestra cuánto cuesta la mercadería puesta en bodega."
      />
      {acceso.permisos.has("compras.documentos.crear") && (
        <div className="flex justify-end">
          <NuevaCarpetaDialog empresaId={empresaId} hoy={hoyEnChile()} />
        </div>
      )}
      <Card>
        <CardContent>
          {carpetas.length === 0 ? (
            <p className="text-sm text-muted-foreground">Todavía no hay carpetas de importación.</p>
          ) : (
            <div className="overflow-x-auto rounded-xl ring-1 ring-foreground/10">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Carpeta</TableHead>
                    <TableHead>Descripción</TableHead>
                    <TableHead>Embarque</TableHead>
                    <TableHead>Apertura</TableHead>
                    <TableHead>Estado</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {carpetas.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell>
                        <Link className="font-mono hover:underline" href={`/panel/${empresaId}/compras/importaciones/${c.id}`}>
                          {c.codigo}
                        </Link>
                      </TableCell>
                      <TableCell>{c.descripcion}</TableCell>
                      <TableCell>{c.referencia ?? "—"}</TableCell>
                      <TableCell>{c.fechaApertura}</TableCell>
                      <TableCell>
                        <Badge variant={c.estado === "abierta" ? "default" : "secondary"}>{c.estado === "abierta" ? "Abierta" : "Cerrada"}</Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </>
  );
}
