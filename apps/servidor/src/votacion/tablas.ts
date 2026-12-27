// Resultados por grupo, después del cierre. Ver docs/desagregacion.md.
import {
  combinarPartesDeApertura, DIMENSIONES, planDe, PlanInseguro, revisarPlan, sumarTablas, verificarParte, verificarRegistro,
  type Aval, type Consulta, type Dimension, type Registro, type ParteApertura, type Tabla, type Voto,
} from '@appvotar/cripto'
import { DIAS_DE_RECLAMO, type Bd } from '../bd.ts'
import { Aviso } from '../http.ts'
import { borrarOrden, borrarVotos, cerrarVencidas, guardarAval, leerAvales, TABLAS } from './escrutinio.ts'

/** Lo responde el servicio de identidad, con los grupos chicos ya unidos. */
export type PedirGrupos = (consulta: Consulta, seudonimos: string[]) => Promise<Tabla[]>

/** `null`: identidad todavía no lo publicó. */
export type PedirRegistro = (consulta: Consulta) => Promise<Registro | null>

export const ESQUEMA_TABLAS = `
CREATE TABLE IF NOT EXISTS planes (
  consulta_id text PRIMARY KEY REFERENCES consultas,
  tablas jsonb, -- Qué voto va en cada grupo. Se borra al publicar.
  omitidas jsonb NOT NULL,
  resultado jsonb
);
CREATE TABLE IF NOT EXISTS partes_plan (
  consulta_id text NOT NULL REFERENCES planes,
  custodio int NOT NULL,
  partes jsonb NOT NULL,
  PRIMARY KEY (consulta_id, custodio)
);
-- El registro público de identidad, para que lo controlen los custodios y cualquiera.
CREATE TABLE IF NOT EXISTS registros (consulta_id text PRIMARY KEY REFERENCES consultas, registro jsonb NOT NULL);`

export type TablaPublicada = {
  dimension: Dimension
  grupos: { nombre: string; cantidad: number }[]
  /** `votos[i]` corresponde a `grupos[i]`. Vacío si se ocultó por un grupo unánime. */
  preguntas: { id: string; texto: string; oculta: boolean; opciones: { nombre: string; votos: number[] }[] }[]
}

const votosPorBloque = async (bd: Pick<Bd, 'consultar'>, id: string) => {
  const r = new Map<number, string[]>()
  for (const f of await bd.consultar('SELECT bloque, seudonimo FROM votos WHERE consulta_id = $1 AND bloque IS NOT NULL ORDER BY bloque, seudonimo', [id])) {
    const lista = r.get(f.bloque)
    if (lista) lista.push(f.seudonimo)
    else r.set(f.bloque, [f.seudonimo])
  }
  return r
}

/** Arma el plan de cada consulta cerrada que lo necesite. Se puede repetir: el primero que se guarda es el que vale. */
export async function prepararPlanes(bd: Bd, pedirGrupos: PedirGrupos, segundos = 2): Promise<void> {
  const pendientes = await bd.consultar(
    `SELECT datos FROM consultas c WHERE estado = 'cerrada' AND jsonb_array_length(config->'desagregacion'->'dimensiones') > 0
       AND NOT EXISTS (SELECT 1 FROM planes p WHERE p.consulta_id = c.id)`)
  // Una consulta con problemas no frena a las demás.
  for (const { datos } of pendientes)
    await prepararPlan(bd, datos, pedirGrupos, segundos).catch((e) =>
      console.error('No se pudieron preparar las tablas de', datos.config.id, e?.code ?? e?.message))
}

async function prepararPlan(bd: Bd, consulta: Consulta, pedirGrupos: PedirGrupos, segundos: number): Promise<void> {
  const { id, desagregacion } = consulta.config
  const bloques = [...(await votosPorBloque(bd, id)).values()]
  let tablas = bloques.length ? await pedirGrupos(consulta, bloques.flat().sort()) : []
  // Si el conjunto no es seguro se saca una tabla, de la más detallada a la menos, y se revisa de nuevo.
  for (const quitar of [...DIMENSIONES].reverse()) {
    if (!tablas.length) break
    try {
      await revisarPlan(consulta.config, bloques, tablas, segundos)
      break
    } catch (error) {
      if (!(error instanceof PlanInseguro)) throw error
      tablas = tablas.filter((t) => t.dimension !== quitar)
    }
  }
  const omitidas = desagregacion.dimensiones.filter((d) => !tablas.some((t) => t.dimension === d))
  await bd.consultar(
    'INSERT INTO planes (consulta_id, tablas, omitidas, resultado) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
    [id, tablas.length ? JSON.stringify(tablas) : null, JSON.stringify(omitidas), tablas.length ? null : '[]'])
}

/** Los custodios tienen hasta el fin del plazo de reclamos para abrir las tablas. Después se borra qué voto está en cada grupo. */
export async function vencerPlanes(bd: Bd): Promise<void> {
  await bd.transaccion(async (q) => {
    const vencidos = await q.consultar(
      `UPDATE planes p SET tablas = NULL, resultado = '[]', omitidas = c.config->'desagregacion'->'dimensiones' FROM consultas c
       WHERE c.id = p.consulta_id AND p.resultado IS NULL AND now() > c.cierra + $1 * interval '1 day' RETURNING p.consulta_id`, [DIAS_DE_RECLAMO])
    for (const { consulta_id } of vencidos) await q.consultar('DELETE FROM partes_plan WHERE consulta_id = $1', [consulta_id])
  })
}

/** Trae el registro de cada consulta cerrada. Si identidad no responde, se intenta de nuevo en unos segundos. */
export async function traerRegistros(bd: Bd, pedirRegistro: PedirRegistro): Promise<void> {
  const pendientes = await bd.consultar(
    `SELECT datos FROM consultas c WHERE estado = 'cerrada' AND NOT EXISTS (SELECT 1 FROM registros r WHERE r.consulta_id = c.id)`)
  for (const { datos } of pendientes)
    try {
      const registro = await pedirRegistro(datos)
      if (!registro) continue
      verificarRegistro(datos, registro)
      await bd.consultar('INSERT INTO registros (consulta_id, registro) VALUES ($1, $2) ON CONFLICT DO NOTHING', [datos.config.id, JSON.stringify(registro)])
    } catch (e: any) {
      console.error('No se pudo traer el registro de', datos.config.id, e?.code ?? e?.message)
    }
}
export const leerRegistro = async (bd: Bd, id: string): Promise<Registro | null> =>
  (await bd.consultar('SELECT registro FROM registros WHERE consulta_id = $1', [id]))[0]?.registro ?? null

export async function avanzarCierres(bd: Bd, { pedirGrupos, pedirRegistro }: { pedirGrupos: PedirGrupos; pedirRegistro: PedirRegistro }): Promise<void> {
  await cerrarVencidas(bd)
  await borrarOrden(bd).catch((e) => console.error('No se pudo borrar el orden de llegada', e?.code ?? e?.name)) // Se intenta de nuevo en unos segundos.
  await traerRegistros(bd, pedirRegistro)
  await prepararPlanes(bd, pedirGrupos)
  await vencerPlanes(bd)
  await borrarVotos(bd)
}

/** El plan que espera a este custodio, si hay. Los votos se piden después, bloque por bloque. */
export async function planParaCustodio(bd: Bd, consulta: Consulta, custodio: number): Promise<{ bloques: number[]; tablas: Tabla[]; avales: Aval[] } | null> {
  const { id } = consulta.config
  const [p] = await bd.consultar(
    `SELECT tablas FROM planes WHERE consulta_id = $1 AND resultado IS NULL
       AND NOT EXISTS (SELECT 1 FROM partes_plan WHERE consulta_id = $1 AND custodio = $2)`, [id, custodio])
  if (!p) return null
  const bloques = await bd.consultar('SELECT numero FROM bloques WHERE consulta_id = $1 ORDER BY numero', [id])
  return { bloques: bloques.map((b) => b.numero), tablas: p.tablas, avales: await leerAvales(bd, id, TABLAS) }
}

export async function recibirAvalDelPlan(bd: Bd, consulta: Consulta, aval: Aval): Promise<void> {
  const { id } = consulta.config
  const [plan] = await bd.consultar('SELECT tablas FROM planes WHERE consulta_id = $1', [id])
  if (!plan) throw new Aviso(404, 'Todavía no hay tablas para abrir.')
  if (!plan.tablas) return // Ya se publicaron o vencieron.
  const bloques = new Map<number, Voto[]>()
  for (const f of await bd.consultar('SELECT bloque, voto FROM votos WHERE consulta_id = $1 AND bloque IS NOT NULL', [id])) {
    const lista = bloques.get(f.bloque)
    if (lista) lista.push(f.voto)
    else bloques.set(f.bloque, [f.voto])
  }
  await guardarAval(bd, consulta, TABLAS, 'tablas', planDe([...bloques.values()], plan.tablas), aval)
}

/** Guarda las partes de un custodio. Con las suficientes publica todas las tablas juntas. */
export async function recibirPartesDelPlan(bd: Bd, consulta: Consulta, custodio: number, partes: ParteApertura[]): Promise<boolean> {
  const { id, umbral, preguntas } = consulta.config
  const [plan] = await bd.consultar('SELECT tablas FROM planes WHERE consulta_id = $1', [id])
  if (!plan) throw new Aviso(404, 'Todavía no hay tablas para abrir.')
  if (!plan.tablas) return true
  const tablas = plan.tablas as Tabla[]
  const votos = (await bd.consultar('SELECT voto FROM votos WHERE consulta_id = $1 AND bloque IS NOT NULL', [id])).map((f) => f.voto as Voto)
  const conjuntos = await sumarTablas(consulta, votos, tablas)
  if (partes.length !== conjuntos.length) throw new Aviso(422, 'Faltan partes de algún grupo.')
  const correctas = await Promise.all(conjuntos.map((c, i) => partes[i]!.custodio === custodio && verificarParte(consulta, c, partes[i]!)))
  if (!correctas.every(Boolean)) throw new Aviso(422, 'La parte del custodio no es válida.')

  return bd.transaccion(async (q) => {
    const [p] = await q.consultar('SELECT resultado IS NOT NULL AS listo FROM planes WHERE consulta_id = $1 FOR UPDATE', [id])
    if (p!.listo) return true
    await q.consultar('INSERT INTO partes_plan (consulta_id, custodio, partes) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
      [id, custodio, JSON.stringify(partes)])
    const todas = (await q.consultar('SELECT partes FROM partes_plan WHERE consulta_id = $1 ORDER BY custodio', [id])).map((f) => f.partes as ParteApertura[])
    if (todas.length < umbral) return false
    if ((await leerAvales(q, id, TABLAS)).length < consulta.config.avales) throw new Aviso(409, 'Faltan firmas de otros custodios.')
    const sumas = await Promise.all(conjuntos.map((c, i) => combinarPartesDeApertura(consulta, c, todas.map((t) => t[i]!))))
    let n = 0
    const resultado: TablaPublicada[] = tablas.map((t) => {
      const grupos = t.grupos.map((g) => ({ nombre: g.nombre, cantidad: g.votos.length }))
      const propias = sumas.slice(n, (n += grupos.length))
      return {
        dimension: t.dimension, grupos,
        preguntas: preguntas.map((p) => {
          const opciones = p.opciones.map((nombre) => ({ nombre, votos: propias.map((s) => s[p.id]![nombre]!) }))
          // Un grupo unánime revela el voto de cada integrante, y ocultar solo ese grupo no alcanza: se deduce del total.
          const oculta = opciones.some((o) => o.votos.some((v, i) => v === grupos[i]!.cantidad))
          return { id: p.id, texto: p.texto, oculta, opciones: oculta ? [] : opciones }
        }),
      }
    })
    // Ya no hace falta saber en qué grupo está cada voto.
    await q.consultar('UPDATE planes SET resultado = $2, tablas = NULL WHERE consulta_id = $1', [id, JSON.stringify(resultado)])
    await q.consultar('DELETE FROM partes_plan WHERE consulta_id = $1', [id])
    return true
  })
}

export type Grupos = { dimensiones: readonly Dimension[]; minimo: number; omitidas: Dimension[]; tablas: TablaPublicada[] | null }

/** `tablas` es null mientras no estén publicadas. */
export async function leerGrupos(bd: Bd, consulta: Consulta): Promise<Grupos | null> {
  const { id, desagregacion } = consulta.config
  if (!desagregacion.dimensiones.length) return null
  const [p] = await bd.consultar('SELECT omitidas, resultado FROM planes WHERE consulta_id = $1', [id])
  return { ...desagregacion, omitidas: p?.omitidas ?? [], tablas: p?.resultado ?? null }
}
