"use server";

import { votarConsultaAsistente } from "@erp/db";
import { uuid } from "@erp/shared";
import { requireSession } from "@/lib/auth-helpers";

export async function votarRespuestaTeoAction(consultaId: string, voto: 1 | -1): Promise<{ ok: boolean }> {
  const session = await requireSession();
  if (!uuid.safeParse(consultaId).success || (voto !== 1 && voto !== -1)) return { ok: false };
  return { ok: await votarConsultaAsistente(consultaId, session.user.id, voto) };
}
