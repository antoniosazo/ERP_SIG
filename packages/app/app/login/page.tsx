import Image from "next/image";
import { redirect } from "next/navigation";
import { obtenerSesion } from "@/lib/auth-helpers";
import { LoginForm } from "@/components/login-form";
import { rutaInicial } from "@/lib/inicio";

export default async function LoginPage() {
  const session = await obtenerSesion();
  if (session?.user) redirect(rutaInicial(session.user));

  return (
    <div className="flex min-h-dvh flex-col bg-white text-[#0F2A2D] md:flex-row">
      {/* Panel de marca: en móvil es un encabezado con solo el logo y el nombre. */}
      <div className="flex shrink-0 items-center justify-center gap-3 bg-[#113C3F] px-4 py-4 text-center md:w-[45%] md:flex-col md:gap-6 md:px-12">
        <Image src="/login.png" alt="" width={140} height={140} priority className="size-10 md:size-35" />
        <div>
          <p className="font-heading text-2xl font-extrabold tracking-tight text-white md:text-4xl">
            Tesela <span className="text-[#4DD9D9]">ERP</span>
          </p>
          <p className="mt-3 hidden max-w-sm text-[14px] tracking-wide text-[#D3E5E6] md:block">
            Gestión contable clara y a la medida para firmas que llevan la contabilidad de sus
            clientes.
          </p>
        </div>
      </div>

      {/* Formulario */}
      <main className="flex flex-1 flex-col px-4 py-6">
        <div className="flex flex-1 items-center justify-center py-6">
          <div className="flex w-full max-w-[400px] flex-col gap-5">
            <div className="text-center md:text-left">
              <h1 className="text-[24px] font-semibold">Iniciar sesión</h1>
              <p className="mt-1 text-[14px] text-[#52666A]">Ingresa con tu cuenta de Tesela</p>
            </div>

            <LoginForm />
          </div>
        </div>

        <p className="text-center text-[12px] text-[#52666A]">
          © 2026 Tesela · v1.0 ·{" "}
          <button
            type="button"
            className="rounded-sm text-[#007070] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#007A7A] focus-visible:outline-solid"
          >
            Soporte
          </button>
        </p>
      </main>
    </div>
  );
}
