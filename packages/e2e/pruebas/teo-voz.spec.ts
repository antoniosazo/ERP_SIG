import { expect, test, type Page } from "@playwright/test";
import { ingresar, verPanel } from "./ayudas";

// La voz de Teo usa el reconocimiento y la síntesis del navegador, que aquí se reemplazan por dobles:
// el dictado entrega lo que haya en `__dicho` y la síntesis anota en `__hablado` lo que "leería".
// Las respuestas de Teo también son simuladas: la API real nunca se llama desde las pruebas.
declare global {
  interface Window {
    __dicho: string[];
    __hablado: string[];
    __escuchas: number;
  }
}

const RESPUESTA = "Hola. Ve a Compras › Facturas.\nListo.";

async function preparar(page: Page, dicho: string[]) {
  await page.addInitScript((frases) => {
    window.__dicho = [...frases];
    window.__hablado = [];
    window.__escuchas = 0;
    class Reconocimiento {
      lang = "";
      continuous = false;
      interimResults = false;
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      abortado = false;
      start() {
        window.__escuchas++;
        setTimeout(() => {
          if (this.abortado) return;
          const texto = window.__dicho.shift();
          if (texto === undefined) this.onerror?.({ error: "no-speech" });
          else {
            const alternativa = Object.assign([{ transcript: texto }], { isFinal: true });
            this.onresult?.({ results: [alternativa] });
          }
          this.onend?.();
        }, 60);
      }
      stop() {}
      abort() {
        this.abortado = true;
      }
    }
    Object.defineProperty(window, "webkitSpeechRecognition", { value: Reconocimiento, configurable: true });
    Object.defineProperty(window, "SpeechRecognition", { value: Reconocimiento, configurable: true });
    const sintesis = {
      speak(u: SpeechSynthesisUtterance) {
        window.__hablado.push(u.text);
        setTimeout(() => u.onend?.(new Event("end") as SpeechSynthesisEvent), 15);
      },
      cancel() {},
      getVoices: () => [] as SpeechSynthesisVoice[],
    };
    Object.defineProperty(window, "speechSynthesis", { value: sintesis, configurable: true });
  }, dicho);
}

/** Simula las respuestas de Teo y guarda lo que se le envía. */
async function simularTeo(page: Page) {
  const enviados: { mensajes: { rol: string; texto: string }[] }[] = [];
  await page.route("**/api/asistente/**", async (route) => {
    enviados.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, headers: { "content-type": "text/plain; charset=utf-8", "x-consulta-id": "11111111-1111-4111-8111-111111111111" }, body: RESPUESTA });
  });
  return enviados;
}

async function abrirTeo(page: Page) {
  await ingresar(page, "contador");
  await verPanel(page);
  // El búho flota con una animación continua: Playwright nunca lo ve «estable».
  await page.getByRole("button", { name: "Abrir el chat de Teo" }).click({ timeout: 40_000, force: true });
  await expect(page.getByLabel("Tu pregunta")).toBeEnabled({ timeout: 20_000 });
}

test("Teo escucha la pregunta con el micrófono y lee la respuesta en voz alta, frase por frase", async ({ page }) => {
  await preparar(page, ["¿Cómo anulo una factura?"]);
  const enviados = await simularTeo(page);
  await abrirTeo(page);

  await page.getByRole("button", { name: "Leer las respuestas en voz alta" }).click();
  await page.getByRole("button", { name: "Hablarle a Teo" }).click();
  await expect(page.getByLabel("Tu pregunta")).toHaveValue("¿Cómo anulo una factura?");
  // Dictar no envía: la persona confirma con Enviar.
  expect(enviados).toHaveLength(0);
  await page.getByRole("button", { name: "Enviar" }).click();

  await expect(page.getByText("Ve a Compras › Facturas.")).toBeVisible({ timeout: 20_000 });
  // Lo escrito se muestra tal cual; lo que se lee no lleva la flecha del menú.
  await expect.poll(() => page.evaluate(() => window.__hablado)).toEqual(["Hola.", "Ve a Compras, Facturas.", "Listo."]);
  expect(enviados[0]!.mensajes.at(-1)!.texto).toBe("¿Cómo anulo una factura?");
});

test("En una conversación Teo contesta, habla y vuelve a escuchar; sin respuesta del usuario, termina", async ({ page }) => {
  await preparar(page, ["Primera pregunta", "Segunda pregunta"]);
  const enviados = await simularTeo(page);
  await abrirTeo(page);

  const conversar = page.getByRole("button", { name: "Conversar con Teo por voz" });
  await conversar.click();
  await expect(conversar).toHaveAttribute("aria-pressed", "true");
  // Cada pregunta se envía sola; la segunda lleva la primera conversación como contexto.
  await expect.poll(() => enviados.length, { timeout: 20_000 }).toBe(2);
  expect(enviados[0]!.mensajes.map((m) => m.texto)).toEqual(["Primera pregunta"]);
  expect(enviados[1]!.mensajes.map((m) => m.texto)).toEqual(["Primera pregunta", RESPUESTA, "Segunda pregunta"]);
  // Tras la segunda respuesta vuelve a escuchar, no oye nada y se desactiva el modo conversación.
  await expect(conversar).toHaveAttribute("aria-pressed", "false", { timeout: 20_000 });
  expect(await page.evaluate(() => window.__escuchas)).toBe(3);
  expect(await page.evaluate(() => window.__hablado)).toHaveLength(6);
});

test("Cerrar el panel corta la conversación por voz", async ({ page }) => {
  await preparar(page, ["Una pregunta", "Otra más"]);
  await simularTeo(page);
  await abrirTeo(page);
  await page.getByRole("button", { name: "Conversar con Teo por voz" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Tu pregunta")).toHaveCount(0);
  const escuchas = await page.evaluate(() => window.__escuchas);
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => window.__escuchas)).toBe(escuchas);
  await page.getByRole("button", { name: "Abrir el chat de Teo" }).click({ force: true });
  await expect(page.getByRole("button", { name: "Conversar con Teo por voz" })).toHaveAttribute("aria-pressed", "false");
});
