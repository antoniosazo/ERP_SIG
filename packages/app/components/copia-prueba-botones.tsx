"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CopyIcon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import { copiarEmpresaDePruebaAction, eliminarEmpresaDePruebaAction } from "@/lib/actions/empresas";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

/** Acciones de la copia de prueba de una empresa; solo las ve el superadmin. */
export function CopiaPruebaBotones({
  empresa,
}: {
  empresa: { id: string; razonSocial: string; esPrueba: boolean; tieneCopia: boolean };
}) {
  const router = useRouter();
  const [copiando, startCopia] = useTransition();
  const [confirmando, setConfirmando] = useState(false);

  if (empresa.tieneCopia) return null;

  const copiar = () =>
    startCopia(async () => {
      const r = await copiarEmpresaDePruebaAction(empresa.id);
      if (r.ok) {
        toast.success("Copia de prueba creada");
        router.refresh();
      } else {
        toast.error(r.error);
      }
    });

  const borrar = async () => {
    const r = await eliminarEmpresaDePruebaAction(empresa.id);
    if (r.ok) {
      toast.success("Copia de prueba borrada");
      router.refresh();
    } else {
      toast.error(r.error);
    }
  };

  if (!empresa.esPrueba) {
    return (
      <Button type="button" variant="outline" size="xs" loading={copiando} onClick={copiar}>
        <CopyIcon className="size-3" aria-hidden="true" /> Crear copia de prueba
      </Button>
    );
  }

  return (
    <>
      <Button type="button" variant="outline" size="xs" onClick={() => setConfirmando(true)}>
        <Trash2Icon className="size-3" aria-hidden="true" /> Borrar copia
      </Button>
      <ConfirmDialog
        open={confirmando}
        onOpenChange={setConfirmando}
        title="Borrar copia de prueba"
        description={`Se borra ${empresa.razonSocial} con todo lo registrado en ella. La empresa original no cambia. No se puede deshacer.`}
        confirmLabel="Borrar copia"
        onConfirm={borrar}
      />
    </>
  );
}
