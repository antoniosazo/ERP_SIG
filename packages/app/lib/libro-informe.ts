import { ejerciciosSinSepararPorLibro, obtenerEmpresa, type LibroInforme } from "@erp/db";

/**
 * Libro que se consulta en un informe, según `?libro=`. Solo las empresas que aplican IFRS
 * pueden elegir; `sufijo` es lo que hay que añadir a los enlaces para conservar la elección.
 */
export async function libroDeLaConsulta(empresaId: string, valor: string | string[] | undefined) {
  const aplicaIfrs = !!(await obtenerEmpresa(empresaId))?.aplicaIfrs;
  const libro: LibroInforme = aplicaIfrs && valor === "IFRS" ? "IFRS" : "Tributario";
  const porRecerrar = aplicaIfrs ? await ejerciciosSinSepararPorLibro(empresaId) : [];
  return { aplicaIfrs, libro, sufijo: libro === "IFRS" ? "&libro=IFRS" : "", porRecerrar };
}
