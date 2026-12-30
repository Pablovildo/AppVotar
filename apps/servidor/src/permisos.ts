// Lo único que viaja del servicio de identidad al de votación:
// "el portador puede votar en esta consulta con este seudónimo".
import { mensajeHabilitacion, mensajeRegistro, type Registro } from '@appvotar/cripto'
import { createPublicKey, sign, type KeyObject as ClaveNode } from 'node:crypto'
import { jwtVerify, SignJWT, type CryptoKey, type KeyObject } from 'jose'

type Clave = CryptoKey | KeyObject
export type Permiso = { consulta: string; seudonimo: string }

const EMISOR = 'appvotar/identidad'
const DESTINO = 'appvotar/votacion'

export const firmarPermiso = (clave: Clave, p: Permiso): Promise<string> =>
  new SignJWT({ consulta: p.consulta })
    .setProtectedHeader({ alg: 'EdDSA' })
    .setSubject(p.seudonimo)
    .setIssuer(EMISOR)
    .setAudience(DESTINO)
    .setExpirationTime('10m')
    .sign(clave)

export async function leerPermiso(clavePublica: Clave, permiso: string): Promise<Permiso> {
  const { payload } = await jwtVerify(permiso, clavePublica, {
    algorithms: ['EdDSA'],
    issuer: EMISOR,
    audience: DESTINO,
    requiredClaims: ['sub', 'exp', 'consulta'],
  })
  return { consulta: String(payload.consulta), seudonimo: payload.sub! }
}

/** Firma que esa persona puede votar con esa clave. Va guardada junto al voto, y la revisa cada custodio. */
export const habilitar = (clave: ClaveNode, huellaConsulta: string, seudonimo: string, claveDelVotante: string): string =>
  sign(null, mensajeHabilitacion(huellaConsulta, seudonimo, claveDelVotante), clave).toString('hex')

export const firmarRegistro = (clave: ClaveNode, huellaConsulta: string, personas: readonly string[]): Registro =>
  ({ consulta: huellaConsulta, personas, firma: sign(null, mensajeRegistro(huellaConsulta, personas), clave).toString('hex') })

/** La mitad pública, como va en la consulta. */
export const clavePublicaHex = (clave: ClaveNode): string =>
  Buffer.from((clave.type === 'public' ? clave : createPublicKey(clave)).export({ format: 'jwk' }).x!, 'base64url').toString('hex')
