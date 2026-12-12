"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { asignarCarpetaAction, cambiarEstadoCarpetaAction, crearCarpetaImportacionAction } from "@/lib/actions/importaciones";
import { SelectorBuscable } from "@/components/panel/selector-buscable";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function NuevaCarpetaDialog({ empresaId, hoy }: { empresaId: string; hoy: string }) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [descripcion, setDescripcion] = useState("");
  const [referencia, setReferencia] = useState("");
  const [fechaApertura, setFechaApertura] = useState(hoy);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function crear() {
    setError(null);
    startTransition(async () => {
      const r = await crearCarpetaImportacionAction(empresaId, { descripcion, referencia: referencia || null, fechaApertura });
      if (r.ok) router.push(`/panel/${empresaId}/compras/importaciones/${r.id}`);
      else setError(r.error);
    });
  }

  return (
    <>
      <Button type="button" onClick={() => setAbierto(true)}>
        Nueva carpeta
      </Button>
      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Nueva carpeta de importación</DialogTitle>
            <DialogDescription>Una por embarque. Junta sus órdenes, facturas, DIN y gastos.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="imp-desc">Descripción</Label>
            <Input id="imp-desc" value={descripcion} onChange={(e) => setDescripcion(e.target.value)} placeholder="Repuestos desde Shanghái" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="imp-ref">Conocimiento de embarque o guía aérea (opcional)</Label>
            <Input id="imp-ref" value={referencia} onChange={(e) => setReferencia(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="imp-fecha">Fecha de apertura</Label>
            <Input id="imp-fecha" type="date" value={fechaApertura} onChange={(e) => setFechaApertura(e.target.value)} />
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setAbierto(false)}>
              Cancelar
            </Button>
            <Button type="button" onClick={crear} disabled={isPending}>
              {isPending ? "Guardando..." : "Crear carpeta"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function useAccion() {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const ejecutar = (accion: () => Promise<{ ok: true } | { ok: false; error: string }>, exito: string) =>
    startTransition(async () => {
      const r = await accion();
      if (r.ok) {
        toast.success(exito);
        router.refresh();
      } else toast.error(r.error);
    });
  return { isPending, ejecutar };
}

export function EstadoCarpetaBoton({ empresaId, carpetaId, estado }: { empresaId: string; carpetaId: string; estado: "abierta" | "cerrada" }) {
  const { isPending, ejecutar } = useAccion();
  const destino = estado === "abierta" ? "cerrada" : "abierta";
  return (
    <Button
      type="button"
      variant="outline"
      disabled={isPending}
      onClick={() => ejecutar(() => cambiarEstadoCarpetaAction(empresaId, carpetaId, destino), destino === "cerrada" ? "Carpeta cerrada" : "Carpeta reabierta")}
    >
      {estado === "abierta" ? "Cerrar carpeta" : "Reabrir carpeta"}
    </Button>
  );
}

export function AgregarDocumentoCarpeta({ empresaId, carpetaId, documentos }: { empresaId: string; carpetaId: string; documentos: { id: string; label: string }[] }) {
  const { isPending, ejecutar } = useAccion();
  const [docId, setDocId] = useState("");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="min-w-72 flex-1">
        <SelectorBuscable
          value={docId}
          onValueChange={(v) => setDocId(v ?? "")}
          opciones={documentos}
          placeholder="Agregar un documento ya registrado…"
          ariaLabel="Documento a agregar"
        />
      </div>
      <Button
        type="button"
        variant="outline"
        disabled={!docId || isPending}
        onClick={() => {
          ejecutar(() => asignarCarpetaAction(empresaId, docId, carpetaId), "Documento agregado con sus documentos enlazados");
          setDocId("");
        }}
      >
        Agregar
      </Button>
    </div>
  );
}

export function QuitarDeCarpeta({ empresaId, documentoId }: { empresaId: string; documentoId: string }) {
  const { isPending, ejecutar } = useAccion();
  return (
    <Button type="button" size="xs" variant="ghost" disabled={isPending} onClick={() => ejecutar(() => asignarCarpetaAction(empresaId, documentoId, null), "Documento quitado de la carpeta")}>
      Quitar
    </Button>
  );
}

/** Carpeta de un documento, desde su ficha. */
export function CarpetaDeDocumento({
  empresaId,
  documentoId,
  carpetaId,
  carpetas,
}: {
  empresaId: string;
  documentoId: string;
  carpetaId: string | null;
  carpetas: { id: string; label: string }[];
}) {
  const { isPending, ejecutar } = useAccion();
  return (
    <div className="my-3 flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted-foreground">Carpeta de importación:</span>
      <div className="w-72">
        <SelectorBuscable
          value={carpetaId ?? ""}
          onValueChange={(v) => ejecutar(() => asignarCarpetaAction(empresaId, documentoId, v ?? null), v ? "Documento agregado a la carpeta" : "Documento quitado de la carpeta")}
          opciones={carpetas}
          placeholder="Ninguna"
          disabled={isPending}
          ariaLabel="Carpeta de importación"
        />
      </div>
    </div>
  );
}
