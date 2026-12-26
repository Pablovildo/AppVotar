import { congelarConsulta, EN_BLANCO, generarAporte, type ConfigConsulta } from '@appvotar/cripto'
import type { Credencial } from '@appvotar/custodio'
import { randomBytes } from 'node:crypto'

export const configDemo: ConfigConsulta = {
  id: 'terreno-estacion',
  titulo: '¿Qué hacemos con el terreno de la estación?',
  descripcion: 'El terreno está vacío hace diez años. Queremos saber qué preferís antes de armar el proyecto.',
  organizador: 'Vecinos de la Estación (ficticio)',
  preguntas: [{
    id: 'destino',
    texto: '¿Qué te gustaría que se construya?',
    opciones: ['Una plaza', 'Una biblioteca', 'Un centro deportivo', EN_BLANCO],
  }],
  tamanioBloque: 50,
  custodios: 3,
  umbral: 2,
}

/** Simula a los custodios. Devuelve por separado la credencial secreta de cada uno. */
export async function crearConsulta(config: ConfigConsulta) {
  const generados = await Promise.all(
    Array.from({ length: config.custodios }, (_, i) => generarAporte(config.id, i + 1, config.custodios, config.umbral)))
  const consulta = await congelarConsulta(config, generados.map((g) => g.aporte))
  const credenciales = generados.map((_, i): Credencial => ({
    numero: i + 1,
    ficha: randomBytes(32).toString('base64url'),
    consulta,
    partes: generados.flatMap((g) => g.partes).filter((p) => p.para === i + 1)
      .map((p) => ({ ...p, valor: p.valor.toString() })),
  }))
  return { consulta, credenciales }
}
