// Único módulo que conoce los detalles de la biblioteca criptográfica.
// Si se reemplaza threshold-elgamal por otra auditada, el cambio empieza acá.
import { ristretto255 } from '@noble/curves/ed25519.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { RISTRETTO_GROUP } from 'threshold-elgamal/core'
import type { ElGamalCiphertext } from 'threshold-elgamal/elgamal'
import type { DLEQProof, ProofContext } from 'threshold-elgamal/proofs'

export const GRUPO = RISTRETTO_GROUP
export const VERSION = 'appvotar/v1'

/** Prueba apta para JSON: los números van en hexadecimal. */
export type Prueba = { readonly d: string; readonly r: string }
export type Cifrado = ElGamalCiphertext

const { Point } = ristretto255

/** Escalar aleatorio en 1..q-1. 512 bits reducidos: el sesgo es despreciable. */
export function escalarAleatorio(): bigint {
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(64))
    const n = BigInt('0x' + bytesToHex(bytes)) % GRUPO.q
    if (n !== 0n) return n
  }
}

/** Guarda puntos ya leídos: sumar los mismos votos en varias tablas es mucho más rápido. */
export type Lecturas = Map<string, InstanceType<typeof Point>>

export function sumarCifrados(cifrados: readonly Cifrado[], lecturas: Lecturas = new Map()): Cifrado {
  const leer = (hex: string) => {
    let p = lecturas.get(hex)
    if (!p) lecturas.set(hex, (p = Point.fromHex(hex)))
    return p
  }
  let c1 = Point.ZERO
  let c2 = Point.ZERO
  for (const c of cifrados) {
    c1 = c1.add(leer(c.c1))
    c2 = c2.add(leer(c.c2))
  }
  return { c1: c1.toHex(), c2: c2.toHex() } as Cifrado
}

/** JSON con claves ordenadas, para que el mismo contenido dé siempre el mismo hash. */
export function canonico(valor: unknown): string {
  return JSON.stringify(valor, (_clave, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  )
}

export const huella = (valor: unknown): string => bytesToHex(sha256(utf8ToBytes(canonico(valor))))

export const aPrueba = (p: DLEQProof): Prueba => ({
  d: p.challenge.toString(16),
  r: p.response.toString(16),
})

export function dePrueba(p: Prueba): DLEQProof {
  const leer = (s: unknown) => {
    if (typeof s !== 'string' || !/^[0-9a-f]{1,64}$/.test(s)) throw new Error('Prueba mal formada')
    return BigInt('0x' + s)
  }
  return { challenge: leer(p.d), response: leer(p.r) }
}

/** Ata una prueba a su lugar exacto, para que no pueda copiarse a otro voto o consulta. */
export const contexto = (
  huellaConsulta: string,
  sesion: string,
  etiqueta: string,
  extra: Partial<ProofContext> = {},
): ProofContext => ({
  protocolVersion: VERSION,
  suiteId: GRUPO.name,
  manifestHash: huellaConsulta,
  sessionId: sesion,
  label: etiqueta,
  ...extra,
})
