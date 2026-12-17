/** Variables que fuerzan el Postgres local: nada de las pruebas toca Neon ni producción. */
export const ENTORNO_LOCAL = {
  FIRMAS_PROVEEDOR: "servidor",
  PLATAFORMA_DATABASE_URL: "postgres://postgres:postgres@localhost:54320/erp_plataforma",
  FIRMAS_DATABASE_URL: "postgres://postgres:postgres@localhost:54320/postgres",
  // Claves de juguete, solo para estas pruebas: no son las de ningún ambiente real.
  FIRMAS_CONEXION_KEY: "BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=",
  // Hace que Teo se muestre activo; en las pruebas sus respuestas son simuladas y nunca se llama a la API real.
  ANTHROPIC_API_KEY: "clave-falsa-solo-para-pruebas-e2e",
  // Clave de juguete para cifrar las credenciales del SII que se guardan en estas pruebas.
  SII_ENCRYPTION_KEY: "CAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg=",
  AUTH_SECRET: "clave-de-pruebas-e2e-solo-local-0123456789",
};
