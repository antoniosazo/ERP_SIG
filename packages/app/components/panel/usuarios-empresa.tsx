"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { permisosFaltantes, type Permiso } from "@erp/shared";
import { guardarAccesoEmpresaAction, invitarEnEmpresaAction, quitarAccesoEmpresaAction } from "@/lib/actions/usuarios-empresa";
import { LinkGenerado } from "@/components/link-generado";
import { MatrizPermisos } from "@/components/matriz-permisos";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export type PersonaEmpresa = {
  usuarioId: string;
  nombre: string;
  email: string;
  estado: string;
  esAdminFirma: boolean;
  esSuperAdmin: boolean;
  perfilId: string;
  perfil: string;
  extra: string[];
  quitados: string[];
  permisos: Permiso[];
};

export type PerfilElegible = { id: string; nombre: string; permisos: Permiso[] };

/** Perfil elegido + permisos ajustados a mano: lo que se edita en los dos diálogos. */
function SelectorAcceso({
  perfiles,
  perfilId,
  permisos,
  limite,
  onPerfil,
  onPermisos,
}: {
  perfiles: PerfilElegible[];
  perfilId: string;
  permisos: Permiso[];
  limite: ReadonlySet<string> | undefined;
  onPerfil: (p: PerfilElegible) => void;
  onPermisos: (p: Permiso[]) => void;
}) {
  const perfil = perfiles.find((p) => p.id === perfilId);
  const [ajustar, setAjustar] = useState(() => !!perfil && !mismos(perfil.permisos, permisos));
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <Label>Perfil</Label>
        <Select
          value={perfilId}
          onValueChange={(v) => {
            const p = perfiles.find((x) => x.id === v);
            if (p) onPerfil(p);
          }}
        >
          <SelectTrigger className="w-full sm:w-80">
            <SelectValue placeholder="Elige un perfil" />
          </SelectTrigger>
          <SelectContent>
            {perfiles.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.nombre}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {perfiles.length === 0 && <p className="text-xs text-muted-foreground">No hay perfiles que estén dentro de tus propios permisos.</p>}
      </div>
      {perfil && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={ajustar}
            onChange={(e) => {
              setAjustar(e.target.checked);
              if (!e.target.checked) onPermisos(perfil.permisos);
            }}
          />
          Ajustar permisos sueltos para esta persona (excepciones al perfil)
        </label>
      )}
      {perfil && ajustar && (
        <>
          <p className="text-xs text-muted-foreground">
            En verde lo que se da aparte del perfil; tachado lo que se le quita. Lo que tú no tienes aparece deshabilitado.
          </p>
          <div className="max-h-[50vh] overflow-y-auto pr-1">
            <MatrizPermisos permisos={permisos} onChange={onPermisos} limite={limite} referencia={perfil.permisos} />
          </div>
        </>
      )}
    </div>
  );
}

const mismos = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));

function EditarAcceso({
  empresaId,
  persona,
  perfiles,
  limite,
  onCerrar,
}: {
  empresaId: string;
  persona: PersonaEmpresa;
  perfiles: PerfilElegible[];
  limite: ReadonlySet<string> | undefined;
  onCerrar: () => void;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [perfilId, setPerfilId] = useState(persona.perfilId);
  const [permisos, setPermisos] = useState<Permiso[]>(persona.permisos);
  // El perfil actual se ofrece aunque esté fuera del límite, para poder ver con qué está la persona.
  const opciones = perfiles.some((p) => p.id === persona.perfilId)
    ? perfiles
    : [{ id: persona.perfilId, nombre: persona.perfil, permisos: persona.permisos }, ...perfiles];

  function guardar() {
    startTransition(async () => {
      const r = await guardarAccesoEmpresaAction(empresaId, persona.usuarioId, { perfilId, permisos });
      if (!r.ok) return void toast.error(r.error);
      toast.success("Acceso actualizado: rige de inmediato.");
      onCerrar();
      router.refresh();
    });
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Acceso de {persona.nombre}</DialogTitle>
          <DialogDescription>{persona.email} · solo en esta empresa; sus otras empresas no cambian.</DialogDescription>
        </DialogHeader>
        <SelectorAcceso
          perfiles={opciones}
          perfilId={perfilId}
          permisos={permisos}
          limite={limite}
          onPerfil={(p) => {
            setPerfilId(p.id);
            setPermisos(p.permisos);
          }}
          onPermisos={setPermisos}
        />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCerrar}>
            Cancelar
          </Button>
          <Button type="button" onClick={guardar} disabled={isPending}>
            {isPending ? "Guardando…" : "Guardar acceso"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AgregarPersona({
  empresaId,
  perfiles,
  limite,
  onCerrar,
}: {
  empresaId: string;
  perfiles: PerfilElegible[];
  limite: ReadonlySet<string> | undefined;
  onCerrar: () => void;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [nombre, setNombre] = useState("");
  const [email, setEmail] = useState("");
  const [perfilId, setPerfilId] = useState(perfiles[0]?.id ?? "");
  const [permisos, setPermisos] = useState<Permiso[]>(perfiles[0]?.permisos ?? []);
  const [token, setToken] = useState<string | null>(null);
  const [listo, setListo] = useState<string | null>(null);

  function agregar() {
    startTransition(async () => {
      const r = await invitarEnEmpresaAction(empresaId, { nombre, email, perfilId, permisos });
      if (!r.ok) return void toast.error(r.error);
      router.refresh();
      if (r.token) return setToken(r.token);
      setListo(r.yaTeniaCuenta ? "La persona ya tenía cuenta: puede entrar a esta empresa con su clave de siempre." : "Acceso dado.");
    });
  }

  const terminado = token || listo;
  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Agregar persona a esta empresa</DialogTitle>
          <DialogDescription>
            Si ya trabaja en la firma se le suma esta empresa; si no, se crea su cuenta y obtienes un link de activación para enviárselo.
          </DialogDescription>
        </DialogHeader>
        {terminado ? (
          <div className="space-y-3">
            {token && <LinkGenerado token={token} />}
            {listo && <p className="text-sm">{listo}</p>}
          </div>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="ue-nombre">Nombre</Label>
                <Input id="ue-nombre" value={nombre} maxLength={120} onChange={(e) => setNombre(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="ue-email">Email</Label>
                <Input id="ue-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              </div>
            </div>
            <SelectorAcceso
              perfiles={perfiles}
              perfilId={perfilId}
              permisos={permisos}
              limite={limite}
              onPerfil={(p) => {
                setPerfilId(p.id);
                setPermisos(p.permisos);
              }}
              onPermisos={setPermisos}
            />
          </>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCerrar}>
            {terminado ? "Cerrar" : "Cancelar"}
          </Button>
          {!terminado && (
            <Button type="button" onClick={agregar} disabled={isPending || !perfilId || nombre.trim() === "" || email.trim() === ""}>
              {isPending ? "Agregando…" : "Agregar"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Personas con acceso a la empresa, para quien tiene `config.usuarios.gestionar`. Los administradores
 * de la firma, uno mismo y quien tiene más permisos que uno se muestran sin acciones (el servidor
 * lo vuelve a comprobar).
 */
export function UsuariosEmpresa({
  empresaId,
  yo,
  limite: limiteLista,
  personas,
  perfiles,
}: {
  empresaId: string;
  yo: string;
  /** Permisos de quien gestiona; null = administrador de la firma, sin tope. */
  limite: string[] | null;
  personas: PersonaEmpresa[];
  perfiles: PerfilElegible[];
}) {
  const router = useRouter();
  const limite = useMemo(() => (limiteLista ? new Set(limiteLista) : undefined), [limiteLista]);
  const elegibles = useMemo(() => (limite ? perfiles.filter((p) => permisosFaltantes(p.permisos, limite).length === 0) : perfiles), [perfiles, limite]);
  const [editando, setEditando] = useState<PersonaEmpresa | null>(null);
  const [agregando, setAgregando] = useState(false);
  const [quitando, setQuitando] = useState<PersonaEmpresa | null>(null);

  function bloqueo(p: PersonaEmpresa): string | null {
    if (p.usuarioId === yo) return "Tú";
    if (p.esAdminFirma || p.esSuperAdmin) return "Administra la firma";
    if (limite && permisosFaltantes(p.permisos, limite).length > 0) return "Tiene permisos que tú no tienes";
    return null;
  }

  async function quitar() {
    if (!quitando) return;
    const r = await quitarAccesoEmpresaAction(empresaId, quitando.usuarioId);
    if (!r.ok) return void toast.error(r.error);
    toast.success(`${quitando.nombre} ya no tiene acceso a esta empresa.`);
    setQuitando(null);
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button type="button" onClick={() => setAgregando(true)}>
          + Agregar persona
        </Button>
      </div>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Persona</th>
              <th className="px-3 py-2 font-medium">Perfil</th>
              <th className="px-3 py-2 font-medium">Estado</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {personas.map((p) => {
              const motivo = bloqueo(p);
              const excepciones = p.extra.length + p.quitados.length;
              return (
                <tr key={p.usuarioId}>
                  <td className="px-3 py-2">
                    <div className="font-medium">{p.nombre}</div>
                    <div className="text-xs text-muted-foreground">{p.email}</div>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {p.esAdminFirma || p.esSuperAdmin ? "Administrador de la firma (todo)" : p.perfil}
                      {excepciones > 0 && !p.esAdminFirma && (
                        <Badge variant="outline" title={`${p.extra.length} dados aparte, ${p.quitados.length} quitados`}>
                          {excepciones} {excepciones === 1 ? "ajuste" : "ajustes"}
                        </Badge>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">{p.estado}</td>
                  <td className="px-3 py-2 text-right">
                    {motivo ? (
                      <span className="text-xs text-muted-foreground">{motivo}</span>
                    ) : (
                      <div className="flex justify-end gap-1">
                        <Button type="button" size="sm" variant="outline" onClick={() => setEditando(p)}>
                          Editar acceso
                        </Button>
                        <Button type="button" size="sm" variant="ghost" onClick={() => setQuitando(p)}>
                          Quitar
                        </Button>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
            {personas.length === 0 && (
              <tr>
                <td colSpan={4} className="px-3 py-6 text-center text-muted-foreground">
                  Nadie tiene acceso a esta empresa todavía.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {editando && <EditarAcceso empresaId={empresaId} persona={editando} perfiles={elegibles} limite={limite} onCerrar={() => setEditando(null)} />}
      {agregando && <AgregarPersona empresaId={empresaId} perfiles={elegibles} limite={limite} onCerrar={() => setAgregando(false)} />}
      <ConfirmDialog
        open={!!quitando}
        onOpenChange={(o) => !o && setQuitando(null)}
        title={`¿Quitar a ${quitando?.nombre ?? ""} de esta empresa?`}
        description="Deja de entrar a esta empresa de inmediato. Sigue en la firma y en sus otras empresas."
        confirmLabel="Quitar acceso"
        onConfirm={quitar}
      />
    </div>
  );
}
