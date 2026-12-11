import assert from "node:assert/strict";
import { test } from "node:test";
import { motivoRechazoGestion } from "./acceso-empresa-reglas";

const actor = { id: "yo", todo: false, permisos: new Set(["ventas.documentos.ver", "ventas.documentos.crear", "config.usuarios.gestionar"]) };
const persona = { id: "otra", esAdminFirma: false, esSuperAdmin: false };

test("puede dar hasta lo que tiene, a otra persona", () => {
  assert.equal(motivoRechazoGestion({ actor, destino: persona, actuales: null, resultantes: ["ventas.documentos.ver"] }), null);
  assert.equal(motivoRechazoGestion({ actor, destino: null, actuales: null, resultantes: ["ventas.documentos.ver", "ventas.documentos.crear"] }), null);
  assert.equal(motivoRechazoGestion({ actor, destino: persona, actuales: ["ventas.documentos.ver"], resultantes: null }), null, "quitarle la empresa");
});

test("no puede dar lo que no tiene", () => {
  assert.match(motivoRechazoGestion({ actor, destino: persona, actuales: null, resultantes: ["compras.documentos.ver"] })!, /no puedes dar permisos/i);
  assert.match(motivoRechazoGestion({ actor, destino: null, actuales: null, resultantes: ["ventas.documentos.anular"] })!, /no puedes dar permisos/i);
});

test("no puede tocar a quien tiene más que él, ni a sí mismo, ni a un administrador de firma", () => {
  assert.match(motivoRechazoGestion({ actor, destino: persona, actuales: ["compras.documentos.ver"], resultantes: null })!, /permisos que tú no tienes/);
  assert.match(motivoRechazoGestion({ actor, destino: { ...persona, id: "yo" }, actuales: null, resultantes: [] })!, /propio acceso/);
  assert.match(motivoRechazoGestion({ actor, destino: { ...persona, esAdminFirma: true }, actuales: null, resultantes: [] })!, /administrador de la firma/);
  assert.match(motivoRechazoGestion({ actor, destino: { ...persona, esSuperAdmin: true }, actuales: null, resultantes: [] })!, /administrador de la firma/);
});

test("el administrador de firma no tiene tope, pero tampoco se toca a sí mismo ni a otros administradores", () => {
  const admin = { id: "yo", todo: true, permisos: new Set<string>() };
  assert.equal(motivoRechazoGestion({ actor: admin, destino: persona, actuales: ["compras.documentos.anular"], resultantes: ["config.empresa.editar"] }), null);
  assert.match(motivoRechazoGestion({ actor: admin, destino: { ...persona, id: "yo" }, actuales: null, resultantes: [] })!, /propio acceso/);
  assert.match(motivoRechazoGestion({ actor: admin, destino: { ...persona, esAdminFirma: true }, actuales: null, resultantes: [] })!, /administrador de la firma/);
});
