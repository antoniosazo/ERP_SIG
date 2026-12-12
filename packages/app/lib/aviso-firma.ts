import { toast } from "sonner";

const CLAVE = "erp-aviso-firma";

/**
 * Muestra el aviso de cambio de firma que esté pendiente. Se guarda hasta que el aviso se cierra,
 * así vuelve a salir si la navegación termina en una recarga.
 */
export function mostrarAvisoFirmaPendiente() {
  const nombre = sessionStorage.getItem(CLAVE);
  if (!nombre) return;
  const olvidar = () => sessionStorage.removeItem(CLAVE);
  toast.success(`Ahora estás en ${nombre}. El cambio aplica a todas tus pestañas.`, {
    id: CLAVE,
    duration: 6000,
    onAutoClose: olvidar,
    onDismiss: olvidar,
  });
}

export function avisarCambioDeFirma(nombre: string) {
  sessionStorage.setItem(CLAVE, nombre);
  mostrarAvisoFirmaPendiente();
}

/** Al salir de la firma: el aviso dejaría de ser cierto. */
export function olvidarAvisoFirma() {
  sessionStorage.removeItem(CLAVE);
  toast.dismiss(CLAVE);
}
