// Lo único que viaja del servicio de identidad al de votación:
// "el portador puede votar en esta consulta con este seudónimo".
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
