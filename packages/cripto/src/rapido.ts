// Verificador en WebAssembly, repartido entre los núcleos del equipo. Solo para Node: al importarlo queda en uso.
import { readFileSync } from 'node:fs'
import { createPublicKey, verify, type KeyObject } from 'node:crypto'
import { availableParallelism } from 'node:os'
import { Worker } from 'node:worker_threads'
import type { Cifrado } from './base.ts'
import { usarComprobador } from './firmas.ts'
import { usarMotor, type Motor } from './motor.ts'
import { desempaquetarSumas, empaquetarCombinacion, empaquetarParte, empaquetarSumas, empaquetarVotos } from './rapido-formato.ts'

/** El archivo de los custodios lo lleva adentro. Ver apps/custodio/scripts/empaquetar.mjs. */
declare const VERIFICADOR_BASE64: string | undefined

const HILO = `
const { parentPort, workerData } = require('node:worker_threads')
const w = new WebAssembly.Instance(workerData, {}).exports
parentPort.on('message', ({ funcion, datos }) => {
  const p = w.reservar(datos.length)
  new Uint8Array(w.memory.buffer).set(datos, p)
  const r = w[funcion](p, datos.length)
  if (!r) return parentPort.postMessage(null)
  const largo = new DataView(w.memory.buffer).getUint32(r, true)
  const salida = new Uint8Array(w.memory.buffer).slice(r + 4, r + 4 + largo)
  w.liberar(r)
  parentPort.postMessage(salida, [salida.buffer])
})`

type Tarea = { funcion: 'verificar' | 'sumar' | 'partes' | 'combinar'; datos: Uint8Array; bien(r: Uint8Array): void; mal(e: Error): void }
type Hilo = { worker: Worker; tarea?: Tarea | undefined }

/** Hilos que se crean recién cuando hacen falta y no impiden que el proceso termine. */
function crearHilos(modulo: WebAssembly.Module, maximo: number) {
  const hilos = new Set<Hilo>()
  const cola: Tarea[] = []

  const repartir = () => {
    while (cola.length) {
      let libre = [...hilos].find((h) => !h.tarea)
      if (!libre) {
        if (hilos.size >= maximo) return
        try {
          libre = crear()
        } catch (e) {
          if (hilos.size) return // Lo toma alguno de los que ya están.
          for (const t of cola.splice(0)) t.mal(e as Error)
          return
        }
      }
      const t = (libre.tarea = cola.shift()!)
      libre.worker.ref()
      libre.worker.postMessage({ funcion: t.funcion, datos: t.datos })
    }
  }
  const crear = () => {
    const h: Hilo = { worker: new Worker(HILO, { eval: true, workerData: modulo, execArgv: [], env: {} }) }
    const terminar = (f: (t: Tarea) => void) => {
      const t = h.tarea
      h.tarea = undefined
      if (t) f(t)
      repartir()
    }
    h.worker.on('message', (r: Uint8Array | null) => {
      h.worker.unref()
      terminar((t) => (r ? t.bien(r) : t.mal(new Error('Entrada mal armada'))))
    })
    // Un hilo que falla se descarta: el próximo pedido crea otro.
    const caido = (e: Error) => {
      hilos.delete(h)
      terminar((t) => t.mal(e))
    }
    h.worker.on('error', caido)
    h.worker.on('exit', () => caido(new Error('Se cortó un hilo')))
    hilos.add(h)
    return h
  }
  return (funcion: Tarea['funcion'], datos: Uint8Array) => new Promise<Uint8Array>((bien, mal) => {
    cola.push({ funcion, datos, bien, mal })
    repartir()
  })
}

/** Las claves de identidad y de los custodios se repiten en cada firma. Las de los votantes, no. */
const claves = new Map<string, KeyObject>()
function leerClave(hex: string): KeyObject {
  let k = claves.get(hex)
  if (!k) {
    if (claves.size >= 500) claves.clear()
    claves.set(hex, (k = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(hex, 'hex').toString('base64url') }, format: 'jwk' })))
  }
  return k
}

const partir = <T>(lista: readonly T[], tamanio: number): T[][] =>
  Array.from({ length: Math.ceil(lista.length / tamanio) }, (_, i) => lista.slice(i * tamanio, (i + 1) * tamanio))

export function crearMotor(hilos = availableParallelism()): Motor {
  const wasm = typeof VERIFICADOR_BASE64 === 'string'
    ? Buffer.from(VERIFICADOR_BASE64, 'base64')
    : readFileSync(new URL('../nativo/verificador.wasm', import.meta.url))
  const pedir = crearHilos(new WebAssembly.Module(wasm), hilos)

  const motor: Motor = {
    async verificar(consulta, votos) {
      // Tandas chicas: reparten bien el trabajo y no acumulan memoria.
      const tanda = Math.min(100, Math.max(4, Math.ceil(votos.length / hilos)))
      let paquetes: Uint8Array[]
      try {
        paquetes = partir(votos, tanda).map((v) => empaquetarVotos(consulta, v))
      } catch {
        return null // La misma forma que rechaza la versión de referencia.
      }
      const respuestas = await Promise.all(paquetes.map((p) => pedir('verificar', p)))
      const sumas: Cifrado[][] = []
      for (const [i, r] of respuestas.entries()) {
        const cantidad = Math.min(tanda, votos.length - i * tanda)
        if (r.length === cantidad || r.subarray(0, cantidad).some((v) => v !== 1)) return null
        sumas.push(desempaquetarSumas(r.subarray(cantidad)))
      }
      return sumas.length === 1 ? sumas[0]! : (await motor.sumar(sumas, [sumas.map((_, i) => i)]))[0]!
    },
    async sumar(filas, grupos) {
      const columnas = filas[0]!.length
      const TANDA = 2000
      const parciales = await Promise.all(partir(filas, TANDA).map(async (f, n) => {
        const propios = grupos.map((g) => g.filter((i) => i >= n * TANDA && i < (n + 1) * TANDA).map((i) => i - n * TANDA))
        return partir(desempaquetarSumas(await pedir('sumar', empaquetarSumas(f, propios))), columnas)
      }))
      if (parciales.length === 1) return parciales[0]!
      return motor.sumar(parciales.flat(), grupos.map((_, g) => parciales.map((_, n) => n * grupos.length + g)))
    },
    async verificarParte(consulta, conjunto, parte, clave) {
      let datos: Uint8Array
      try {
        datos = empaquetarParte(consulta, conjunto, parte, clave)
      } catch {
        return false
      }
      return (await pedir('partes', datos))[0] === 1
    },
    async combinar(conjunto, partes) {
      const r = await pedir('combinar', empaquetarCombinacion(conjunto, partes))
      const v = new DataView(r.buffer, r.byteOffset)
      return conjunto.sumas.map((_, i) => v.getUint32(i * 4, true))
    },
  }
  return motor
}

// Con VERIFICADOR=referencia se usa el otro programa, unas 20 veces más lento. Sirve para comprobar lo mismo por dos caminos.
if (process.env.VERIFICADOR !== 'referencia') {
  usarMotor(crearMotor())
  usarComprobador((publica, m, firma) => verify(null, m, leerClave(publica), Buffer.from(firma, 'hex')))
}
