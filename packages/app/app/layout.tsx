import type { Metadata } from "next";
import { Figtree, Geist, Geist_Mono } from "next/font/google";
import { Toaster } from "@/components/ui/sonner";
import { cn } from "@/lib/utils";
import { leerColorScheme } from "@/lib/color-scheme";
import { leerUiTheme } from "@/lib/ui-theme";
import { SCRIPT_MODO } from "@/lib/workspace-script";
import { AvisoFirmaPendiente } from "@/components/aviso-firma-pendiente";
import { TeoChat } from "@/components/teo/teo-chat";
import { obtenerSesion } from "@/lib/auth-helpers";
import { SalidaDeMarco } from "@/components/panel/workspace-bridge";
import "./globals.css";

// Geist queda enganchada al token Tailwind `font-sans` (--font-sans).
const fontSans = Geist({
  variable: "--font-sans",
  subsets: ["latin"],
});

// Geist Mono disponible como `font-mono` (--font-mono).
const fontMono = Geist_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
});

// Figtree es la fuente de UI por defecto (todo el texto visible via className en el <body>).
const figtree = Figtree({
  variable: "--font-figtree",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Tesela ERP",
  description: "Administración de firmas y empresas cliente",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [ui, scheme, session] = await Promise.all([leerUiTheme(), leerColorScheme(), obtenerSesion()]);
  return (
    // `suppressHydrationWarning`: SCRIPT_MODO marca el modo de pestañas en <html> antes de hidratar.
    <html lang="es" data-ui={ui} className={cn("h-full", scheme === "dark" && "dark")} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: SCRIPT_MODO }} />
      </head>
      <body
        className={cn(
          fontSans.variable,
          fontMono.variable,
          figtree.className,
          "min-h-full flex flex-col antialiased",
        )}
      >
        {children}
        <SalidaDeMarco />
        <Toaster scheme={scheme} />
        <AvisoFirmaPendiente />
        {session?.user && <TeoChat activo={Boolean(process.env.ANTHROPIC_API_KEY)} />}
      </body>
    </html>
  );
}
