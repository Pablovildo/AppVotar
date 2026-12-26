// Revisión de las tablas por grupo. Ver docs/desagregacion.md.
// Una tabla es una forma de repartir los votos en grupos. Restando sumas de varias tablas se
// puede aislar a pocas personas aunque todos los grupos sean grandes: acá se busca ese caso.
import type { ConfigConsulta } from './consulta.ts'

export const DIMENSIONES = ['sexo', 'edad', 'provincia', 'ciudad'] as const
export type Dimension = (typeof DIMENSIONES)[number]
export type Tabla = {
  readonly dimension: Dimension
  readonly grupos: readonly { readonly nombre: string; readonly votos: readonly string[] }[]
}

export class PlanInseguro extends Error {}

/** La revisión crece con el cubo de esta cantidad. Para consultas más grandes, usar bloques más grandes. */
export const MAXIMO_GRUPOS = 800

const respirar = () => new Promise((sigue) => setTimeout(sigue))

/**
 * Lanza `PlanInseguro` si alguna suma, o una combinación de ellas, aísla a menos personas que el mínimo.
 * De a dos tablas la revisión es exacta. Con todas juntas es una búsqueda de `segundos`: no demuestra
 * que el problema no exista.
 */
export async function revisarPlan(
  config: ConfigConsulta, bloques: readonly (readonly string[])[], tablas: readonly Tabla[], segundos = 5,
): Promise<void> {
  const { dimensiones, minimo } = config.desagregacion
  const usadas = tablas.map((t) => t.dimension)
  if (!tablas.length || new Set(usadas).size !== usadas.length || usadas.some((d) => !dimensiones.includes(d)))
    throw new PlanInseguro('Las tablas no son las que anunció la consulta')
  if (bloques.length + tablas.reduce((s, t) => s + t.grupos.length, 0) > MAXIMO_GRUPOS)
    throw new PlanInseguro('Hay demasiados bloques y grupos para revisarlos')

  const lugar = new Map<string, number>()
  for (const v of bloques.flat()) lugar.set(v, lugar.size)
  const total = bloques.reduce((s, b) => s + b.length, 0)
  if (lugar.size !== total) throw new PlanInseguro('Hay votos repetidos entre bloques')

  const repartir = (grupos: readonly (readonly string[])[], piso: number): Int32Array => {
    const r = new Int32Array(total).fill(-1)
    for (const [g, votos] of grupos.entries()) {
      if (votos.length < piso) throw new PlanInseguro('Hay un grupo por debajo del mínimo')
      for (const v of votos) {
        const i = lugar.get(v)
        if (i === undefined || r[i] !== -1) throw new PlanInseguro('Una tabla tiene votos ajenos o repetidos')
        r[i] = g
      }
    }
    if (r.includes(-1)) throw new PlanInseguro('A una tabla le faltan votos')
    return r
  }
  for (const t of tablas) {
    if (t.grupos.length < 2) throw new PlanInseguro('Hay una tabla con un solo grupo')
    if (new Set(t.grupos.map((g) => g.nombre)).size !== t.grupos.length) throw new PlanInseguro('Hay grupos con el mismo nombre')
  }
  const { tamanioBloque } = config
  const repartos = [repartir(bloques, tamanioBloque), ...tablas.map((t) => repartir(t.grupos.map((g) => g.votos), minimo))]
  // Los bloques ya son públicos: una combinación con ellos no puede pedir más que su propio tamaño.
  const conBloques = Math.min(minimo, tamanioBloque)

  for (let i = 0; i < repartos.length; i++)
    for (let j = i + 1; j < repartos.length; j++) {
      if (menorDiferencia(repartos[i]!, repartos[j]!) < (i === 0 ? conBloques : minimo))
        throw new PlanInseguro('Al restar dos tablas se aísla a pocas personas')
      await respirar()
    }
  if ((await buscarAislados(repartos.slice(1), minimo, segundos / 2)) < minimo ||
      (await buscarAislados(repartos, conBloques, segundos / 2)) < conBloques)
    throw new PlanInseguro('Al combinar varias tablas se aísla a pocas personas')
}

const cuantos = (r: Int32Array) => r.reduce((m, g) => Math.max(m, g), -1) + 1

/**
 * Menor cantidad de personas que se puede aislar combinando dos tablas. Cada grupo es un nodo y cada
 * persona une sus dos grupos: la respuesta es el corte mínimo del grafo (Stoer-Wagner), por componente.
 */
export function menorDiferencia(a: Int32Array, b: Int32Array): number {
  const na = cuantos(a)
  const n = na + cuantos(b)
  const w = new Float64Array(n * n)
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!, y = na + b[i]!
    w[x * n + y]!++
    w[y * n + x]!++
  }
  let menor = Infinity
  const vistos = new Set<number>()
  for (let inicio = 0; inicio < n; inicio++) {
    if (vistos.has(inicio)) continue
    const nodos = [inicio]
    vistos.add(inicio)
    for (const u of nodos)
      for (let v = 0; v < n; v++)
        if (w[u * n + v]! > 0 && !vistos.has(v)) {
          vistos.add(v)
          nodos.push(v)
        }
    while (nodos.length > 1) {
      const peso = new Float64Array(n)
      const resto = [...nodos]
      let anterior = -1, ultimo = -1
      while (resto.length) {
        let k = 0
        for (let i = 1; i < resto.length; i++) if (peso[resto[i]!]! > peso[resto[k]!]!) k = i
        anterior = ultimo
        ultimo = resto[k]!
        resto[k] = resto.at(-1)!
        resto.pop()
        for (const v of resto) peso[v]! += w[ultimo * n + v]!
      }
      menor = Math.min(menor, peso[ultimo]!)
      for (const v of nodos) {
        if (v === anterior || v === ultimo) continue
        const suma = w[anterior * n + v]! + w[ultimo * n + v]!
        w[anterior * n + v] = suma
        w[v * n + anterior] = suma
      }
      nodos.splice(nodos.indexOf(ultimo), 1)
    }
  }
  return menor
}

const P = 67_108_859 // Primo menor a 2^26: los productos entran exactos en un número común.
const inverso = (x: number) => {
  let r = 1
  for (let b = x, e = P - 2; e > 0; e = Math.floor(e / 2), b = (b * b) % P) if (e % 2) r = (r * b) % P
  return r
}

/**
 * Juega de atacante: busca combinaciones de todas las tablas que anulen a la mayor cantidad de gente
 * posible y devuelve cuántas personas quedan en la mejor que encontró. Corta apenas baja de `basta`.
 */
export async function buscarAislados(repartos: readonly Int32Array[], basta: number, segundos: number): Promise<number> {
  // Quienes comparten todos los grupos son indistinguibles: forman una celda.
  const celdas = new Map<string, { columnas: number[]; personas: number }>()
  const base: number[] = []
  let columnas = 0
  for (const r of repartos) {
    base.push(columnas)
    columnas += cuantos(r)
  }
  const total = repartos[0]!.length
  for (let i = 0; i < total; i++) {
    const c = repartos.map((r, j) => base[j]! + r[i]!)
    const clave = c.join()
    const celda = celdas.get(clave)
    if (celda) celda.personas++
    else celdas.set(clave, { columnas: c, personas: 1 })
  }
  const lista = [...celdas.values()]

  /** Elige celdas independientes, en orden, para obligarlas a dar cero. */
  const reducir = (orden: typeof lista, hasta: number) => {
    const filas = new Map<number, Float64Array>()
    for (const { columnas: cs } of orden) {
      if (filas.size === hasta) break
      const v = new Float64Array(columnas)
      for (const c of cs) {
        const fila = filas.get(c)
        if (!fila) v[c] = (v[c]! + 1) % P
        else for (let k = 0; k < columnas; k++) if (k !== c && fila[k]) v[k] = (v[k]! + P - fila[k]!) % P
      }
      const pivote = v.findIndex((x) => x !== 0)
      if (pivote < 0) continue
      const f = inverso(v[pivote]!)
      for (let k = 0; k < columnas; k++) v[k] = (v[k]! * f) % P
      for (const fila of filas.values()) {
        const m = fila[pivote]!
        if (m) for (let k = 0; k < columnas; k++) if (v[k]) fila[k] = (fila[k]! + (P - m) * v[k]!) % P
      }
      filas.set(pivote, v)
    }
    return filas
  }
  const rango = reducir(lista, Infinity).size
  let mejor = total
  const fin = performance.now() + segundos * 1000
  do {
    const fuerza = Math.random()
    const orden = lista.map((c) => ({ c, k: c.personas * (-Math.log(1 - Math.random())) ** fuerza })).sort((x, y) => y.k - x.k).map((x) => x.c)
    const filas = reducir(orden, rango - 1)
    for (let libre = 0; libre < columnas; libre++) {
      if (filas.has(libre)) continue
      const coef = (c: number) => (c === libre ? 1 : filas.has(c) ? (P - filas.get(c)![libre]!) % P : 0)
      const quedan = lista.reduce((s, x) => (x.columnas.reduce((t, c) => t + coef(c), 0) % P ? s + x.personas : s), 0)
      if (!quedan) continue // Combinación trivial: no dice nada de nadie.
      mejor = Math.min(mejor, quedan)
      break
    }
    if (mejor < basta) return mejor
    await respirar()
  } while (performance.now() < fin)
  return mejor
}
