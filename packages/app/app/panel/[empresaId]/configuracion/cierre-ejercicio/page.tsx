import { formatearMonto } from "@/lib/formato";
import { anioEnChile } from "@erp/shared";
import Link from "next/link";
import { db, listarPlanCuentasDeEmpresa, obtenerCierreConAsiento, resolverCuentaGeneral, ejerciciosSinSepararPorLibro, obtenerEmpresa, decimalesDeEmpresa } from "@erp/db";
import { AsientoTabla } from "@/components/panel/asiento-tabla";
import { CerrarEjercicioBoton, ReabrirEjercicioBoton } from "@/components/panel/cierre-ejercicio-botones";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TypographyHeading } from "@/components/ui/typography";
import { exigirVerRuta } from "@/lib/auth-helpers";
import { AvisoRecierre } from "@/components/panel/aviso-recierre";

export const dynamic = "force-dynamic";


export default async function CierreEjercicioPage({
  params,
  searchParams,
}: {
  params: Promise<{ empresaId: string }>;
  searchParams: Promise<{ anio?: string }>;
}) {
  const { empresaId } = await params;
  await exigirVerRuta(empresaId, "/configuracion/cierre-ejercicio");
  const sp = await searchParams;
  const anio = Number.isInteger(Number(sp.anio)) && sp.anio ? Number(sp.anio) : anioEnChile();

  const [estado, plan, cuentaSugeridaId] = await Promise.all([
    obtenerCierreConAsiento(empresaId, anio),
    listarPlanCuentasDeEmpresa(empresaId),
    resolverCuentaGeneral(db, empresaId, "general", "resultado_ejercicio"),
  ]);
  const cuentasPatrimonio = plan
    .filter((c) => c.nivelImputable && c.activa && c.clase === "Patrimonio")
    .map((c) => ({ id: c.id, label: `${c.codigoCuenta} — ${c.nombreCuenta}` }));

  const { funcional: decimales } = await decimalesDeEmpresa(db, empresaId);
  const fmt = (n: number) => formatearMonto(n, decimales);
  const cerrado = estado.cierre?.estado === "contabilizado";
  // Los libros se muestran solo cuando hay algo que no vale para ambos.
  const porLibro = estado.lineas.some((l) => l.libro !== "Ambos");
  const aplicaIfrs = !!(await obtenerEmpresa(empresaId))?.aplicaIfrs;
  const porRecerrar = aplicaIfrs ? await ejerciciosSinSepararPorLibro(empresaId) : [];
  // En un cierre antiguo lo guardado junta los dos libros: no se presenta como el tributario.
  const difiereIfrs = aplicaIfrs && !porRecerrar.includes(anio) && estado.resultadoIfrs !== estado.resultado;
  const titulo = (base: string, libro: string) => (libro === "Ambos" ? base : `${base} · libro ${libro}`);
  const cuentaResultado = estado.cierre ? plan.find((c) => c.id === estado.cierre!.cuentaResultadoId) : undefined;

  return (
    <>
      <TypographyHeading
        title="Cierre de ejercicio"
        description="Deja en cero las cuentas de Ingresos y Costos y Gastos del año y traspasa el resultado a Patrimonio. Solo Administrador. Requiere que el año haya terminado, los 12 meses bloqueados y el ejercicio anterior ya cerrado. Un año sin movimientos de resultado se cierra sin asiento."
      />

      <AvisoRecierre anios={porRecerrar} />
      <form method="get" className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <label htmlFor="anio" className="text-xs text-muted-foreground">
            Año
          </label>
          <Input id="anio" name="anio" type="number" defaultValue={anio} className="h-8 w-28" />
        </div>
        <Button type="submit" size="sm" variant="outline">
          Ver
        </Button>
        <div className="ml-auto flex gap-1 text-xs">
          <Button asChild size="sm" variant="ghost">
            <Link href={`/panel/${empresaId}/configuracion/determinacion-cuentas`}>
              Configurar cuenta de resultado por defecto
            </Link>
          </Button>
        </div>
      </form>

      {cerrado ? (
        <div className="flex flex-wrap items-center gap-3">
          <Badge>Cerrado</Badge>
          <span className="text-sm text-muted-foreground">
            {estado.cierre!.asientoId
              ? `Resultado ${fmt(estado.cierre!.montoResultado)} → ${cuentaResultado?.codigoCuenta} ${cuentaResultado?.nombreCuenta}`
              : "Sin movimientos de resultado: se cerró sin asiento."}
            {difiereIfrs && ` (libro tributario; en IFRS el resultado es ${fmt(estado.resultadoIfrs)})`}
          </span>
          <ReabrirEjercicioBoton empresaId={empresaId} anio={anio} />
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <Badge variant="secondary">No cerrado</Badge>
          {estado.cierre?.estado === "anulado" && (
            <span className="text-sm text-muted-foreground">
              Se reabrió el {estado.cierre.fechaReapertura} (motivo: {estado.cierre.motivoReapertura})
            </span>
          )}
        </div>
      )}

      {estado.bloqueos.length > 0 && (
        <Card>
          <CardContent className="space-y-1 pt-6 text-sm">
            <p className="font-medium">No se puede cerrar todavía:</p>
            <ul className="list-inside list-disc text-muted-foreground">
              {estado.bloqueos.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardContent className="pt-6">
            <div className="text-xs text-muted-foreground">Ingresos {anio}</div>
            <div className="text-lg font-semibold tabular-nums">{fmt(estado.totalIngresos)}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="text-xs text-muted-foreground">Costos y gastos {anio}</div>
            <div className="text-lg font-semibold tabular-nums">{fmt(estado.totalGastos)}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="text-xs text-muted-foreground">
              {estado.resultado >= 0 ? "Utilidad" : "Pérdida"} del ejercicio
            </div>
            <div className={`text-lg font-semibold tabular-nums ${estado.resultado < 0 ? "text-destructive" : ""}`}>
              {fmt(Math.abs(estado.resultado))}
            </div>
          </CardContent>
        </Card>
      </div>

      {!cerrado && difiereIfrs && (
        <p className="text-sm text-muted-foreground">
          Las cifras son del libro tributario. En IFRS el resultado es {fmt(estado.resultadoIfrs)}. Cada libro se cierra con su propio asiento.
        </p>
      )}

      {estado.lineas.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{cerrado ? "Cuentas que se dejaron en cero" : "Cuentas que se dejarían en cero"}</CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-24">Código</TableHead>
                  <TableHead>Cuenta</TableHead>
                  <TableHead>Clase</TableHead>
                  {porLibro && <TableHead>Libro</TableHead>}
                  <TableHead className="text-right">Saldo del año</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {estado.lineas.map((l) => (
                  <TableRow key={`${l.cuentaId}-${l.libro}`}>
                    <TableCell className="font-mono text-muted-foreground">{l.codigo}</TableCell>
                    <TableCell>{l.nombre}</TableCell>
                    <TableCell className="text-muted-foreground">{l.clase}</TableCell>
                    {porLibro && <TableCell className="text-muted-foreground">{l.libro}</TableCell>}
                    <TableCell className="text-right tabular-nums">{fmt(l.saldo)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {!cerrado && estado.bloqueos.length === 0 && estado.lineas.length === 0 && (
        <p className="text-sm text-muted-foreground">Sin saldos de resultado en {anio}: el cierre no genera asiento, solo deja el año cerrado.</p>
      )}

      {!cerrado && estado.bloqueos.length === 0 && (
        <CerrarEjercicioBoton
          sinMovimientos={estado.lineas.length === 0}
          empresaId={empresaId}
          anio={anio}
          cuentas={cuentasPatrimonio}
          cuentaSugeridaId={cuentaSugeridaId}
        />
      )}

      {estado.asientos.map((a) => (
        <AsientoTabla key={a.asientoId} decimales={decimales} empresaId={empresaId} a={a} titulo={titulo("Asiento de cierre", a.libro)} />
      ))}
      {estado.reversas.map((a) => (
        <AsientoTabla key={a.asientoId} decimales={decimales} empresaId={empresaId} a={a} titulo={titulo("Asiento de reapertura (reversa)", a.libro)} />
      ))}
    </>
  );
}
