// Armado de bloques, partes de los custodios y resultados.
import {
  aperturaDe, bloquesPublicables, combinarPartesDeApertura, huella, sumarVotos, verificarAval, verificarParte,
  type Aval, type Consulta, type ParteApertura, type PruebaDeBloque, type Resultado, type TipoDeAval, type VotoFirmado,
} from '@appvotar/cripto'
import { borrarRastros, DIAS_DE_RECLAMO, type Bd } from '../bd.ts'
import { Aviso } from '../http.ts'

/**
 * Asigna votos a bloques. La asignación es definitiva: si se calculara cada vez, un voto
 * demorado podría cambiar un bloque ya abierto y la diferencia lo revelaría.
 * Los votos se eligen al azar entre los que esperan, para que quien los vio llegar no sepa en cuál están.
 */
export async function armarBloques(bd: Bd, consulta: Consulta, cerrar = false): Promise<void> {
  const { id, tamanioBloque } = consulta.config
  if (!cerrar) {
    // Vistazo barato, sin bloquear a nadie: casi siempre todavía no hay nada que armar.
    const [sueltos] = await bd.consultar(
      'SELECT count(*)::int AS n FROM (SELECT 1 FROM votos WHERE consulta_id = $1 AND bloque IS NULL LIMIT $2) v', [id, tamanioBloque * 2])
    if (sueltos!.n < tamanioBloque * 2) return
  }
  const mezclo = await bd.transaccion(async (q) => {
    // Espera a los votos en curso y frena a los nuevos hasta terminar.
    const [fila] = await q.consultar('SELECT estado FROM consultas WHERE id = $1 FOR UPDATE', [id])
    if (fila?.estado !== 'publicada') return false // Al cerrar ya se armaron todos.
    if (cerrar) await q.consultar(`UPDATE consultas SET estado = 'cerrada' WHERE id = $1`, [id])
    const [{ n }] = await q.consultar(
      'SELECT count(*)::int AS n FROM votos WHERE consulta_id = $1 AND bloque IS NULL', [id]) as [{ n: number }]
    const [{ ultimo }] = await q.consultar(
      'SELECT coalesce(max(numero), 0)::int AS ultimo FROM bloques WHERE consulta_id = $1', [id]) as [{ ultimo: number }]
    const nuevos = bloquesPublicables(n, tamanioBloque, cerrar).map(([desde, hasta], i) => ({ numero: ultimo + i + 1, desde, hasta }))
    if (!nuevos.length && !cerrar) return false
    for (const b of nuevos)
      await q.consultar('INSERT INTO bloques (consulta_id, numero, cantidad) VALUES ($1, $2, $3)', [id, b.numero, b.hasta - b.desde])
    await mezclarEspera(q, id, nuevos)
    return true
  })
  // Quita las versiones anteriores de las filas, que conservaban el orden. Al cerrar lo hace borrarOrden.
  if (mezclo && !cerrar) await bd.ejecutar('VACUUM votos').catch((e) => console.error('No se pudo limpiar la tabla de votos', e?.code ?? e?.name))
}

/**
 * Vuelve a escribir, juntos y en orden al azar, todos los votos que esperan su bloque, y le da bloque a los que corresponde.
 * PostgreSQL numera cada escritura: sin esto, quien mire los archivos de la base puede reconstruir el orden en que votaron.
 * Hay que llamarla con la consulta bloqueada (FOR UPDATE).
 */
async function mezclarEspera(q: Pick<Bd, 'consultar'>, id: string, bloques: { numero: number; hasta: number }[] = []): Promise<void> {
  await q.consultar(
    `WITH sacados AS (DELETE FROM votos WHERE consulta_id = $1 AND bloque IS NULL RETURNING *),
       mezclados AS (SELECT *, row_number() OVER (ORDER BY gen_random_uuid()) AS lugar FROM sacados)
     INSERT INTO votos (consulta_id, seudonimo, comprobante, voto, credencial, bloque)
     SELECT consulta_id, seudonimo, comprobante, voto, credencial,
       (SELECT b.numero FROM unnest($2::int[], $3::int[]) AS b (numero, hasta) WHERE lugar <= b.hasta ORDER BY b.hasta LIMIT 1)
     FROM mezclados ORDER BY gen_random_uuid()`,
    [id, bloques.map((b) => b.numero), bloques.map((b) => b.hasta)])
}

const mezclarConsulta = (bd: Bd, id: string): Promise<void> =>
  bd.transaccion(async (q) => {
    await q.consultar('SELECT 1 FROM consultas WHERE id = $1 FOR UPDATE', [id])
    await mezclarEspera(q, id)
  })

/** Antes de una copia de seguridad: los votos que esperan bloque no salen en orden de llegada. */
export async function mezclarAbiertas(bd: Bd): Promise<void> {
  for (const { id } of await bd.consultar(`SELECT id FROM consultas WHERE estado = 'publicada'`)) await mezclarConsulta(bd, id)
  await bd.ejecutar('VACUUM votos')
}

/** Cuando una consulta termina, también si se canceló, borra lo que la base conserva del orden de llegada. */
export async function borrarOrden(bd: Bd): Promise<void> {
  const ids = (await bd.consultar(`SELECT id FROM consultas WHERE estado IN ('cerrada', 'cancelada') AND NOT sin_rastros`)).map((f) => f.id as string)
  if (!ids.length) return
  for (const id of ids) await mezclarConsulta(bd, id)
  await borrarRastros(bd, 'votos')
  await bd.consultar('UPDATE consultas SET sin_rastros = true WHERE id = ANY($1)', [ids])
}

/** Consultas con el plazo de reclamos vencido. `faltan`: bloques que los custodios no abrieron. */
export const plazosVencidos = async (bd: Bd): Promise<{ id: string; titulo: string; faltan: number }[]> =>
  (await bd.consultar(
    `SELECT id, config->>'titulo' AS titulo,
       CASE WHEN estado = 'cancelada' THEN 0 ELSE (SELECT count(*)::int FROM bloques b WHERE b.consulta_id = c.id AND b.resultado IS NULL) END AS faltan
     FROM consultas c WHERE estado IN ('cerrada', 'cancelada') AND NOT votos_borrados AND now() > cierra + $1 * interval '1 day'`, [DIAS_DE_RECLAMO])) as any

/**
 * Pasado el plazo, borra para siempre los votos cifrados y sus firmas, y cambia el seudónimo por un número al azar:
 * el comprobante, que es público, deja de estar unido a una persona. Los totales y sus pruebas no cambian.
 * Si falta abrir algún bloque no borra nada, porque ese resultado se perdería.
 */
export async function borrarVotos(bd: Bd): Promise<void> {
  const vencidas = (await plazosVencidos(bd)).filter((c) => !c.faltan)
  if (!vencidas.length) return
  for (const { id } of vencidas)
    await bd.transaccion(async (q) => {
      await q.consultar('SELECT 1 FROM consultas WHERE id = $1 FOR UPDATE', [id])
      await q.consultar('UPDATE votos SET voto = NULL, credencial = NULL, seudonimo = gen_random_uuid()::text WHERE consulta_id = $1', [id])
      // Las tablas que no se llegaron a armar ya no se pueden hacer.
      await q.consultar(
        `INSERT INTO planes (consulta_id, omitidas, resultado) SELECT id, config->'desagregacion'->'dimensiones', '[]' FROM consultas
         WHERE id = $1 AND jsonb_array_length(config->'desagregacion'->'dimensiones') > 0 ON CONFLICT DO NOTHING`, [id])
      // Las versiones anteriores siguen en los archivos de la base hasta que termina borrarOrden. Si falla, se repite sola.
      await q.consultar('UPDATE consultas SET votos_borrados = true, sin_rastros = false WHERE id = $1', [id])
    })
  await borrarOrden(bd)
}

export const cerrarConsulta = (bd: Bd, consulta: Consulta): Promise<void> => armarBloques(bd, consulta, true)

/** Cierra las consultas cuya fecha ya pasó. Es seguro llamarla desde varios servidores a la vez. */
export async function cerrarVencidas(bd: Bd): Promise<void> {
  for (const { datos } of await bd.consultar(`SELECT datos FROM consultas WHERE estado = 'publicada' AND now() >= cierra`))
    await cerrarConsulta(bd, datos)
}

export type BloqueParaCustodio = { numero: number; cantidad: number; entregado: boolean; abierto: boolean; avales: Aval[] }

export const bloquesParaCustodio = (bd: Bd, consulta: Consulta, custodio: number): Promise<BloqueParaCustodio[]> =>
  bd.consultar(
    `SELECT b.numero, b.cantidad, b.resultado IS NOT NULL AS abierto, p.custodio IS NOT NULL AS entregado,
       CASE WHEN b.resultado IS NULL THEN (SELECT coalesce(json_agg(a.aval ORDER BY a.custodio), '[]') FROM avales a WHERE a.consulta_id = b.consulta_id AND a.bloque = b.numero) ELSE '[]' END AS avales
     FROM bloques b LEFT JOIN partes p ON p.consulta_id = b.consulta_id AND p.bloque = b.numero AND p.custodio = $2
     WHERE b.consulta_id = $1 ORDER BY b.numero`,
    [consulta.config.id, custodio])

/** Ordenados por seudónimo: el orden de llegada no sale del servidor. */
export async function votosDelBloque(bd: Pick<Bd, 'consultar'>, consulta: Consulta, numero: number): Promise<VotoFirmado[]> {
  const filas = await bd.consultar(
    'SELECT voto, credencial FROM votos WHERE consulta_id = $1 AND bloque = $2 ORDER BY seudonimo', [consulta.config.id, numero])
  if (!filas.length) throw new Aviso(404, 'No encontramos ese bloque.')
  if (filas.some((f) => !f.voto)) throw new Aviso(410, 'Los votos de esta consulta ya se borraron: terminó el plazo de reclamos.')
  return filas as VotoFirmado[]
}

/** Las tablas por grupo no son un bloque: sus firmas se guardan con este número. */
export const TABLAS = 0
export const leerAvales = async (bd: Pick<Bd, 'consultar'>, id: string, bloque: number): Promise<Aval[]> =>
  (await bd.consultar('SELECT aval FROM avales WHERE consulta_id = $1 AND bloque = $2 ORDER BY custodio', [id, bloque])).map((f) => f.aval)

export async function guardarAval(bd: Bd, consulta: Consulta, bloque: number, tipo: TipoDeAval, apertura: string, aval: Aval): Promise<void> {
  if (!verificarAval(consulta, tipo, apertura, aval)) throw new Aviso(422, 'La firma del custodio no es válida.')
  await bd.consultar('INSERT INTO avales (consulta_id, bloque, custodio, aval) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
    [consulta.config.id, bloque, aval.custodio, JSON.stringify(aval)])
}

export async function recibirAval(bd: Bd, consulta: Consulta, numero: number, aval: Aval): Promise<void> {
  const votos = (await votosDelBloque(bd, consulta, numero)).map((v) => v.voto)
  await guardarAval(bd, consulta, numero, 'bloque', aperturaDe(votos), aval)
}

const unanime = (r: Resultado, cantidad: number) => Object.values(r).some((p) => Object.values(p).includes(cantidad))

const acumular = (consulta: Consulta, resultados: Resultado[]): Resultado =>
  Object.fromEntries(consulta.config.preguntas.map((p) => [
    p.id, Object.fromEntries(p.opciones.map((o) => [o, resultados.reduce((s, r) => s + r[p.id]![o]!, 0)]))]))

/**
 * Publica juntos los bloques abiertos que esperan. Si en alguna pregunta todos votaron igual, publicarlos
 * revelaría cada voto: se espera al próximo bloque. Al final se publica todo, porque ya no hay con qué unirlos.
 */
async function publicarTanda(q: Pick<Bd, 'consultar'>, consulta: Consulta): Promise<void> {
  const { id } = consulta.config
  const bloques = await q.consultar('SELECT numero, cantidad, resultado, tanda FROM bloques WHERE consulta_id = $1 ORDER BY numero', [id])
  const esperan = bloques.filter((b) => b.resultado && b.tanda === null)
  const [{ estado }] = await q.consultar('SELECT estado FROM consultas WHERE id = $1', [id]) as [{ estado: string }]
  const ultima = estado === 'cerrada' && bloques.every((b) => b.resultado)
  const cantidad = esperan.reduce((s, b) => s + b.cantidad, 0)
  if (!esperan.length || (!ultima && unanime(acumular(consulta, esperan.map((b) => b.resultado)), cantidad))) return
  await q.consultar('UPDATE bloques SET tanda = $2 WHERE consulta_id = $1 AND resultado IS NOT NULL AND tanda IS NULL', [id, esperan[0]!.numero])
}

/** Guarda la parte de un custodio. Con las suficientes, abre el total. Devuelve si el bloque quedó abierto. */
export async function recibirParte(bd: Bd, consulta: Consulta, numero: number, parte: ParteApertura): Promise<boolean> {
  const { id, umbral } = consulta.config
  // Los votos se verificaron al recibirlos, y cada custodio los verifica otra vez por su cuenta.
  const votos = (await votosDelBloque(bd, consulta, numero)).map((v) => v.voto)
  const conjunto = await sumarVotos(consulta, votos)
  if (!(await verificarParte(consulta, conjunto, parte))) throw new Aviso(422, 'La parte del custodio no es válida.')
  return bd.transaccion(async (q) => {
    // De a uno por consulta: dos bloques que se abren a la vez tienen que verse para decidir la tanda.
    await q.consultar('SELECT pg_advisory_xact_lock(hashtext($1))', [id])
    const [b] = await q.consultar(
      'SELECT resultado IS NOT NULL AS abierto FROM bloques WHERE consulta_id = $1 AND numero = $2 FOR UPDATE', [id, numero])
    if (b!.abierto) return true
    await q.consultar(
      'INSERT INTO partes (consulta_id, bloque, custodio, parte) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
      [id, numero, parte.custodio, JSON.stringify(parte)])
    const partes = await q.consultar('SELECT parte FROM partes WHERE consulta_id = $1 AND bloque = $2 ORDER BY custodio', [id, numero])
    if (partes.length < umbral) return false
    const avales = await leerAvales(q, id, numero)
    if (avales.length < consulta.config.avales) throw new Aviso(409, 'Faltan firmas de otros custodios.')
    const prueba: PruebaDeBloque = { votos: votos.map(huella).sort(), sumas: conjunto.sumas, avales, partes: partes.map((p) => p.parte) }
    const resultado = await combinarPartesDeApertura(consulta, conjunto, prueba.partes)
    await q.consultar('UPDATE bloques SET resultado = $3, prueba = $4 WHERE consulta_id = $1 AND numero = $2',
      [id, numero, JSON.stringify(resultado), JSON.stringify(prueba)])
    await publicarTanda(q, consulta)
    return true
  })
}

export type Resultados = {
  titulo: string
  huella: string
  custodios: readonly string[]
  tamanioBloque: number
  umbral: number
  avales: number
  /** Votos incluidos en los totales publicados. */
  contados: number
  /** Votos en bloques armados que todavía no se publicaron. */
  enEspera: number
  preguntas: { id: string; texto: string; opciones: { nombre: string; votos: number }[] }[]
}

/** Solo acumulados. Mientras está abierta no se informa cuántos votos esperan su bloque. */
export async function leerResultados(bd: Bd, consulta: Consulta): Promise<Resultados> {
  const { id, titulo, tamanioBloque, umbral, avales, preguntas, nombresCustodios } = consulta.config
  const bloques = await bd.consultar('SELECT cantidad, resultado, tanda FROM bloques WHERE consulta_id = $1', [id])
  const abiertos = bloques.filter((b) => b.tanda !== null)
  const sumar = (lista: typeof bloques) => lista.reduce((s, b) => s + b.cantidad, 0)
  const total = acumular(consulta, abiertos.map((b) => b.resultado))
  return {
    titulo, huella: consulta.huella, custodios: nombresCustodios, tamanioBloque, umbral, avales,
    contados: sumar(abiertos),
    enEspera: sumar(bloques) - sumar(abiertos),
    preguntas: preguntas.map((p) => ({
      id: p.id,
      texto: p.texto,
      opciones: Object.entries(total[p.id]!).map(([nombre, votos]) => ({ nombre, votos })),
    })),
  }
}

export type Comprobantes = {
  /** Una por cada bloque publicado. */
  pruebas: PruebaDeBloque[]
  /** Contados en una tanda de varios bloques con alguno unánime: mostrar la prueba de cada bloque lo delataría. */
  contados: string[]
  pendientes: string[]
}

/** Ordenados y de a bloques: la lista no revela cuándo entró cada voto. */
export async function leerComprobantes(bd: Bd, consulta: Consulta): Promise<Comprobantes> {
  const { id } = consulta.config
  const bloques = await bd.consultar(
    'SELECT numero, cantidad, resultado, prueba, tanda FROM bloques WHERE consulta_id = $1 AND tanda IS NOT NULL ORDER BY numero', [id])
  const conPrueba = bloques.filter((b) => {
    const tanda = bloques.filter((x) => x.tanda === b.tanda)
    return b.prueba && (tanda.length === 1 || !tanda.some((x) => unanime(x.resultado, x.cantidad)))
  })
  const resto = await bd.consultar(
    `SELECT v.comprobante, b.tanda IS NOT NULL AS contado FROM votos v JOIN consultas c ON c.id = v.consulta_id
     LEFT JOIN bloques b ON b.consulta_id = v.consulta_id AND b.numero = v.bloque
     WHERE v.consulta_id = $1 AND (v.bloque IS NOT NULL OR c.estado IN ('cerrada', 'cancelada')) AND NOT coalesce(v.bloque = ANY($2::int[]), false)
     ORDER BY v.comprobante`, [id, conPrueba.map((b) => b.numero)])
  const lista = (contado: boolean) => resto.filter((f) => f.contado === contado).map((f) => f.comprobante as string)
  return { pruebas: conPrueba.map((b) => b.prueba), contados: lista(true), pendientes: lista(false) }
}
