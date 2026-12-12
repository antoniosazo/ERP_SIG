import Link from "next/link";
import { MessagesSquareIcon } from "lucide-react";
import { redirect } from "next/navigation";
import { DIAS_CONSULTAS_GUARDADAS, esSuperAdminVigente, listarConsultasAsistente, type FiltroConsultas } from "@erp/db";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { obtenerSesion } from "@/lib/auth-helpers";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const FILTROS: { id: FiltroConsultas; titulo: string }[] = [
  { id: "todas", titulo: "Todas" },
  { id: "no-sirvieron", titulo: "No sirvieron" },
  { id: "posible-falta", titulo: "Posible falta" },
];

const fecha = new Intl.DateTimeFormat("es-CL", { timeZone: "America/Santiago", dateStyle: "short", timeStyle: "short" });

export default async function ConsultasTeoPage({ searchParams }: { searchParams: Promise<{ ver?: string }> }) {
  const session = await obtenerSesion();
  // Hay preguntas de todas las firmas: se confirma contra la base, no solo con la sesión.
  if (!session?.user.esSuperAdmin || !(await esSuperAdminVigente(session.user.id))) redirect("/admin/empresas");

  const { ver } = await searchParams;
  const filtro = FILTROS.find((f) => f.id === ver)?.id ?? "todas";
  const consultas = await listarConsultasAsistente(filtro);

  return (
    <>
      <PageHeader
        title="Preguntas a Teo"
        description={`Lo que preguntan los usuarios, para decidir qué explicar, desarrollar o corregir. Se borran a los ${DIAS_CONSULTAS_GUARDADAS} días.`}
      />
      <nav aria-label="Filtro" className="flex flex-wrap gap-2">
        {FILTROS.map((f) => (
          <Link
            key={f.id}
            href={`/superadmin/teo?ver=${f.id}`}
            aria-current={f.id === filtro ? "page" : undefined}
            className={cn(
              "rounded-md border px-3 py-1.5 text-sm",
              f.id === filtro ? "border-primary bg-primary/10" : "border-border hover:bg-muted",
            )}
          >
            {f.titulo}
          </Link>
        ))}
      </nav>
      {filtro === "posible-falta" && (
        <p className="text-sm text-muted-foreground">
          Respuestas donde Teo dijo que algo no está o que no lo sabe. Se detecta por las palabras usadas: puede haber de más o de menos.
        </p>
      )}
      {consultas.length === 0 ? (
        <EmptyState icon={MessagesSquareIcon} title="Todavía no hay preguntas" description="Aparecerán aquí cuando alguien le escriba a Teo." />
      ) : (
        <ul className="space-y-3">
          {consultas.map((c) => (
            <li key={c.id}>
              <Card>
                <CardContent className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span>{fecha.format(c.creadaEn)}</span>
                    <span>{[c.usuario, c.firma, c.empresa, c.pantalla].filter(Boolean).join(" · ")}</span>
                    {c.voto === -1 && <Badge variant="destructive">No sirvió</Badge>}
                    {c.voto === 1 && <Badge>Sirvió</Badge>}
                  </div>
                  <p className="text-sm font-medium break-words">{c.pregunta}</p>
                  <details>
                    <summary className="cursor-pointer text-sm text-muted-foreground">Ver respuesta</summary>
                    <p className="mt-2 text-sm break-words whitespace-pre-wrap">{c.respuesta}</p>
                  </details>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
