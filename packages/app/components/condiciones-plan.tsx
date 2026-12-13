import { LIMITES_PLAN, LIMITE_CONSULTAS_DIA, LIMITE_CONSULTAS_SEMANA, nombreDePlan, type PLAN_CONTRATADO } from "@erp/shared";

/** Lo que incluye un plan y, si se entrega el consumo de la firma, cuánto lleva usado. */
export function CondicionesPlan({
  plan,
  uso,
}: {
  plan: (typeof PLAN_CONTRATADO)[number];
  uso?: { empresas: number; consultasTeoMes: number };
}) {
  const limites = LIMITES_PLAN[plan];
  const filas = [
    ["Empresas", uso ? `${uso.empresas} de ${limites.empresas}` : `Hasta ${limites.empresas}`],
    ["Consultas a Teo al mes, toda la firma", uso ? `${uso.consultasTeoMes} de ${limites.consultasTeoMes}` : `Hasta ${limites.consultasTeoMes}`],
    ["Consultas a Teo por persona", `${LIMITE_CONSULTAS_DIA} al día y ${LIMITE_CONSULTAS_SEMANA} a la semana`],
  ];

  return (
    <div className="rounded-lg border p-4 text-sm">
      <p className="mb-2 font-medium">Condiciones del plan {nombreDePlan(plan)}</p>
      <dl className="space-y-1">
        {filas.map(([nombre, valor]) => (
          <div key={nombre} className="flex flex-wrap justify-between gap-x-4">
            <dt className="text-muted-foreground">{nombre}</dt>
            <dd className="tabular-nums">{valor}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
