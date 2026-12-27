import type { ConfigConsulta, Dimension, Requisitos } from '@appvotar/cripto'

const afuera = new Date().getTimezoneOffset() !== 180
/** Siempre en hora argentina. Lo aclara solo si el dispositivo usa otra. */
export const fecha = (iso: string) => new Date(iso).toLocaleString('es-AR', {
  day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Argentina/Buenos_Aires',
}) + (afuera ? ' (hora argentina)' : '')
export const lugar = (l: { provincia: string; ciudad: string }) => (l.ciudad ? `${l.ciudad} (${l.provincia})` : l.provincia)
export const paraQuien = (r: Requisitos) =>
  `Para personas de ${r.edadMinima} años o más${r.lugares.length ? ` con domicilio en ${r.lugares.map(lugar).join(', ')}` : ', de todo el país'}.`

export const DIMENSION: Record<Dimension, string> = { sexo: 'Sexo', edad: 'Edad', provincia: 'Provincia', ciudad: 'Ciudad' }
export const enumerar = (d: readonly Dimension[]) => d.map((x) => DIMENSION[x].toLowerCase()).join(', ').replace(/, ([^,]+)$/, ' y $1')
/** Lo que la persona tiene que saber antes de votar. */
export const usoDeDatos = ({ dimensiones, minimo }: ConfigConsulta['desagregacion']) =>
  dimensiones.length ? `Después del cierre se publican también resultados por ${enumerar(dimensiones)}, siempre en grupos de ${minimo} personas o más.` : ''
