/** El asistente no atiende de 00:00 a 06:59, hora de Chile. */
export const HORA_APERTURA = 7;

const horaChile = new Intl.DateTimeFormat("en-US", { timeZone: "America/Santiago", hour: "numeric", hourCycle: "h23" });

export const fueraDeHorario = (ahora: Date) => Number(horaChile.format(ahora)) < HORA_APERTURA;
