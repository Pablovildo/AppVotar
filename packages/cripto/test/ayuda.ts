import { congelarConsulta, Custodio, EN_BLANCO, generarAporte, type ConfigConsulta } from '../src/index.ts'

export const config: ConfigConsulta = {
  id: 'plaza',
  preguntas: [
    { id: 'p1', texto: '¿Qué hacemos con el terreno?', opciones: ['Plaza', 'Biblioteca', EN_BLANCO] },
    { id: 'p2', texto: '¿Cuándo empezamos?', opciones: ['Este año', 'El próximo', EN_BLANCO] },
  ],
  tamanioBloque: 50,
  custodios: 3,
  umbral: 2,
}

export async function preparar(c: ConfigConsulta = config) {
  const generados = await Promise.all(
    Array.from({ length: c.custodios }, (_, i) => generarAporte(c.id, i + 1, c.custodios, c.umbral)),
  )
  const consulta = await congelarConsulta(c, generados.map((g) => g.aporte))
  const partesPara = (n: number) => generados.flatMap((g) => g.partes).filter((p) => p.para === n)
  const custodios = await Promise.all(generados.map((_, i) => Custodio.crear(i + 1, consulta, partesPara(i + 1))))
  return { consulta, custodios, partesPara }
}
