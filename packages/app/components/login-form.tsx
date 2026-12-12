"use client";

import { useState, useTransition, type KeyboardEvent, type MouseEvent } from "react";
import { useRouter } from "next/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { Loader2Icon, LockIcon, MailIcon } from "lucide-react";
import { loginSchema } from "@erp/shared";
import { loginAction } from "@/lib/actions/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/** Foco de botones, enlaces y casilla: contorno de 2px separado 2px. */
const focoCls = "focus-visible:ring-0 focus-visible:border-transparent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#007A7A] focus-visible:outline-solid";
const enlaceCls = cn("rounded-sm text-sm text-[#007070] hover:underline", focoCls);

const inputBaseCls = cn(
  "h-12 rounded-[8px] border border-[#84979B] bg-white pl-9 text-[#0F2A2D] dark:bg-white",
  "aria-invalid:border-[#C0392B] aria-invalid:ring-0",
  // Con foco, un solo marco: el borde cambia de color y lo rodea un halo, sin contorno aparte.
  "focus-visible:border-[#007A7A] focus-visible:ring-0 focus-visible:shadow-[0_0_0_3px_rgba(0,122,122,0.2)] aria-invalid:focus-visible:border-[#007A7A]",
  // El autocompletado pinta el fondo con box-shadow: con foco hay que sumar el halo al relleno.
  "[&:-webkit-autofill]:shadow-[inset_0_0_0_1000px_#fff] [&:-webkit-autofill]:[-webkit-text-fill-color:#0F2A2D]",
  "[&:-webkit-autofill:focus-visible]:shadow-[inset_0_0_0_1000px_#fff,0_0_0_3px_rgba(0,122,122,0.2)]",
);

const iconCls = (conError: boolean) =>
  cn("pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2", conError ? "text-[#C0392B]" : "text-[#52666A]");

export function LoginForm() {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [mostrarPassword, setMostrarPassword] = useState(false);
  const [bloqMayus, setBloqMayus] = useState(false);
  // Tras ingresar, el botón sigue deshabilitado hasta que cambia de página (evita un segundo envío).
  const [ingreso, setIngreso] = useState(false);
  const [errorGeneral, setErrorGeneral] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "" },
    mode: "onSubmit",
    reValidateMode: "onChange",
  });

  const onSubmit = handleSubmit((data) => {
    setErrorGeneral(null);
    startTransition(async () => {
      try {
        const result = await loginAction(data);
        if (!result.ok) return setErrorGeneral(result.error);
        setIngreso(true);
        // La raíz decide la página de inicio según el rol (superadmin, admin de firma, resto).
        router.push("/");
        router.refresh();
      } catch {
        setErrorGeneral("No se pudo iniciar sesión. Inténtalo de nuevo.");
      }
    });
  });

  const revisarMayusculas = (e: KeyboardEvent | MouseEvent) => setBloqMayus(e.getModifierState("CapsLock"));
  const campoPassword = register("password");
  const enviando = isPending || ingreso;
  const errores = [errorGeneral, errors.email?.message, errors.password?.message].filter(Boolean);
  const hayErrores = errores.length > 0;

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      {hayErrores && (
        <div id="login-errores" role="alert" className="rounded-[8px] border border-[#C0392B]/40 bg-[#C0392B]/8 px-3 py-2 text-sm text-[#A93226]">
          {errores.map((e) => (
            <p key={e}>{e}</p>
          ))}
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="email">Email</Label>
        <div className="relative">
          <MailIcon className={iconCls(!!errors.email)} />
          <Input
            id="email"
            type="email"
            autoComplete="username"
            autoFocus
            aria-invalid={!!errors.email}
            aria-describedby={errors.email ? "login-errores" : undefined}
            className={inputBaseCls}
            {...register("email")}
          />
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="password">Contraseña</Label>
        <div className="relative">
          <LockIcon className={iconCls(!!errors.password)} />
          <Input
            id="password"
            type={mostrarPassword ? "text" : "password"}
            autoComplete="current-password"
            aria-invalid={!!errors.password}
            aria-describedby={cn(errors.password && "login-errores", bloqMayus && "aviso-mayusculas") || undefined}
            className={cn(inputBaseCls, "pr-20")}
            {...campoPassword}
            onBlur={(e) => {
              setBloqMayus(false);
              void campoPassword.onBlur(e);
            }}
            onKeyDown={revisarMayusculas}
            onKeyUp={revisarMayusculas}
            onClick={revisarMayusculas}
          />
          <button
            type="button"
            onClick={() => setMostrarPassword((v) => !v)}
            aria-label={mostrarPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
            aria-controls="password"
            className={cn("absolute top-1/2 right-2 -translate-y-1/2 px-1.5 py-1 font-medium", enlaceCls)}
          >
            {mostrarPassword ? "Ocultar" : "Mostrar"}
          </button>
        </div>
        {bloqMayus && (
          <p id="aviso-mayusculas" role="status" className="text-[13px] text-[#8A5300]">
            Bloq Mayús está activado
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <label htmlFor="recordarme" className="flex items-center gap-2 text-sm">
          <input id="recordarme" type="checkbox" className={cn("size-4 rounded-[4px] accent-[#007A7A]", focoCls)} />
          Mantener sesión iniciada
        </label>
        <button type="button" onClick={() => toast.info("Pedile a tu Administrador que te genere un nuevo link de acceso.")} className={enlaceCls}>
          ¿Olvidaste tu contraseña?
        </button>
      </div>

      <Button
        type="submit"
        disabled={enviando}
        className={cn("h-13 w-full bg-[#007A7A] font-semibold text-white hover:bg-[#006363] disabled:opacity-80", focoCls)}
      >
        {enviando ? (
          <>
            <Loader2Icon className="size-4 animate-spin" />
            Ingresando…
          </>
        ) : (
          "Iniciar sesión"
        )}
      </Button>

      <p className="text-center text-sm text-[#52666A]">¿No tienes cuenta? Contacta a tu administrador.</p>
    </form>
  );
}
