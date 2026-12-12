"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import type { z } from "zod";
import { crearAlmacenSchema } from "@erp/shared";
import { crearAlmacenAction, editarAlmacenAction } from "@/lib/actions/almacenes";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export type AlmacenLite = {
  id: string;
  codigo: string;
  nombre: string;
  direccion: string | null;
  comuna: string | null;
  encargado: string | null;
  esPrincipal: boolean;
  estado: string;
};

type FormValues = z.input<typeof crearAlmacenSchema>;

function valoresDe(a: AlmacenLite | null): FormValues {
  return {
    codigo: a?.codigo ?? "",
    nombre: a?.nombre ?? "",
    direccion: a?.direccion ?? "",
    comuna: a?.comuna ?? "",
    encargado: a?.encargado ?? "",
    esPrincipal: a?.esPrincipal ?? false,
    estado: (a?.estado as FormValues["estado"]) ?? "Activo",
  };
}

export function AlmacenesManager({ empresaId, almacenes }: { empresaId: string; almacenes: AlmacenLite[] }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [abierto, setAbierto] = useState(false);
  const [enEdicion, setEnEdicion] = useState<AlmacenLite | null>(null);

  const { register, handleSubmit, watch, setValue, reset, formState: { errors } } = useForm({
    resolver: zodResolver(crearAlmacenSchema),
    defaultValues: valoresDe(null),
  });

  useEffect(() => {
    if (abierto) reset(valoresDe(enEdicion));
  }, [abierto, enEdicion, reset]);

  const onSubmit = handleSubmit((data) => {
    startTransition(async () => {
      const result = enEdicion
        ? await editarAlmacenAction(empresaId, enEdicion.id, data)
        : await crearAlmacenAction(empresaId, data);
      if (result.ok) {
        toast.success(enEdicion ? "Almacén actualizado" : "Almacén creado");
        setAbierto(false);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    });
  });

  const abrir = (a: AlmacenLite | null) => {
    setEnEdicion(a);
    setAbierto(true);
  };
  const campo = (id: "codigo" | "nombre" | "direccion" | "comuna" | "encargado", etiqueta: string) => (
    <div className="space-y-2">
      <Label htmlFor={`almacen-${id}`}>{etiqueta}</Label>
      <Input id={`almacen-${id}`} {...register(id)} />
      {errors[id] && <p className="text-sm text-destructive">{errors[id].message}</p>}
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button onClick={() => abrir(null)}>Nuevo almacén</Button>
      </div>

      {almacenes.length === 0 ? (
        <p className="text-sm text-muted-foreground">Esta empresa no tiene almacenes.</p>
      ) : (
        <div className="rounded-xl ring-1 ring-foreground/10">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Código</TableHead>
                <TableHead>Nombre</TableHead>
                <TableHead>Dirección</TableHead>
                <TableHead>Encargado</TableHead>
                <TableHead>Estado</TableHead>
                <TableHead className="text-right">Acciones</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {almacenes.map((a) => (
                <TableRow key={a.id}>
                  <TableCell className="font-mono text-muted-foreground">{a.codigo}</TableCell>
                  <TableCell>
                    <span className="mr-2">{a.nombre}</span>
                    {a.esPrincipal && <Badge variant="outline">Principal</Badge>}
                  </TableCell>
                  <TableCell>{[a.direccion, a.comuna].filter(Boolean).join(", ") || "—"}</TableCell>
                  <TableCell>{a.encargado || "—"}</TableCell>
                  <TableCell>
                    <Badge variant={a.estado === "Activo" ? "default" : "secondary"}>{a.estado}</Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    <Button variant="ghost" size="sm" onClick={() => abrir(a)}>Editar</Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{enEdicion ? "Editar almacén" : "Nuevo almacén"}</DialogTitle>
          </DialogHeader>
          <form onSubmit={onSubmit} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
              {campo("codigo", "Código")}
              {campo("nombre", "Nombre")}
            </div>
            <div className="grid gap-4 sm:grid-cols-[1fr_12rem]">
              {campo("direccion", "Dirección")}
              {campo("comuna", "Comuna")}
            </div>
            {campo("encargado", "Encargado")}
            <div className="space-y-2 sm:max-w-xs">
              <Label htmlFor="almacen-estado">Estado</Label>
              <Select value={watch("estado")} onValueChange={(v) => setValue("estado", v as FormValues["estado"])}>
                <SelectTrigger id="almacen-estado" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Activo">Activo</SelectItem>
                  <SelectItem value="Inactivo">Inactivo</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {enEdicion?.esPrincipal ? (
              <p className="text-sm text-muted-foreground">
                Es el almacén principal. Para cambiarlo, marca otro como principal.
              </p>
            ) : (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="size-4" {...register("esPrincipal")} />
                Almacén principal
              </label>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAbierto(false)}>Cancelar</Button>
              <Button type="submit" disabled={isPending}>
                {isPending ? "Guardando..." : enEdicion ? "Guardar" : "Crear"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
