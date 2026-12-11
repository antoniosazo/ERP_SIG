import { sql } from "drizzle-orm";
import { pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { idColumn, timestampsColumns } from "./columns.helpers";
import { rolEnum } from "./enums";
import { empresas } from "./empresas";
import { usuarios } from "./usuarios";
import { perfiles } from "./perfiles";

/** 3.5 — Relación N:N: a qué empresas cliente accede cada usuario y con qué perfil en cada una. */
export const usuarioEmpresa = pgTable(
  "usuario_empresa",
  {
    id: idColumn(),
    usuarioId: uuid("usuario_id")
      .notNull()
      .references(() => usuarios.id, { onDelete: "cascade" }),
    empresaId: uuid("empresa_id")
      .notNull()
      .references(() => empresas.id, { onDelete: "cascade" }),
    /** Perfil de permisos en esta empresa: define qué puede hacer (ver `perfiles`). */
    perfilId: uuid("perfil_id")
      .notNull()
      .references(() => perfiles.id, { onDelete: "restrict" }),
    /**
     * Rol de antes de los perfiles. Solo informativo: se guarda el del perfil base asignado y queda
     * vacío con un perfil propio. Los controles usan el perfil.
     */
    rol: rolEnum("rol"),
    /**
     * Excepciones a su perfil en esta empresa: permisos que se le dan aparte y que se le quitan.
     * Se guardan solo las diferencias; lo efectivo lo calcula `permisosEfectivos` (@erp/shared).
     */
    permisosExtra: text("permisos_extra").array().notNull().default(sql`'{}'::text[]`),
    permisosQuitados: text("permisos_quitados").array().notNull().default(sql`'{}'::text[]`),
    ...timestampsColumns,
  },
  (t) => [uniqueIndex("usuario_empresa_usuario_empresa_unique").on(t.usuarioId, t.empresaId)],
);
