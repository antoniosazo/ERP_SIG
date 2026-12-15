# Pruebas de pantalla (Playwright)

Prueban la app real en un navegador contra el **Postgres local** (nunca Neon ni producción:
`entorno.ts` fija las URLs a localhost y la siembra se niega a correr si no apuntan ahí).

```
pnpm db:local start                       # Postgres local (puerto 54320)
E2E_CHROME=/usr/bin/google-chrome pnpm --filter @erp/e2e test
```

- `E2E_CHROME` es opcional: ruta de un Chrome ya instalado. Sin ella usa el que baja Playwright
  (`pnpm --filter @erp/e2e exec playwright install chromium`).
- Cada corrida siembra una firma nueva (`sembrar.ts`): administrador, contador y asistente, y una
  empresa con ejercicios 2025–2027 desbloqueados. Las firmas de pruebas anteriores quedan en el
  Postgres local; si molestan, borra la base local con `pnpm db:local`.
- Arranca su propio `next dev` en 127.0.0.1:3100 (no puede haber otro `next dev` de este mismo
  checkout corriendo a la vez).
- Las pantallas del panel viven dentro de un iframe por pestaña: usa `pantalla(page)` de `ayudas.ts`.
- Casos del plan de pruebas que cubre: A1–A3, B1–B4, C1–C10 salvo C11, I1–I6, K1–K4, L1–L4, M1–M10, D1–D5, E1–E5, F1–F10, G1–G7, H1–H3. Sin cubrir: J (importaciones), N (carga inicial), P (moneda extranjera), K5, L5, L6, C11. La siembra solo abre ejercicios hasta 2027: desde 2028 hay que ampliarla.
