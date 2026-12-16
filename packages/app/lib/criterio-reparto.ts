import type { CriterioReparto } from "@erp/shared";

/**
 * Nombre de cada criterio de reparto de costos. Va en un módulo aparte, sin «use client»: la página de la carpeta
 * lo usa desde el servidor y, si viniera de un componente de cliente, llegaría vacío.
 */
export const NOMBRE_CRITERIO: Record<CriterioReparto, string> = {
  valor: "Valor de la mercadería",
  cantidad: "Cantidad",
  peso: "Peso",
  volumen: "Volumen",
};
