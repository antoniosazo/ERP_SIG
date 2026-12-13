import assert from "node:assert/strict";
import { createServer } from "node:http";
import { describe, test } from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import { detalleDelSistema, INSTRUCCIONES } from "./asistente/conocimiento";
import { leerMensajes, limpiarError, nombreDePantalla, pantallasVisibles, sinCifras } from "./asistente/contexto";
import { herramientasPara } from "./asistente/herramientas";
import { GUIAS, textoDeGuia } from "./guias/texto";
import { fueraDeHorario } from "./asistente/horario";
import { responder } from "./asistente/responder";

const EMPRESA = "11111111-1111-4111-8111-111111111111";
const MENU = [
  { label: "Compras", items: [{ href: "/compras/facturas", label: "Facturas" }] },
  { label: "Administración", subgrupos: [{ label: "Contabilidad", items: [{ href: "/configuracion/determinacion-cuentas", label: "Reglas de imputación" }] }] },
];

type Pedido = {
  model: string;
  fallbacks: string;
  messages: { content: { content: string; is_error: boolean }[] }[];
};

/** API de mentira: responde con los turnos dados, en el formato de streaming, y guarda lo pedido. */
async function apiFalsa(turnos: { bloques: object[]; fin: string }[]) {
  const pedidos: Pedido[] = [];
  const servidor = createServer((req, res) => {
    let cuerpo = "";
    req.on("data", (c) => (cuerpo += c));
    req.on("end", () => {
      pedidos.push(JSON.parse(cuerpo));
      const turno = turnos[pedidos.length - 1]!;
      res.writeHead(200, { "content-type": "text/event-stream" });
      const enviar = (tipo: string, datos: object) => res.write(`event: ${tipo}\ndata: ${JSON.stringify({ type: tipo, ...datos })}\n\n`);
      enviar("message_start", { message: { id: "m", type: "message", role: "assistant", model: "x", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
      turno.bloques.forEach((bloque, index) => {
        const b = bloque as { type: string; text?: string };
        if (b.type === "text") {
          enviar("content_block_start", { index, content_block: { type: "text", text: "" } });
          enviar("content_block_delta", { index, delta: { type: "text_delta", text: b.text } });
        } else {
          enviar("content_block_start", { index, content_block: { ...b, input: {} } });
        }
        enviar("content_block_stop", { index });
      });
      enviar("message_delta", { delta: { stop_reason: turno.fin, stop_sequence: null }, usage: { output_tokens: 1 } });
      enviar("message_stop", {});
      res.end();
    });
  });
  await new Promise<void>((ok) => servidor.listen(0, ok));
  const puerto = (servidor.address() as { port: number }).port;
  return { pedidos, cerrar: () => servidor.close(), cliente: new Anthropic({ apiKey: "prueba", baseURL: `http://localhost:${puerto}`, maxRetries: 0 }) };
}

describe("asistente", () => {
  test("solo ofrece las pantallas permitidas y no envía la URL", () => {
    const sinPermisos = pantallasVisibles(MENU, new Set());
    assert.deepEqual(sinPermisos, []);
    const todas = pantallasVisibles(MENU, new Set(["compras.documentos.ver", "contabilidad.determinacion.ver"]));
    const base = `/panel/${EMPRESA}`;
    assert.equal(nombreDePantalla(`${base}/compras/facturas`, EMPRESA, todas), "Compras › Facturas");
    assert.equal(nombreDePantalla(`${base}/compras/documentos/abc`, EMPRESA, todas), "Compras › un documento");
    assert.equal(nombreDePantalla("/panel/otra/compras/facturas", EMPRESA, todas), "desconocida");
  });

  test("valida el historial que manda el navegador", () => {
    assert.equal(leerMensajes([]), null);
    assert.equal(leerMensajes([{ rol: "system", texto: "x" }]), null);
    assert.equal(leerMensajes([{ rol: "asistente", texto: "x" }]), null);
    assert.equal(leerMensajes([{ rol: "usuario", texto: "a".repeat(5000) }])![0]!.texto.length, 2000);
  });

  test("no deja salir consultas de base de datos en los errores", () => {
    assert.equal(limpiarError("Failed query: select 1\nparams: 76000000-0"), "Error técnico al procesar el documento.");
  });

  test("ejecuta solo las consultas ofrecidas y devuelve el resultado al modelo", async () => {
    const api = await apiFalsa([
      { bloques: [{ type: "tool_use", id: "t1", name: "ver_periodos" }, { type: "tool_use", id: "t2", name: "otra" }], fin: "tool_use" },
      { bloques: [{ type: "text", text: "El período está bloqueado." }], fin: "end_turn" },
    ]);
    let texto = "";
    await responder({
      instrucciones: "i",
      mensajes: [{ rol: "usuario", texto: "¿por qué?" }],
      pantalla: "Compras › Facturas",
      pantallas: ["Compras › Facturas"],
      herramientas: [{ nombre: "ver_periodos", descripcion: "d", consultar: async () => "2026-12: Bloqueado" }],
      escribir: (t) => (texto += t),
      cliente: api.cliente,
    });
    api.cerrar();
    assert.equal(texto.trim(), "El período está bloqueado.");
    assert.equal(api.pedidos[0]!.model, "claude-opus-5-5");
    assert.equal(api.pedidos[0]!.fallbacks, "default");
    assert.deepEqual(
      api.pedidos[1]!.messages.at(-1)!.content.map((r) => [r.content, r.is_error]),
      [["2026-12: Bloqueado", false], ["No disponible.", true]],
    );
  });

  test("si el modelo se niega, lo dice", async () => {
    const api = await apiFalsa([{ bloques: [], fin: "refusal" }]);
    let texto = "";
    await responder({ instrucciones: "i", mensajes: [{ rol: "usuario", texto: "x" }], pantalla: "Resumen", pantallas: [], herramientas: [], escribir: (t) => (texto += t), cliente: api.cliente });
    api.cerrar();
    assert.match(texto, /No puedo ayudar/);
  });
});

describe("horario del asistente", () => {
  const fuera = (iso: string) => fueraDeHorario(new Date(iso));

  test("cerrado de 00:00 a 06:59 de Chile", () => {
    // Junio: UTC-4.
    assert.equal(fuera("2026-06-09T03:59:00Z"), false); // 23:59
    assert.equal(fuera("2026-06-09T04:00:00Z"), true); // 00:00
    assert.equal(fuera("2026-06-09T10:59:00Z"), true); // 06:59
    assert.equal(fuera("2026-06-09T11:00:00Z"), false); // 07:00
  });

  test("respeta el horario de verano", () => {
    // Diciembre: UTC-3.
    assert.equal(fuera("2026-12-09T09:59:00Z"), true); // 06:59
    assert.equal(fuera("2026-12-09T10:00:00Z"), false); // 07:00
  });
});

describe("lo que Teo cuenta del sistema", () => {
  test("el detalle técnico es solo para el superadministrador", () => {
    for (const tecnico of ["Next.js", "Drizzle", "Vercel", "Neon"]) {
      assert.ok(detalleDelSistema(true).includes(tecnico));
      assert.ok(!detalleDelSistema(false).includes(tecnico));
      assert.ok(!INSTRUCCIONES.includes(tecnico));
    }
  });
});

describe("guías que Teo puede leer", () => {
  test("cada una tiene sus pasos y preguntas, sin rutas internas", () => {
    for (const guia of GUIAS) {
      const texto = textoDeGuia(guia.contenido);
      assert.match(texto, /## Pasos/);
      assert.match(texto, /## Preguntas frecuentes/);
      assert.ok(texto.length > 2000, `${guia.id} quedó muy corta`);
      assert.doesNotMatch(texto, /\[object|\/panel\/|^\/(activos|contabilidad|tesoreria|configuracion)/m);
    }
  });
});

test("los errores de la bandeja se entregan a Teo sin montos", () => {
  assert.equal(sinCifras("El total calculado (1190) difiere del total del DTE (1.200); revisa el borrador."), "El total calculado (…) difiere del total del DTE (…); revisa el borrador.");
  assert.equal(sinCifras("El total calculado ($1.234.567) difiere del total del DTE ($5)."), "El total calculado (…) difiere del total del DTE (…).");
  assert.equal(sinCifras("El periodo 2026-03 está bloqueado para compras."), "El periodo 2026-03 está bloqueado para compras.");
});

test("los errores de la bandeja SII piden el permiso de la bandeja", () => {
  const nombres = (permisos: string[]) => herramientasPara(new Set(permisos)).map((h) => h.nombre).filter((n) => n.includes("bandeja"));
  assert.deepEqual(nombres(["compras.documentos.ver", "ventas.documentos.ver"]), []);
  assert.deepEqual(nombres(["integraciones.sii-bandeja.ver"]), ["ver_errores_bandeja_compras", "ver_errores_bandeja_ventas"]);
});
