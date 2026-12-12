"use client";

import Link from "next/link";
import { ayudasDeError } from "@erp/shared";
import { usePuede } from "@/components/panel/permisos-context";

/**
 * Cómo resolver un error: los pasos y el enlace a la pantalla donde se arregla. El enlace abre
 * pestaña nueva para no perder lo que se está ingresando.
 */
export function AyudaError({
  empresaId,
  mensajes,
}: {
  empresaId: string;
  mensajes: (string | null | undefined)[];
}) {
  const puede = usePuede();
  const ayudas = ayudasDeError(...mensajes);
  if (ayudas.length === 0) return null;
  return (
    <div className="space-y-2 rounded-lg border border-border bg-background p-3 text-sm text-foreground">
      <p className="font-medium">Cómo resolverlo</p>
      {ayudas.map((a) => (
        <div key={a.id}>
          <p>{a.pasos}</p>
          {puede(a.permiso) ? (
            <Link
              href={`/panel/${empresaId}${a.ruta}`}
              target="_blank"
              className="font-medium text-primary underline underline-offset-2"
            >
              Abrir {a.pantalla}
            </Link>
          ) : (
            <p className="text-muted-foreground">
              No tienes permiso para cambiarlo: pídelo a quien administra la empresa.
            </p>
          )}
        </div>
      ))}
    </div>
  );
}
