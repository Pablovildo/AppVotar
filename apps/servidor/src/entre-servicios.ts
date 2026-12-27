// Lo que se piden identidad y votación cuando corren en servidores distintos. Cada uno conoce del otro
// solo su dirección y su clave pública: ninguno comparte base ni secretos.
import { huella, verificarConsulta, verificarRegistro, type Consulta } from '@appvotar/cripto'
import { createPublicKey, type KeyObject } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { jwtVerify, SignJWT } from 'jose'
import type { Bd } from './bd.ts'
import type { ConsultaVista } from './identidad/servicio.ts'
import type { PedirGrupos, PedirRegistro } from './votacion/tablas.ts'

async function pedir(origen: string, ruta: string, o: { cuerpo?: object; permiso?: string; segundos?: number } = {}): Promise<any> {
  const r = await fetch(new URL(`/api/${ruta}`, origen), {
    redirect: 'error',
    headers: { ...(o.cuerpo && { 'content-type': 'application/json' }), ...(o.permiso && { authorization: `Bearer ${o.permiso}` }) },
    ...(o.cuerpo && { method: 'POST', body: JSON.stringify(o.cuerpo) }),
    signal: AbortSignal.timeout((o.segundos ?? 15) * 1000),
  })
  if (r.status === 404) return null
  if (!r.ok) throw new Error(`${origen} respondió ${r.status}`)
  return r.json()
}

// --- La clave del otro servicio.

const claveDeHex = (hex: string) => createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(hex, 'hex').toString('base64url') }, format: 'jwk' })
type Servicio = 'identidad' | 'votacion'

/**
 * La primera vez se pide por HTTPS y queda guardada. Desde entonces no se acepta otra, aunque el otro servidor cambie.
 * Las personas que operan los servicios comparan el código por teléfono: ver docs/ensayo.md.
 */
export const claveDelOtro = (archivo: string, servicio: Servicio, origen: string) => {
  const guardada = (): string | null => (existsSync(archivo) ? JSON.parse(readFileSync(archivo, 'utf8')).publica : null)
  return {
    guardada,
    async pedir(): Promise<KeyObject> {
      const previa = guardada()
      if (previa) return claveDeHex(previa)
      const publica = (await pedir(origen, `${servicio}/clave`))?.publica
      if (typeof publica !== 'string' || !/^[0-9a-f]{64}$/.test(publica)) throw new Error(`${origen} no entregó su clave`)
      const clave = claveDeHex(publica)
      writeFileSync(archivo, JSON.stringify({ origen, publica }), { mode: 0o600, flag: 'wx' })
      return clave
    },
  }
}

// --- Pedidos firmados de votación a identidad.

const EMISOR = 'appvotar/votacion', DESTINO = 'appvotar/identidad'
export const firmarPedido = (clave: KeyObject, cuerpo: object): Promise<string> =>
  new SignJWT({ cuerpo: huella(cuerpo) }).setProtectedHeader({ alg: 'EdDSA' }).setIssuer(EMISOR).setAudience(DESTINO).setExpirationTime('1m').sign(clave)

/** Devuelve la huella del cuerpo firmado. Lanza un error si la firma no es de votación o venció. */
export async function leerPedido(clave: KeyObject, permiso: string): Promise<string> {
  const { payload } = await jwtVerify(permiso, clave, {
    algorithms: ['EdDSA'], issuer: EMISOR, audience: DESTINO, requiredClaims: ['exp', 'cuerpo'], clockTolerance: 30,
  })
  return String(payload.cuerpo)
}

/** Lo que votación le pide a identidad después del cierre. */
export const clienteDeIdentidad = (origen: string, clave: KeyObject): { pedirGrupos: PedirGrupos; pedirRegistro: PedirRegistro } => ({
  async pedirGrupos(consulta, seudonimos) {
    const cuerpo = { consulta: consulta.config.id, seudonimos }
    const r = await pedir(origen, 'identidad/grupos', { cuerpo, permiso: await firmarPedido(clave, cuerpo), segundos: 300 })
    if (!r) throw new Error('Identidad no conoce esta consulta')
    return r.tablas
  },
  async pedirRegistro(consulta) {
    const r = await pedir(origen, `identidad/registro/${encodeURIComponent(consulta.config.id)}`, { segundos: 120 })
    if (r) verificarRegistro(consulta, r)
    return r
  },
})

/** Después de la hora de cierre se espera este tiempo, para que terminen los pedidos en curso. */
const MARGEN = 60_000

/**
 * Lo que identidad le pide a votación. Comprueba la consulta por su cuenta y se queda con la primera que ve:
 * votación no puede cambiar después los requisitos ni la fecha de cierre.
 */
export const lectorDeConsultas = (bd: Bd, origen: string, clavePropia: string) => {
  const vistas = new Map<string, Consulta>()
  return async (id: string): Promise<ConsultaVista | null> => {
    let consulta = vistas.get(id)
    if (!consulta) {
      let [fila] = await bd.consultar('SELECT consulta FROM consultas_vistas WHERE id = $1', [id])
      if (!fila) {
        const nueva = (await pedir(origen, `votacion/consultas/${encodeURIComponent(id)}`))?.consulta as Consulta | undefined
        if (!nueva) return null
        await verificarConsulta(nueva)
        if (nueva.config.id !== id || nueva.config.habilita !== clavePropia) throw new Error('La consulta no es para este servicio de identidad')
        await bd.consultar('INSERT INTO consultas_vistas (id, consulta) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, JSON.stringify(nueva)])
        ;[fila] = await bd.consultar('SELECT consulta FROM consultas_vistas WHERE id = $1', [id])
      }
      consulta = fila!.consulta as Consulta
      if (vistas.size >= 200) vistas.clear()
      vistas.set(id, consulta)
    }
    const ahora = Date.now(), abre = Date.parse(consulta.config.abre), cierra = Date.parse(consulta.config.cierra)
    return { consulta, abierta: ahora >= abre && ahora < cierra, cerrada: ahora >= cierra + MARGEN }
  }
}
