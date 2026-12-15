import { execFileSync } from "node:child_process";
import path from "node:path";

/** Antes de abrir el navegador, siembra una firma nueva en el Postgres local. */
export default function preparar() {
  execFileSync("npx", ["tsx", "sembrar.ts"], { cwd: import.meta.dirname ?? path.dirname(new URL(import.meta.url).pathname), stdio: "inherit" });
}
