"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ACCIONES_PERMISO, CATALOGO_PERMISOS, completarPermisos, type Permiso } from "@erp/shared";
import { crearPerfilAction, editarPerfilAction, eliminarPerfilAction } from "@/lib/actions/perfiles";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export type PerfilFila = {
  id: string;
  nombre: string;
  descripcion: string | null;
  base: string | null;
  permisos: Permiso[];
  asignaciones: number;
};

/** Qué se edita: un perfil propio existente, uno nuevo (quizá copia de otro) o uno base para mirar. */
type Edicion = { modo: "editar" | "crear" | "ver"; id?: string; nombre: string; descripcion: string; permisos: Permiso[] };

/**
 * Quita un permiso y lo que dependa de él (p. ej. quitar `ver` quita las demás acciones de esa
 * función, porque sin ver no se usan).
 */
function quitarPermiso(actuales: readonly Permiso[], permiso: Permiso): Permiso[] {
  return actuales.filter((p) => p !== permiso && !completarPermisos([p]).includes(permiso));
}

/** Matriz de permisos por módulo y función: cada fila es una función y sus acciones son casillas. */
function MatrizPermisos({ permisos, onChange, soloLectura }: { permisos: Permiso[]; onChange: (p: Permiso[]) => void; soloLectura: boolean }) {
  const marcados = useMemo(() => new Set(permisos), [permisos]);
  const alternar = (p: Permiso, marcar: boolean) => onChange(marcar ? completarPermisos([...permisos, p]) : quitarPermiso(permisos, p));

  return (
    <div className="space-y-4">
      {CATALOGO_PERMISOS.map((modulo) => {
        const delModulo = modulo.funciones.flatMap((f) => f.acciones.map((a) => `${modulo.clave}.${f.clave}.${a}` as Permiso));
        const todos = delModulo.every((p) => marcados.has(p));
        const ninguno = !delModulo.some((p) => marcados.has(p));
        return (
          <section key={modulo.clave} className="rounded-lg border border-border">
            <header className="flex items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-2">
              <h3 className="text-sm font-semibold">{modulo.nombre}</h3>
              {!soloLectura && (
                <div className="flex gap-1">
                  <Button type="button" variant="ghost" size="sm" disabled={todos} onClick={() => onChange(completarPermisos([...permisos, ...delModulo]))}>
                    Todo
                  </Button>
                  <Button type="button" variant="ghost" size="sm" disabled={ninguno} onClick={() => onChange(permisos.filter((p) => !delModulo.includes(p)))}>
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
                      return (
                        <label key={accion} className="flex items-center gap-1.5 text-sm">
                          <input
                            type="checkbox"
                            className="size-4 accent-primary"
                            checked={marcados.has(permiso)}
                            disabled={soloLectura}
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

function EditorPerfil({ edicion, onCerrar }: { edicion: Edicion; onCerrar: () => void }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [nombre, setNombre] = useState(edicion.nombre);
  const [descripcion, setDescripcion] = useState(edicion.descripcion);
  const [permisos, setPermisos] = useState<Permiso[]>(edicion.permisos);
  const soloLectura = edicion.modo === "ver";

  function guardar() {
    startTransition(async () => {
      const datos = { nombre, descripcion, permisos };
      const r = edicion.modo === "editar" && edicion.id ? await editarPerfilAction(edicion.id, datos) : await crearPerfilAction(datos);
      if (!r.ok) return void toast.error(r.error);
      toast.success(edicion.modo === "editar" ? "Perfil actualizado: rige de inmediato para quienes lo tienen." : "Perfil creado.");
      onCerrar();
      router.refresh();
    });
  }

  const titulo = { editar: "Editar perfil", crear: "Nuevo perfil", ver: `Perfil base: ${edicion.nombre}` }[edicion.modo];
  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{titulo}</DialogTitle>
          <DialogDescription>
            {soloLectura
              ? "Los perfiles base reproducen los roles de siempre y no se modifican. Para ajustarlo, cópialo y edita la copia."
              : "Marca lo que puede hacer quien tenga este perfil. Al marcar una acción se agrega lo que necesita (por ejemplo, ver la pantalla)."}
          </DialogDescription>
        </DialogHeader>

        {!soloLectura && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="perfil-nombre">Nombre</Label>
              <Input id="perfil-nombre" value={nombre} maxLength={60} onChange={(e) => setNombre(e.target.value)} placeholder="p. ej. Facturador" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="perfil-descripcion">Descripción (opcional)</Label>
              <Textarea id="perfil-descripcion" rows={1} value={descripcion} maxLength={200} onChange={(e) => setDescripcion(e.target.value)} placeholder="Qué hace quien tiene este perfil" />
            </div>
          </div>
        )}

        <p className="text-xs text-muted-foreground">{permisos.length} permisos marcados.</p>
        <MatrizPermisos permisos={permisos} onChange={setPermisos} soloLectura={soloLectura} />

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCerrar}>
            {soloLectura ? "Cerrar" : "Cancelar"}
          </Button>
          {!soloLectura && (
            <Button type="button" onClick={guardar} disabled={isPending || nombre.trim() === ""}>
              {isPending ? "Guardando…" : "Guardar perfil"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Perfiles de permisos de la firma: los base (solo lectura) y los propios, que se crean, editan y eliminan. */
export function PerfilesAdmin({ perfiles }: { perfiles: PerfilFila[] }) {
  const router = useRouter();
  const [edicion, setEdicion] = useState<Edicion | null>(null);
  const [eliminando, setEliminando] = useState<PerfilFila | null>(null);
  const nombres = new Set(perfiles.map((p) => p.nombre.toLowerCase()));

  function nombreDeCopia(nombre: string) {
    let candidato = `Copia de ${nombre}`;
    for (let i = 2; nombres.has(candidato.toLowerCase()); i++) candidato = `Copia de ${nombre} (${i})`;
    return candidato;
  }

  async function eliminar() {
    if (!eliminando) return;
    const r = await eliminarPerfilAction(eliminando.id);
    if (!r.ok) return void toast.error(r.error);
    toast.success("Perfil eliminado.");
    setEliminando(null);
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button type="button" onClick={() => setEdicion({ modo: "crear", nombre: "", descripcion: "", permisos: [] })}>
          + Nuevo perfil
        </Button>
      </div>

      <ul className="divide-y divide-border rounded-xl border border-border bg-card">
        {perfiles.map((p) => (
          <li key={p.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{p.nombre}</span>
                {p.base && <Badge variant="secondary">Base</Badge>}
              </div>
              {p.descripcion && <p className="text-sm text-muted-foreground">{p.descripcion}</p>}
              <p className="text-xs text-muted-foreground">
                {p.permisos.length} permisos · {p.asignaciones === 0 ? "sin asignar" : p.asignaciones === 1 ? "1 asignación" : `${p.asignaciones} asignaciones`}
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              {p.base ? (
                <Button type="button" variant="outline" size="sm" onClick={() => setEdicion({ modo: "ver", nombre: p.nombre, descripcion: p.descripcion ?? "", permisos: p.permisos })}>
                  Ver permisos
                </Button>
              ) : (
                <Button type="button" variant="outline" size="sm" onClick={() => setEdicion({ modo: "editar", id: p.id, nombre: p.nombre, descripcion: p.descripcion ?? "", permisos: p.permisos })}>
                  Editar
                </Button>
              )}
              <Button type="button" variant="outline" size="sm" onClick={() => setEdicion({ modo: "crear", nombre: nombreDeCopia(p.nombre), descripcion: p.descripcion ?? "", permisos: p.permisos })}>
                Copiar
              </Button>
              {!p.base && (
                <Button type="button" variant="ghost" size="sm" className="text-destructive" onClick={() => setEliminando(p)}>
                  Eliminar
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>

      {edicion && <EditorPerfil key={`${edicion.modo}-${edicion.id ?? edicion.nombre}`} edicion={edicion} onCerrar={() => setEdicion(null)} />}
      <ConfirmDialog
        open={!!eliminando}
        onOpenChange={(o) => !o && setEliminando(null)}
        title={`¿Eliminar el perfil ${eliminando?.nombre ?? ""}?`}
        description={
          eliminando && eliminando.asignaciones > 0
            ? "Está asignado a usuarios: primero cámbiales el perfil en Usuarios."
            : "Esta acción no se puede deshacer."
        }
        confirmLabel="Eliminar"
        danger
        onConfirm={eliminar}
      />
    </div>
  );
}
