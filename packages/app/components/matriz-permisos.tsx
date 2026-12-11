"use client";

import { useMemo } from "react";
import { ACCIONES_PERMISO, CATALOGO_PERMISOS, completarPermisos, quitarConDependientes, type Permiso } from "@erp/shared";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Matriz de permisos por módulo y función: cada fila es una función y sus acciones son casillas.
 * Al marcar se agrega lo que la acción necesita; al desmarcar se quita lo que depende de ella.
 * - `limite`: lo que quien edita puede dar; el resto queda deshabilitado (no se da lo que no se tiene).
 * - `referencia`: permisos del perfil; lo que difiere de él se resalta como excepción.
 */
export function MatrizPermisos({
  permisos,
  onChange,
  soloLectura = false,
  limite,
  referencia,
}: {
  permisos: Permiso[];
  onChange: (p: Permiso[]) => void;
  soloLectura?: boolean;
  limite?: ReadonlySet<string>;
  referencia?: readonly Permiso[];
}) {
  const marcados = useMemo(() => new Set(permisos), [permisos]);
  const delPerfil = useMemo(() => (referencia ? new Set(referencia) : null), [referencia]);
  const puedeDar = (p: Permiso) => !limite || limite.has(p);
  const alternar = (p: Permiso, marcar: boolean) => {
    const siguiente = marcar ? completarPermisos([...permisos, p]) : quitarConDependientes(permisos, [p]);
    // Las dependencias que arrastra una casilla también tienen que estar dentro del límite.
    onChange(limite ? siguiente.filter((x) => marcados.has(x) || limite.has(x)) : siguiente);
  };

  return (
    <div className="space-y-4">
      {CATALOGO_PERMISOS.map((modulo) => {
        const delModulo = modulo.funciones.flatMap((f) => f.acciones.map((a) => `${modulo.clave}.${f.clave}.${a}` as Permiso)).filter(puedeDar);
        const todos = delModulo.every((p) => marcados.has(p));
        const ninguno = !delModulo.some((p) => marcados.has(p));
        return (
          <section key={modulo.clave} className="rounded-lg border border-border">
            <header className="flex items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-2">
              <h3 className="text-sm font-semibold">{modulo.nombre}</h3>
              {!soloLectura && delModulo.length > 0 && (
                <div className="flex gap-1">
                  <Button type="button" variant="ghost" size="sm" disabled={todos} onClick={() => onChange(completarPermisos([...permisos, ...delModulo]))}>
                    Todo
                  </Button>
                  <Button type="button" variant="ghost" size="sm" disabled={ninguno} onClick={() => onChange(quitarConDependientes(permisos, delModulo))}>
                    Nada
                  </Button>
                </div>
              )}
            </header>
            <ul className="divide-y divide-border">
              {modulo.funciones.map((funcion) => (
                <li key={funcion.clave} className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-center">
                  <span className="text-sm sm:w-64 sm:shrink-0">{funcion.nombre}</span>
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    {funcion.acciones.map((accion) => {
                      const permiso = `${modulo.clave}.${funcion.clave}.${accion}` as Permiso;
                      const marcado = marcados.has(permiso);
                      const excepcion = delPerfil && marcado !== delPerfil.has(permiso);
                      return (
                        <label
                          key={accion}
                          title={excepcion ? (marcado ? "Dado aparte del perfil" : "Quitado respecto del perfil") : undefined}
                          className={cn(
                            "flex items-center gap-1.5 rounded px-1 text-sm",
                            excepcion && (marcado ? "bg-success/15 text-foreground" : "bg-destructive/10 text-muted-foreground line-through"),
                            !puedeDar(permiso) && "opacity-50",
                          )}
                        >
                          <input
                            type="checkbox"
                            className="size-4 accent-primary"
                            checked={marcado}
                            disabled={soloLectura || !puedeDar(permiso)}
                            onChange={(e) => alternar(permiso, e.target.checked)}
                          />
                          {ACCIONES_PERMISO[accion]}
                        </label>
                      );
                    })}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
