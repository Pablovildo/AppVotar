// Armado de bloques, partes de los custodios y resultados.
import {
  bloquesPublicables, combinarPartesDeApertura, sumarVotos, verificarParte,
  type Consulta, type ParteApertura, type Resultado, type Voto,
} from '@appvotar/cripto'
import type { Bd } from '../bd.ts'
import { Aviso } from '../http.ts'

/**
 * Asigna votos a bloques. La asignación es definitiva: si se calculara cada vez, un voto
 * demorado podría cambiar un bloque ya abierto y la diferencia lo revelaría.
 */
export async function armarBloques(bd: Bd, consulta: Consulta, cerrar = false): Promise<void> {
  const { id, tamanioBloque } = consulta.config
  if (!cerrar) {
    // Vistazo barato, sin bloquear a nadie: casi siempre todavía no hay nada que armar.
    const sueltos = await bd.consultar(
      'SELECT 1 FROM votos WHERE consulta_id = $1 AND bloque IS NULL LIMIT $2', [id, tamanioBloque * 2])
    if (sueltos.length < tamanioBloque * 2) return
  }
  await bd.transaccion(async (q) => {
    // Espera a los votos en curso y frena a los nuevos hasta terminar.
    const [fila] = await q.consultar('SELECT estado FROM consultas WHERE id = $1 FOR UPDATE', [id])
    if (fila?.estado !== 'publicada') return // Al cerrar ya se armaron todos.
    if (cerrar) await q.consultar(`UPDATE consultas SET estado = 'cerrada' WHERE id = $1`, [id])
    const [{ n }] = await q.consultar(
      'SELECT count(*)::int AS n FROM votos WHERE consulta_id = $1 AND bloque IS NULL', [id]) as [{ n: number }]
    const [{ ultimo }] = await q.consultar(
      'SELECT coalesce(max(numero), 0)::int AS ultimo FROM bloques WHERE consulta_id = $1', [id]) as [{ ultimo: number }]
    for (const [i, [desde, hasta]] of bloquesPublicables(n, tamanioBloque, cerrar).entries()) {
      const numero = ultimo + i + 1
      await q.consultar('INSERT INTO bloques (consulta_id, numero, cantidad) VALUES ($1, $2, $3)', [id, numero, hasta - desde])
      await q.consultar(
        `UPDATE votos SET bloque = $2 WHERE consulta_id = $1 AND seudonimo IN (
           SELECT seudonimo FROM votos WHERE consulta_id = $1 AND bloque IS NULL ORDER BY orden LIMIT $3)`,
        [id, numero, hasta - desde])
    }
  })
}

export const cerrarConsulta = (bd: Bd, consulta: Consulta): Promise<void> => armarBloques(bd, consulta, true)

/** Cierra las consultas cuya fecha ya pasó. Es seguro llamarla desde varios servidores a la vez. */
export async function cerrarVencidas(bd: Bd): Promise<void> {
  for (const { datos } of await bd.consultar(`SELECT datos FROM consultas WHERE estado = 'publicada' AND now() >= cierra`))
    await cerrarConsulta(bd, datos)
}

export type BloqueParaCustodio = { numero: number; cantidad: number; entregado: boolean; abierto: boolean }

export const bloquesParaCustodio = (bd: Bd, consulta: Consulta, custodio: number): Promise<BloqueParaCustodio[]> =>
  bd.consultar(
    `SELECT b.numero, b.cantidad, b.resultado IS NOT NULL AS abierto, p.custodio IS NOT NULL AS entregado
     FROM bloques b LEFT JOIN partes p ON p.consulta_id = b.consulta_id AND p.bloque = b.numero AND p.custodio = $2
     WHERE b.consulta_id = $1 ORDER BY b.numero`,
    [consulta.config.id, custodio])

/** Ordenados por seudónimo: el orden de llegada no sale del servidor. */
export async function votosDelBloque(bd: Pick<Bd, 'consultar'>, consulta: Consulta, numero: number): Promise<Voto[]> {
  const filas = await bd.consultar(
    'SELECT voto FROM votos WHERE consulta_id = $1 AND bloque = $2 ORDER BY seudonimo', [consulta.config.id, numero])
  if (!filas.length) throw new Aviso(404, 'No encontramos ese bloque.')
  return filas.map((f) => f.voto)
}

/** Guarda la parte de un custodio. Con las suficientes, publica el total. Devuelve si el bloque quedó abierto. */
export async function recibirParte(bd: Bd, consulta: Consulta, numero: number, parte: ParteApertura): Promise<boolean> {
  const { id, umbral } = consulta.config
  // Los votos se verificaron al recibirlos, y cada custodio los verifica otra vez por su cuenta.
  const conjunto = sumarVotos(consulta, await votosDelBloque(bd, consulta, numero))
  if (!(await verificarParte(consulta, conjunto, parte))) throw new Aviso(422, 'La parte del custodio no es válida.')
  return bd.transaccion(async (q) => {
    const [b] = await q.consultar(
      'SELECT resultado IS NOT NULL AS abierto FROM bloques WHERE consulta_id = $1 AND numero = $2 FOR UPDATE', [id, numero])
    if (b!.abierto) return true
    await q.consultar(
      'INSERT INTO partes (consulta_id, bloque, custodio, parte) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
      [id, numero, parte.custodio, JSON.stringify(parte)])
    const partes = await q.consultar('SELECT parte FROM partes WHERE consulta_id = $1 AND bloque = $2 ORDER BY custodio', [id, numero])
    if (partes.length < umbral) return false
    const resultado = await combinarPartesDeApertura(consulta, conjunto, partes.map((p) => p.parte))
    await q.consultar('UPDATE bloques SET resultado = $3 WHERE consulta_id = $1 AND numero = $2', [id, numero, JSON.stringify(resultado)])
    return true
  })
}

export type Resultados = {
  titulo: string
  huella: string
  custodios: readonly string[]
  tamanioBloque: number
  umbral: number
  /** Votos incluidos en los totales publicados. */
  contados: number
  /** Votos en bloques armados que esperan a los custodios. */
  enEspera: number
  preguntas: { id: string; texto: string; opciones: { nombre: string; votos: number }[] }[]
}

/** Solo acumulados. Mientras está abierta no se informa cuántos votos esperan su bloque. */
export async function leerResultados(bd: Bd, consulta: Consulta): Promise<Resultados> {
  const { id, titulo, tamanioBloque, umbral, preguntas, nombresCustodios } = consulta.config
  const bloques = await bd.consultar('SELECT cantidad, resultado FROM bloques WHERE consulta_id = $1', [id])
  const abiertos = bloques.filter((b) => b.resultado)
  const sumar = (lista: typeof bloques) => lista.reduce((s, b) => s + b.cantidad, 0)
  return {
    titulo, huella: consulta.huella, custodios: nombresCustodios, tamanioBloque, umbral,
    contados: sumar(abiertos),
    enEspera: sumar(bloques) - sumar(abiertos),
    preguntas: preguntas.map((p) => ({
      id: p.id,
      texto: p.texto,
      opciones: p.opciones.map((nombre) => ({
        nombre,
        votos: abiertos.reduce((s, b) => s + (b.resultado as Resultado)[p.id]![nombre]!, 0),
      })),
    })),
  }
}
