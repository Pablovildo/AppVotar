// Registro público de personas habilitadas. Lo firma el servicio de identidad cuando la consulta cierra.
import { huella } from './base.ts'
import type { Consulta } from './consulta.ts'
import { firmaValida, mensaje } from './firmas.ts'

/**
 * A cuántas personas habilitó identidad, y un código por cada una que no dice quién es.
 * Sirve para controlar a identidad: si inventa votantes, el número no coincide con las personas que validó.
 */
export type Registro = { readonly consulta: string; readonly personas: readonly string[]; readonly firma: string }

export const codigoDePersona = (huellaConsulta: string, seudonimo: string): string => huella({ consulta: huellaConsulta, persona: seudonimo })
export const mensajeRegistro = (huellaConsulta: string, personas: readonly string[]): Uint8Array =>
  mensaje('registro', huellaConsulta, personas.length, huella(personas))

/** Lanza un error si no lo firmó el servicio de identidad de esta consulta, o si repite personas. */
export function verificarRegistro(consulta: Consulta, r: Registro): void {
  const { personas } = r
  // El orden estricto descarta repetidos y no deja ver el orden de llegada.
  const ordenadas = personas.every((p, i) => /^[0-9a-f]{64}$/.test(p) && (i === 0 || personas[i - 1]! < p))
  if (r.consulta !== consulta.huella || !ordenadas || !firmaValida(consulta.config.habilita, mensajeRegistro(consulta.huella, personas), r.firma))
    throw new Error('El registro de personas habilitadas no es válido')
}

/** Lanza un error si alguno de estos votos es de una persona que no está en el registro. */
export function exigirRegistrados(consulta: Consulta, r: Registro, seudonimos: Iterable<string>): void {
  const personas = new Set(r.personas)
  for (const s of seudonimos)
    if (!personas.has(codigoDePersona(consulta.huella, s))) throw new Error('Hay un voto de alguien que no figura en el registro de personas habilitadas')
}
