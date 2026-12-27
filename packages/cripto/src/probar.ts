// Cifra una opción y prueba que vale 0 o 1, en el dispositivo de quien vota.
// Produce exactamente las mismas pruebas (CDS94) que `createDisjunctiveProof` de threshold-elgamal, que
// las verifica, pero unas 10 veces más rápido. Quien cifra conoce el azar `k` de c1 = k·G y c2 = k·Y + m·G.
// Por eso cada compromiso se puede calcular solo con los puntos fijos G e Y, que tienen tabla:
//   s·G − d·c1            = (s − d·k)·G
//   s·Y − d·(c2 − j·G)    = (s − d·k)·Y − d·(m − j)·G
import { ristretto255 } from '@noble/curves/ed25519.js'
import { sha512 } from '@noble/hashes/sha2.js'
import { bytesToHex, concatBytes, hexToBytes, numberToBytesBE, numberToBytesLE } from '@noble/curves/utils.js'
import { escalarAleatorio, GRUPO, VERSION, type Cifrado, type Prueba } from './base.ts'

const { Point } = ristretto255
type Punto = InstanceType<typeof Point>
const { q } = GRUPO
const BASE = Point.BASE.toBytes()
const mod = (n: bigint) => ((n % q) + q) % q
const utf8 = new TextEncoder()
const leer = (b: Uint8Array) => BigInt('0x' + bytesToHex(b))

/** Mismo formato que `encodeForChallenge` de la biblioteca: largo de 4 bytes y contenido. */
const campos = (...datos: (Uint8Array | string)[]) => concatBytes(...datos.flatMap((d) => {
  const b = typeof d === 'string' ? utf8.encode(d) : d
  return [numberToBytesBE(b.length, 4), b]
}))
const lista = (datos: Uint8Array[]) => concatBytes(numberToBytesBE(datos.length, 4), campos(...datos))

/** Una multiplicación por cero no es secreta: solo pasa con probabilidad despreciable. */
const por = (p: Punto, n: bigint) => (n === 0n ? Point.ZERO : p.multiply(n))

let ultima: { hex: string; punto: Punto } | undefined
/** La clave de la consulta, con su tabla ya armada. Se puede llamar antes, para que votar sea instantáneo. */
export function prepararClave(hex: string): Punto {
  if (ultima?.hex !== hex) {
    const punto = Point.fromHex(hex)
    if (punto.is0()) throw new Error('La clave de la consulta no es válida')
    ultima = { hex, punto: punto.precompute(5, false) }
  }
  return ultima!.punto
}

export type Lugar = { readonly huella: string; readonly idVoto: string; readonly pregunta: string; /** Vacía en la prueba de la suma. */ readonly opcion?: number }

function transcripcion(l: Lugar): Uint8Array {
  const [cero, uno] = [new Uint8Array([0]), new Uint8Array([1])]
  const indices = ['participant-index', 'coefficient-index', 'voter-index'].flatMap((n) => [`proof-context/${n}`, cero])
  return campos(
    VERSION, GRUPO.name, l.huella, l.idVoto, `voto/${l.opcion === undefined ? 'suma' : 'opcion'}/${l.pregunta}`,
    ...indices, 'proof-context/option-index',
    ...(l.opcion === undefined ? [cero] : [uno, hexToBytes(((n) => n.padStart(n.length + (n.length % 2), '0'))((l.opcion + 1).toString(16)))]))
}

/** Número de un solo uso. Mezcla azar nuevo con el secreto: un generador de azar defectuoso no alcanza para repetirlo. */
const unSoloUso = (secreto: bigint, contexto: Uint8Array) =>
  leer(sha512(campos('appvotar/un-solo-uso', numberToBytesLE(secreto, 32), numberToBytesLE(escalarAleatorio(), 32), contexto))) % q

export function cifrar(clave: string, mensaje: 0n | 1n, azar: bigint): Cifrado {
  const c2 = por(prepararClave(clave), azar)
  return { c1: por(Point.BASE, azar).toHex(), c2: c2.add(mensaje ? Point.BASE : Point.ZERO).toHex() } as Cifrado
}

/** Prueba que `cifrado` contiene alguno de los `valores`, sin decir cuál. */
export function probar(clave: string, mensaje: 0n | 1n, azar: bigint, cifrado: Cifrado, valores: readonly bigint[], lugar: Lugar): Prueba[] {
  const Y = prepararClave(clave)
  const base = concatBytes(transcripcion(lugar), campos(
    BASE, hexToBytes(clave), hexToBytes(cifrado.c1), hexToBytes(cifrado.c2), lista(valores.map((v) => numberToBytesLE(v, 32)))))
  if (!valores.includes(mensaje)) throw new Error('El valor no está entre los permitidos')
  const ramas = valores.map((valor) => {
    const real = valor === mensaje
    const d = real ? 0n : escalarAleatorio()
    // En la rama verdadera es el número de un solo uso. En las otras sale de elegir la respuesta al azar.
    const w = real ? unSoloUso(azar, base) : escalarAleatorio()
    const a2 = por(Y, w)
    return {
      real, d, w,
      compromiso: campos(por(Point.BASE, w).toBytes(), (real ? a2 : a2.subtract(por(Point.BASE, mod(d * (mensaje - valor))))).toBytes()),
    }
  })
  const total = leer(sha512(concatBytes(base, campos(lista(ramas.map((r) => r.compromiso)))))) % q
  const simulados = ramas.reduce((s, r) => s + r.d, 0n)
  return ramas.map((r) => {
    const d = r.real ? mod(total - simulados) : r.d
    return { d: d.toString(16), r: mod(r.w + d * azar).toString(16) }
  })
}
