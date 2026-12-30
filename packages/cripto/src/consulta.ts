import { EN_BLANCO } from './blanco.ts'
import { huella } from './base.ts'
import { esClavePublica } from './firmas.ts'
import type { AporteClave } from './claves.ts'
import { claveConjunta } from './claves.ts'
import { DIMENSIONES, type Dimension } from './plan.ts'

export type Pregunta = { readonly id: string; readonly texto: string; readonly opciones: readonly string[] }

/** Sin lugares, puede participar todo el país. Sin ciudad, toda la provincia. */
export type Requisitos = {
  readonly edadMinima: number
  readonly lugares: readonly { readonly provincia: string; readonly ciudad: string }[]
}

export type ConfigConsulta = {
  readonly id: string
  readonly titulo: string
  readonly descripcion: string
  readonly organizador: string
  readonly preguntas: readonly Pregunta[]
  /** Mezcla las opciones en cada pantalla. El voto en blanco queda siempre al final. */
  readonly ordenAleatorio: boolean
  /** Fechas en formato ISO, en UTC. */
  readonly abre: string
  readonly cierra: string
  readonly requisitos: Requisitos
  readonly tamanioBloque: number
  /** Tablas por grupo que se publican después del cierre. Vacía, ninguna. */
  readonly desagregacion: { readonly dimensiones: readonly Dimension[]; readonly minimo: number }
  readonly custodios: number
  readonly nombresCustodios: readonly string[]
  readonly umbral: number
  /** Cuántos custodios tienen que firmar un conjunto de votos antes de que alguno entregue su parte. */
  readonly avales: number
  /** Clave pública del servicio de identidad. Los custodios rechazan los votos que no haya habilitado. */
  readonly habilita: string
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

/**
 * Cuántos custodios deshonestos resiste el secreto si además se alían con quien maneja el servidor.
 * Con `umbral` deshonestos ya tienen la clave. Con menos, necesitan que se firmen dos conjuntos que se superpongan:
 * eso exige que alguien firme los dos, y dos grupos de `avales` siempre comparten al menos `2 × avales − custodios`.
 */
export const toleranciaDeCustodios = (custodios: number, umbral: number, avales: number): number =>
  Math.max(0, Math.min(umbral - 1, 2 * avales - custodios - 1))
/** La menor cantidad de firmas que da la tolerancia máxima para ese umbral. */
export const avalesRecomendados = (custodios: number, umbral: number): number => Math.floor((custodios + umbral - 1) / 2) + 1

export const PISO_VOTOS = 50
export const PISO_EDAD = 16
const esFecha = (s: string) => !Number.isNaN(Date.parse(s)) && new Date(s).toISOString() === s

export function validarConfig(c: ConfigConsulta): void {
  validarUmbral(c.custodios, c.umbral)
  if (!enteroPositivo(c.avales) || c.avales < c.umbral || c.avales > c.custodios)
    throw new Error('Las firmas necesarias deben estar entre el umbral y la cantidad de custodios')
  if (!esClavePublica(c.habilita)) throw new Error('Falta la clave del servicio de identidad')
  if (!enteroPositivo(c.tamanioBloque) || c.tamanioBloque < PISO_VOTOS)
    throw new Error(`El bloque no puede tener menos de ${PISO_VOTOS} votos`)
  const { dimensiones, minimo } = c.desagregacion
  if (!enteroPositivo(minimo) || minimo < PISO_VOTOS) throw new Error(`Los grupos no pueden tener menos de ${PISO_VOTOS} votos`)
  if (new Set(dimensiones).size !== dimensiones.length || dimensiones.some((d) => !DIMENSIONES.includes(d)))
    throw new Error('Hay una tabla desconocida o repetida')
  if (!esFecha(c.abre) || !esFecha(c.cierra) || c.abre >= c.cierra) throw new Error('El cierre debe ser posterior a la apertura')
  const { edadMinima, lugares } = c.requisitos
  if (!enteroPositivo(edadMinima) || edadMinima < PISO_EDAD || edadMinima > 100)
    throw new Error(`La edad mínima debe estar entre ${PISO_EDAD} y 100 años`)
  if (lugares.some((l) => !l.provincia)) throw new Error('Cada lugar necesita una provincia')
  const nombres = c.nombresCustodios.map((n) => n.trim().toLowerCase())
  if (nombres.length !== c.custodios || nombres.some((n) => !n) || new Set(nombres).size !== nombres.length)
    throw new Error('Cada custodio necesita un nombre distinto')
  if (!c.id || c.preguntas.length === 0) throw new Error('La consulta necesita id y al menos una pregunta')
  if (new Set(c.preguntas.map((p) => p.id)).size !== c.preguntas.length) throw new Error('Preguntas repetidas')
  for (const p of c.preguntas) {
    if (!p.id || new Set(p.opciones).size !== p.opciones.length || p.opciones.length < 3 || p.opciones.some((o) => !o))
      throw new Error('Cada pregunta necesita al menos 2 opciones distintas, además del voto en blanco')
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
  // El contenido exacto ya se verificó antes. Cualquier cambio da otra huella y se verifica todo.
  const contenido = huella(c)
  if (verificadas.has(contenido)) return
  const propia = await congelarConsulta(c.config, c.aportes)
  if (propia.huella !== c.huella || propia.clavePublica !== c.clavePublica)
    throw new Error('La consulta fue alterada')
  if (verificadas.size >= 100) verificadas.clear()
  verificadas.add(contenido)
}
const verificadas = new Set<string>()
