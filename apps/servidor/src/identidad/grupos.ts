// Reparte a los votantes en grupos y une los chicos antes de que el dato salga de este servicio.
import type { ConfigConsulta, Dimension, Tabla } from '@appvotar/cripto'

export type Votante = { voto: string; sexo: string; edad: number; ciudad: string; provincia: string }
type Grupo = { nombre: string; votos: string[]; ultimo?: boolean }

export const plano = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase()

/** Agrupa sin importar tildes ni mayúsculas, en orden alfabético. */
function agrupar(votantes: readonly Votante[], dato: (v: Votante) => string): Grupo[] {
  const r = new Map<string, Grupo>()
  for (const v of votantes) {
    const nombre = dato(v).trim()
    const g = r.get(plano(nombre)) ?? { nombre, votos: [] }
    g.votos.push(v.voto)
    r.set(plano(nombre), g)
  }
  return [...r.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
}

/** Pasa los grupos chicos a "resto". Si el resto queda chico, suma el siguiente más chico. */
function juntarChicos(grupos: Grupo[], minimo: number, resto: string, todos: string): Grupo[] {
  const orden = [...grupos].sort((a, b) => a.votos.length - b.votos.length)
  const junto: string[] = []
  while (orden[0] && (orden[0].votos.length < minimo || (junto.length > 0 && junto.length < minimo))) junto.push(...orden.shift()!.votos)
  if (!junto.length) return grupos
  return [...grupos.filter((g) => orden.includes(g)), { nombre: orden.length ? resto : todos, votos: junto, ultimo: true }]
}

function porSexo(votantes: readonly Votante[], minimo: number): Grupo[] {
  const grupos = agrupar(votantes, (v) => v.sexo.toUpperCase())
  for (;;) {
    const [a, b] = [...grupos].sort((x, y) => x.votos.length - y.votos.length)
    if (!a || !b || a.votos.length >= minimo) return grupos
    // Esconder el grupo no alcanza: se deduce restando los otros del total. Se une y se dice en el nombre.
    const nombre = [...a.nombre.split(' y '), ...b.nombre.split(' y ')].sort().join(' y ')
    grupos.splice(grupos.indexOf(a), 1)
    grupos.splice(grupos.indexOf(b), 1, { nombre, votos: [...a.votos, ...b.votos] })
  }
}

function porEdad(votantes: readonly Votante[], minimo: number): Grupo[] {
  const nombre = (desde: number, hasta: number) => (hasta === Infinity ? `${desde} o más` : `${desde} a ${hasta}`)
  const tramos = [[16, 29], [30, 44], [45, 59], [60, Infinity]].map(([desde, hasta]) => ({
    desde: desde!, hasta: hasta!, votos: votantes.filter((v) => v.edad >= desde! && v.edad <= hasta!).map((v) => v.voto),
  }))
  while (tramos.length > 1) {
    const i = tramos.reduce((m, t, k) => (t.votos.length < tramos[m]!.votos.length ? k : m), 0)
    if (tramos[i]!.votos.length >= minimo) break
    const antes = tramos[i - 1], despues = tramos[i + 1]
    const j = !antes || (despues && despues.votos.length < antes.votos.length) ? i : i - 1
    const [a, b] = tramos.slice(j, j + 2) as [(typeof tramos)[0], (typeof tramos)[0]]
    tramos.splice(j, 2, { desde: a.desde, hasta: b.hasta, votos: [...a.votos, ...b.votos] })
  }
  return tramos.map((t) => ({ nombre: nombre(t.desde, t.hasta), votos: t.votos }))
}

const OTRAS = 'Otras provincias'

/** Solo devuelve tablas con dos grupos o más, todos con el mínimo. Los votos van ordenados, sin rastro de la cuenta. */
export function armarTablas({ dimensiones, minimo }: ConfigConsulta['desagregacion'], votantes: readonly Votante[]): Tabla[] {
  const provincias = juntarChicos(agrupar(votantes, (v) => v.provincia), minimo, OTRAS, OTRAS)
  const ciudades = () => {
    const porVoto = new Map(votantes.map((v) => [v.voto, v]))
    return provincias.flatMap((p) => p.ultimo ? [p] : juntarChicos(
      agrupar(p.votos.map((v) => porVoto.get(v)!), (v) => v.ciudad).map((c) => ({ ...c, nombre: `${c.nombre} (${p.nombre})` })),
      minimo, `Resto de ${p.nombre}`, `${p.nombre} (toda la provincia)`))
  }
  const armar: Record<Dimension, () => Grupo[]> = {
    sexo: () => porSexo(votantes, minimo), edad: () => porEdad(votantes, minimo), provincia: () => provincias, ciudad: ciudades,
  }
  return dimensiones
    .map((dimension) => ({ dimension, grupos: armar[dimension]().map((g) => ({ nombre: g.nombre, votos: [...g.votos].sort() })) }))
    .filter((t) => t.grupos.length > 1 && t.grupos.every((g) => g.votos.length >= minimo))
}
