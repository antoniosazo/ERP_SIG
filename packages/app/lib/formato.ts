/**
 * Un monto en pantalla: al menos los decimales de su moneda (Administración → Monedas) y nunca
 * menos de los que guarda la base, para que una fracción antigua no quede escondida.
 */
export function formatearMonto(valor: number | string, decimales = 0): string {
  return Number(valor).toLocaleString("es-CL", { minimumFractionDigits: Math.min(decimales, 4), maximumFractionDigits: 4 });
}
