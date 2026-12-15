import { expect, test } from "@playwright/test";
import { ingresar, pantalla, verPanel } from "./ayudas";

/** Elige una cuenta de la línea n (1, 2…) escribiendo parte de su nombre y tomando la primera opción. */
async function elegirCuenta(f: ReturnType<typeof pantalla>, linea: number, texto: string) {
  await f.getByRole("button", { name: `Cuenta línea ${linea}` }).click();
  const campo = f.getByRole("textbox", { name: `Cuenta línea ${linea}` });
  await campo.fill(texto);
  await campo.press("Enter");
}

async function llenar(f: ReturnType<typeof pantalla>, linea: number, campo: "debe" | "haber", monto: string) {
  const fila = f.locator("tbody tr").nth(linea - 1);
  await fila.locator("input[type=text]").nth(campo === "debe" ? 0 : 1).fill(monto);
}

test.beforeEach(async ({ page }) => {
  await ingresar(page, "contador");
  await verPanel(page, "/contabilidad/asientos/nuevo");
  await pantalla(page).getByText("Totales").waitFor({ timeout: 40_000 });
});

test("C2: un asiento que no cuadra no se contabiliza; al cuadrar queda contabilizado", async ({ page }) => {
  const f = pantalla(page);
  await elegirCuenta(f, 1, "caja");
  await llenar(f, 1, "debe", "1000");
  await elegirCuenta(f, 2, "capital");
  await llenar(f, 2, "haber", "900");
  await f.getByLabel("Glosa", { exact: true }).first().fill("Prueba e2e");
  const contabilizar = f.getByRole("button", { name: "Contabilizar" });
  await expect(f.getByText("Diferencia")).toBeVisible();
  await expect(contabilizar).toBeDisabled();
  // Al cuadrar los montos ya se puede contabilizar.
  await llenar(f, 2, "haber", "1000");
  await expect(contabilizar).toBeEnabled();
  await contabilizar.click();
  await expect(f.getByText("Contabilizado", { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(f.getByText(/Asiento N° \d+ contabilizado/)).toBeVisible();
});
