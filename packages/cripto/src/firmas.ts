// Firmas Ed25519. Dos usos: los custodios firman qué conjunto de votos aceptaron, y cada voto
// lleva una credencial que solo puede dar el servicio de identidad.
import { ed25519 } from '@noble/curves/ed25519.js'
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js'
import { canonico, huella, VERSION } from './base.ts'
import type { Consulta } from './consulta.ts'
import type { Voto } from './voto.ts'

export type ClaveDeFirma = { readonly publica: string; readonly privada: string }

export function nuevaClaveDeFirma(): ClaveDeFirma {
  const privada = ed25519.utils.randomSecretKey()
  return { publica: bytesToHex(ed25519.getPublicKey(privada)), privada: bytesToHex(privada) }
}
export const publicaDe = (privada: string): string => bytesToHex(ed25519.getPublicKey(hexToBytes(privada)))
export const esClavePublica = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s)

/** El tipo va adentro de lo firmado: una firma no sirve para otra cosa. */
export const mensaje = (tipo: string, ...datos: (string | number)[]) => utf8ToBytes(canonico([`${VERSION}/${tipo}`, ...datos]))
const firmar = (privada: string, m: Uint8Array) => bytesToHex(ed25519.sign(m, hexToBytes(privada)))

type Comprobar = (publica: string, m: Uint8Array, firma: string) => boolean
const conBiblioteca: Comprobar = (publica, m, firma) => ed25519.verify(hexToBytes(firma), m, hexToBytes(publica), { zip215: false })
let comprobar = conBiblioteca
/** En Node se usa la verificación del sistema, unas 20 veces más rápida. Ver rapido.ts. */
export const usarComprobador = (f: Comprobar | undefined): void => void (comprobar = f ?? conBiblioteca)
export const firmaValida: Comprobar = (publica, m, firma) => {
  try {
    return esClavePublica(publica) && /^[0-9a-f]{128}$/.test(firma) && comprobar(publica, m, firma)
  } catch {
    return false
  }
}

// --- Credencial del votante.

/**
 * Prueba de que el voto es de una persona habilitada. El dispositivo crea una clave de un solo uso, identidad la firma,
 * y con ella se firma el voto. Quien recibe los votos no puede fabricar uno, ni aprovechar el permiso de quien no votó.
 */
export type Credencial = { readonly clave: string; readonly habilitacion: string; readonly firma: string }
export type VotoFirmado = { readonly voto: Voto; readonly credencial: Credencial }

/** Lo que firma el servicio de identidad. */
export const mensajeHabilitacion = (huellaConsulta: string, seudonimo: string, clave: string): Uint8Array =>
  mensaje('habilitacion', huellaConsulta, seudonimo, clave)
const mensajeVoto = (consulta: Consulta, voto: Voto) => mensaje('voto', consulta.huella, huella(voto))

export const firmarVoto = (consulta: Consulta, voto: Voto, clave: ClaveDeFirma, habilitacion: string): VotoFirmado =>
  ({ voto, credencial: { clave: clave.publica, habilitacion, firma: firmar(clave.privada, mensajeVoto(consulta, voto)) } })

export function verificarCredencial(consulta: Consulta, { voto, credencial: c }: VotoFirmado): boolean {
  return !!c && firmaValida(consulta.config.habilita, mensajeHabilitacion(consulta.huella, voto.id, c.clave), c.habilitacion) &&
    firmaValida(c.clave, mensajeVoto(consulta, voto), c.firma)
}

// --- Avales de los custodios.

export type TipoDeAval = 'bloque' | 'tablas'
/** "Verifiqué este conjunto de votos y no voy a aceptar otro que se superponga." */
export type Aval = { readonly custodio: number; readonly apertura: string; readonly firma: string }

const mensajeAval = (consulta: Consulta, tipo: TipoDeAval, custodio: number, apertura: string) =>
  mensaje('aval', consulta.huella, tipo, custodio, apertura)

export const firmarAval = (consulta: Consulta, tipo: TipoDeAval, custodio: number, apertura: string, privada: string): Aval =>
  ({ custodio, apertura, firma: firmar(privada, mensajeAval(consulta, tipo, custodio, apertura)) })

export function verificarAval(consulta: Consulta, tipo: TipoDeAval, apertura: string, a: Aval): boolean {
  const publica = consulta.aportes[a.custodio - 1]?.firma
  return publica !== undefined && a.apertura === apertura && firmaValida(publica, mensajeAval(consulta, tipo, a.custodio, apertura), a.firma)
}

/** Lanza un error si no hay suficientes custodios distintos que hayan firmado exactamente este conjunto. */
export function exigirAvales(consulta: Consulta, tipo: TipoDeAval, apertura: string, avales: readonly Aval[]): void {
  const firmaron = new Set(avales.filter((a) => verificarAval(consulta, tipo, apertura, a)).map((a) => a.custodio))
  if (firmaron.size < consulta.config.avales) throw new Error(`Faltan firmas de otros custodios: hay ${firmaron.size} válidas de ${consulta.config.avales}`)
}
