"use client";

import { useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { SendIcon } from "lucide-react";
import { modoEmbebido, suscribirModo } from "@/components/panel/workspace";
import { TeoAvatar } from "@/components/teo/teo-avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

/**
 * Botón flotante y panel de chat de Teo. Por ahora es solo interfaz: no consulta ningún modelo
 * ni datos. Las pantallas reservan espacio abajo (`pb-24`) para que el botón no tape acciones.
 */
export function TeoChat() {
  const [abierto, setAbierto] = useState(false);
  // Dentro de una pestaña del panel (iframe) no se repite: lo dibuja la ventana principal.
  const embebido = useSyncExternalStore(suscribirModo, modoEmbebido, () => true);
  // El panel de una empresa tiene barra de pestañas abajo en celular y tablet.
  const conBarraInferior = usePathname().startsWith("/panel/");
  if (embebido) return null;

  return (
    <Sheet open={abierto} onOpenChange={setAbierto}>
      <SheetTrigger
        aria-label="Abrir el chat de Teo"
        title="Teo"
        className={cn(
          "fixed right-4 z-30 flex size-14 items-center justify-center rounded-full border border-border bg-card shadow-lg outline-none transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          conBarraInferior ? "bottom-20 lg:bottom-4" : "bottom-4",
        )}
      >
        <TeoAvatar tamaño={40} />
      </SheetTrigger>
      <SheetContent side="right" aria-describedby={undefined} className="w-full max-w-full gap-0 p-0 sm:w-[26rem]">
        <SheetHeader className="flex-row items-center gap-3 border-b border-border p-4 pr-14">
          <TeoAvatar tamaño={40} />
          <SheetTitle>Teo</SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <p className="w-fit max-w-[90%] rounded-lg bg-muted px-3 py-2 text-sm">
            Hola, soy Teo, tu asistente de Tesela. ¿En qué te ayudo?
          </p>
        </div>
        <div className="space-y-2 border-t border-border p-4">
          <div className="flex items-center gap-2">
            <Input disabled placeholder="Escribe tu pregunta" aria-label="Tu pregunta" aria-describedby="teo-pronto" />
            <Button type="button" size="icon" disabled aria-label="Enviar">
              <SendIcon className="size-4" aria-hidden="true" />
            </Button>
          </div>
          <p id="teo-pronto" className="text-xs text-muted-foreground">
            Próximamente
          </p>
        </div>
      </SheetContent>
    </Sheet>
  );
}
