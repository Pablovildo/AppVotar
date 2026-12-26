import { huella } from './base.ts'
import type { AporteClave } from './claves.ts'
import { claveConjunta } from './claves.ts'

export const EN_BLANCO = 'Voto en blanco'

export type Pregunta = { readonly id: string; readonly texto: string; readonly opciones: readonly string[] }

export type ConfigConsulta = {
  readonly id: string
  readonly titulo: string
  readonly descripcion: string
  readonly organizador: string
  readonly preguntas: readonly Pregunta[]
  readonly tamanioBloque: number
  readonly custodios: number
  readonly umbral: number
}

/** Consulta ya congelada: su huella cambia si se modifica cualquier dato. */
export type Consulta = {
  readonly config: ConfigConsulta
  readonly aportes: readonly AporteClave[]
  readonly clavePublica: string
  readonly huella: string
}

const enteroPositivo = (n: number) => Number.isSafeInteger(n) && n > 0

export function validarUmbral(custodios: number, umbral: number): void {
  if (!enteroPositivo(custodios) || !enteroPositivo(umbral) || custodios < 3 || umbral < 2 || umbral > custodios)
    throw new Error('Hacen falta al menos 3 custodios y un umbral de 2 o más')
  // Con mayoría estricta, dos grupos cualesquiera de custodios comparten a alguien.
  // Sin eso, un grupo podría abrir un bloque y otro el mismo bloque más un voto,
  // y la resta revelaría ese voto.
  if (umbral * 2 <= custodios) throw new Error('El umbral debe ser más de la mitad de los custodios')
}

export const PISO_VOTOS = 50

export function validarConfig(c: ConfigConsulta): void {
  validarUmbral(c.custodios, c.umbral)
  if (!enteroPositivo(c.tamanioBloque) || c.tamanioBloque < PISO_VOTOS)
    throw new Error(`El bloque no puede tener menos de ${PISO_VOTOS} votos`)
  if (!c.id || c.preguntas.length === 0) throw new Error('La consulta necesita id y al menos una pregunta')
  if (new Set(c.preguntas.map((p) => p.id)).size !== c.preguntas.length) throw new Error('Preguntas repetidas')
  for (const p of c.preguntas) {
    if (!p.id || new Set(p.opciones).size !== p.opciones.length || p.opciones.length < 2)
      throw new Error('Cada pregunta necesita id y opciones distintas')
    if (p.opciones.filter((o) => o === EN_BLANCO).length !== 1)
      throw new Error('Cada pregunta debe incluir el voto en blanco')
  }
}

/** Congela la configuración junto con la clave generada por los custodios. */
export async function congelarConsulta(config: ConfigConsulta, aportes: readonly AporteClave[]): Promise<Consulta> {
  validarConfig(config)
  const clavePublica = await claveConjunta(config.id, config.custodios, config.umbral, aportes)
  const datos = structuredClone({ config, aportes, clavePublica })
  return Object.freeze({ ...datos, huella: huella(datos) })
}

/** Recalcula todo. Nadie debe confiar en una consulta recibida sin pasar por acá. */
export async function verificarConsulta(c: Consulta): Promise<void> {
  const propia = await congelarConsulta(c.config, c.aportes)
  if (propia.huella !== c.huella || propia.clavePublica !== c.clavePublica)
    throw new Error('La consulta fue alterada')
}
