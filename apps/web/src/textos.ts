import type { Requisitos } from '@appvotar/cripto'

export const fecha = (iso: string) => new Date(iso).toLocaleString('es-AR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
export const lugar = (l: { provincia: string; ciudad: string }) => (l.ciudad ? `${l.ciudad} (${l.provincia})` : l.provincia)
export const paraQuien = (r: Requisitos) =>
  `Para personas de ${r.edadMinima} años o más${r.lugares.length ? ` con domicilio en ${r.lugares.map(lugar).join(', ')}` : ', de todo el país'}.`
