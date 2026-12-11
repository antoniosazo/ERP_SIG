"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { Permiso } from "@erp/shared";
import { crearPerfilAction, editarPerfilAction, eliminarPerfilAction } from "@/lib/actions/perfiles";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { MatrizPermisos } from "@/components/matriz-permisos";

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
