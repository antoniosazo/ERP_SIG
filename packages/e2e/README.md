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
- Fuera del plan, `seguridad.spec.ts` cubre permisos por empresa (perfil propio, administrador de empresa, excepciones, invitación y activación) y varias firmas (aislamiento, superadmin, persona en dos firmas); la siembra crea una segunda firma y los usuarios lector, gestor, multi, adminb y superadmin. Casos del plan de pruebas que cubre: A1–A3, B1–B4, C1–C11, I1–I6, J1–J2, N1–N6, P1–P3, K1–K5, L1–L6, M1–M10, D1–D5, E1–E5, F1–F10, G1–G7, H1–H3. L5 y L6 (L6: hoy no existe exportar; la prueba avisará cuando aparezca). La siembra solo abre ejercicios hasta 2027: desde 2028 hay que ampliarla.
