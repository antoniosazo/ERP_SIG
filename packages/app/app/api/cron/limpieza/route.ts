import { borrarConsultasAntiguas } from "@erp/db";
import { rechazarCron } from "@/lib/cron";

export const dynamic = "force-dynamic";

/** Tarea diaria (ver `vercel.json`): borra las consultas a Teo que cumplieron su plazo. */
export async function GET(request: Request) {
  const rechazo = rechazarCron(request);
  if (rechazo) return rechazo;
  return Response.json({ consultasBorradas: await borrarConsultasAntiguas() });
}
