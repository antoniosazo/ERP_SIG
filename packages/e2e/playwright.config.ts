import { defineConfig } from "@playwright/test";
import { ENTORNO_LOCAL } from "./entorno";

const PUERTO = 3100;
export default defineConfig({
  testDir: "./pruebas",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: [["list"]],
  globalSetup: "./preparar.ts",
  use: {
    baseURL: `http://localhost:${PUERTO}`,
    locale: "es-CL",
    timezoneId: "America/Santiago",
    launchOptions: process.env.E2E_CHROME ? { executablePath: process.env.E2E_CHROME } : {},
  },
  webServer: {
    command: `pnpm --filter @erp/app exec next dev -H 127.0.0.1 -p ${PUERTO}`,
    url: `http://localhost:${PUERTO}/login`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: { ...ENTORNO_LOCAL, AUTH_URL: `http://localhost:${PUERTO}`, AUTH_TRUST_HOST: "true" },
  },
});
