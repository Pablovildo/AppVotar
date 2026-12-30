// Pasa votos y puntos al formato binario del verificador en WebAssembly. Ver ../nativo/src/lib.rs.
// Todo dato que la versión de referencia rechaza por su forma se rechaza acá, antes de empaquetar.
import type { Conjunto, ParteApertura } from './apertura.ts'
import type { Cifrado } from './base.ts'
import type { Consulta } from './consulta.ts'
import type { Voto } from './voto.ts'

const utf8 = new TextEncoder()
const PUNTO = /^[0-9a-f]{64}$/
const ESCALAR = /^[0-9a-f]{1,64}$/

class Paquete {
  #b = Buffer.allocUnsafe(1 << 14)
  #n = 0
  /** Puede cambiar `#b`: hay que llamarla antes de usarlo, nunca como argumento de una de sus funciones. */
  #lugar(largo: number) {
    if (this.#n + largo > this.#b.length) {
      const b = Buffer.allocUnsafe(Math.max(this.#b.length * 2, this.#n + largo))
      this.#b.copy(b, 0, 0, this.#n)
      this.#b = b
    }
    const desde = this.#n
    this.#n += largo
    return desde
  }
  numero(n: number) {
    const i = this.#lugar(4)
    this.#b.writeUInt32LE(n, i)
  }
  texto(s: string) {
    const t = utf8.encode(s)
    this.numero(t.length)
    const i = this.#lugar(t.length)
    this.#b.set(t, i)
  }
  punto(s: string) {
    if (typeof s !== 'string' || !PUNTO.test(s)) throw new Error('Punto mal formado')
    const i = this.#lugar(32)
    this.#b.write(s, i, 'hex')
  }
  /** En hexadecimal, de mayor a menor y sin ceros adelante. Sale de menor a mayor, en 32 bytes. */
  escalar(s: string) {
    if (typeof s !== 'string' || !ESCALAR.test(s)) throw new Error('Prueba mal formada')
    const i = this.#lugar(32)
    this.#b.write(s.padStart(64, '0'), i, 'hex')
    this.#b.subarray(i, i + 32).reverse()
  }
  get datos(): Uint8Array {
    return this.#b.subarray(0, this.#n)
  }
}

/** Lanza un error si algún voto no tiene la forma exacta que pide la consulta. */
export function empaquetarVotos(c: Consulta, votos: readonly Voto[]): Uint8Array {
  const { preguntas } = c.config
  const p = new Paquete()
  p.punto(c.clavePublica)
  p.texto(c.huella)
  p.numero(preguntas.length)
  for (const { id, opciones } of preguntas) {
    p.texto(id)
    p.numero(opciones.length)
  }
  p.numero(votos.length)
  for (const v of votos) {
    if (typeof v.id !== 'string' || !v.id.trim() || v.consulta !== c.huella || v.respuestas.length !== preguntas.length) throw new Error('Voto mal formado')
    p.texto(v.id)
    for (const [n, { id, opciones }] of preguntas.entries()) {
      const r = v.respuestas[n]!
      if (r.pregunta !== id || r.opciones.length !== opciones.length) throw new Error('Voto mal formado')
      for (const { cifrado, prueba } of r.opciones) {
        if (prueba.length !== 2) throw new Error('Voto mal formado')
        p.punto(cifrado.c1)
        p.punto(cifrado.c2)
        for (const rama of prueba) {
          p.escalar(rama.d)
          p.escalar(rama.r)
        }
      }
      p.escalar(r.pruebaSuma.d)
      p.escalar(r.pruebaSuma.r)
    }
  }
  return p.datos
}

/** `filas[i]` son los cifrados de un voto. Cada grupo dice qué filas suma. */
export function empaquetarSumas(filas: readonly (readonly Cifrado[])[], grupos: readonly (readonly number[])[]): Uint8Array {
  const p = new Paquete()
  const columnas = filas[0]!.length
  p.numero(columnas * 2)
  p.numero(filas.length)
  for (const f of filas) {
    if (f.length !== columnas) throw new Error('Voto mal formado')
    for (const c of f) {
      p.punto(c.c1)
      p.punto(c.c2)
    }
  }
  for (const g of grupos) {
    p.numero(g.length)
    for (const i of g) p.numero(i)
  }
  return p.datos
}

export function empaquetarParte(c: Consulta, conjunto: Conjunto, parte: ParteApertura, clave: string): Uint8Array {
  const p = new Paquete()
  p.texto(c.huella)
  p.texto(conjunto.id)
  p.numero(parte.custodio)
  p.punto(clave)
  p.numero(parte.valores.length)
  for (const [i, { parte: { index, value }, prueba }] of parte.valores.entries()) {
    if (index !== parte.custodio) throw new Error('Parte mal formada')
    p.punto(conjunto.sumas[i]!.c1)
    p.punto(conjunto.sumas[i]!.c2)
    p.punto(value)
    p.escalar(prueba.d)
    p.escalar(prueba.r)
  }
  return p.datos
}

export function empaquetarCombinacion(conjunto: Conjunto, partes: readonly ParteApertura[]): Uint8Array {
  const p = new Paquete()
  p.numero(conjunto.cantidad)
  p.numero(partes.length)
  for (const x of partes) p.numero(x.custodio)
  p.numero(conjunto.sumas.length)
  for (const [i, s] of conjunto.sumas.entries()) {
    p.punto(s.c2)
    for (const x of partes) p.punto(x.valores[i]!.parte.value)
  }
  return p.datos
}

export function desempaquetarSumas(b: Uint8Array): Cifrado[] {
  const h = Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString('hex')
  return Array.from({ length: h.length / 128 }, (_, i) => ({ c1: h.slice(i * 128, i * 128 + 64), c2: h.slice(i * 128 + 64, i * 128 + 128) }) as Cifrado)
}
