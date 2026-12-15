import type { LibroInforme } from "@erp/db";
import Link from "next/link";
import { Button } from "@/components/ui/button";

/** «Tributario / IFRS»: cada libro muestra sus asientos más los que valen para ambos. */
export function SelectorLibro({ libro, enlace }: { libro: LibroInforme; enlace: (libro: LibroInforme) => string }) {
  return (
    <div className="flex items-center gap-1">
      <span className="mr-1 text-xs text-muted-foreground">Libro</span>
      {(["Tributario", "IFRS"] as const).map((l) => (
        <Button key={l} asChild size="sm" variant={l === libro ? "default" : "outline"}>
          <Link href={enlace(l)} replace aria-current={l === libro ? "true" : undefined}>{l}</Link>
        </Button>
      ))}
    </div>
  );
}
