import Image from "next/image";

export const TEO_ESTADOS = ["reposo", "pensando", "listo", "revisar"] as const;
export type TeoEstado = (typeof TEO_ESTADOS)[number];

const DESCRIPCION: Record<TeoEstado, string> = {
  reposo: "Teo, el asistente, en reposo",
  pensando: "Teo está pensando",
  listo: "Teo tiene la respuesta lista",
  revisar: "Teo encontró algo que revisar",
};

/** El búho asistente de Tesela. Los dibujos están en `public/teo/`. */
export function TeoAvatar({
  estado = "reposo",
  tamaño = 40,
  className,
}: {
  estado?: TeoEstado;
  tamaño?: number;
  className?: string;
}) {
  return (
    <Image
      src={`/teo/teo-${estado}.svg`}
      alt={DESCRIPCION[estado]}
      width={tamaño}
      height={tamaño}
      unoptimized
      className={className}
    />
  );
}
