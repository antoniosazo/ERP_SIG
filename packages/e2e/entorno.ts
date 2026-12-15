/** Variables que fuerzan el Postgres local: nada de las pruebas toca Neon ni producción. */
export const ENTORNO_LOCAL = {
  FIRMAS_PROVEEDOR: "servidor",
  PLATAFORMA_DATABASE_URL: "postgres://postgres:postgres@localhost:54320/erp_plataforma",
  FIRMAS_DATABASE_URL: "postgres://postgres:postgres@localhost:54320/postgres",
  // Claves de juguete, solo para estas pruebas: no son las de ningún ambiente real.
  FIRMAS_CONEXION_KEY: "BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=",
  AUTH_SECRET: "clave-de-pruebas-e2e-solo-local-0123456789",
};
