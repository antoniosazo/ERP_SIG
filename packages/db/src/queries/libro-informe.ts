import { ne } from "drizzle-orm";
import { asientosContables } from "../schema";

/** Libro que muestra un informe. Los asientos «Ambos» valen para los dos. */
export type LibroInforme = "Tributario" | "IFRS";

/** Condición para no mezclar los libros: deja fuera los asientos que son solo del otro. */
export const delLibro = (libro: LibroInforme) => ne(asientosContables.libro, libro === "IFRS" ? "Tributario" : "IFRS");
