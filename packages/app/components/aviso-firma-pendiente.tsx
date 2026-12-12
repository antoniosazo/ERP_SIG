"use client";

import { useEffect } from "react";
import { mostrarAvisoFirmaPendiente } from "@/lib/aviso-firma";

/** Va después del `Toaster` en el layout raíz; las pestañas internas (iframes) no repiten el aviso. */
export function AvisoFirmaPendiente() {
  useEffect(() => {
    if (window.top === window.self) mostrarAvisoFirmaPendiente();
  }, []);
  return null;
}
