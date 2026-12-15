/** Ejercicios cerrados con un solo asiento para los dos libros: sus cifras por libro no cuadran. */
export function AvisoRecierre({ anios }: { anios: number[] }) {
  if (!anios.length) return null;
  return (
    <p role="alert" className="text-sm text-destructive">
      {anios.length === 1 ? `El ejercicio ${anios[0]} se cerró` : `Los ejercicios ${anios.join(", ")} se cerraron`} juntando los libros
      Tributario e IFRS: las cifras por libro no serán correctas hasta reabrir y volver a cerrar en Cierre de ejercicio, empezando por el año más reciente.
    </p>
  );
}
