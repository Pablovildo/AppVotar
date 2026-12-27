import { createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

const nuevaFirma = () => generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' })

/** El servicio de votación, cuando corre separado, solo tiene la clave con la que firma sus pedidos a identidad. */
export function leerClaveDeVotacion(archivo: string) {
  if (!existsSync(archivo)) writeFileSync(archivo, JSON.stringify({ firma: nuevaFirma() }), { mode: 0o600, flag: 'wx' })
  return createPrivateKey(JSON.parse(readFileSync(archivo, 'utf8')).firma)
}

/** Lee las claves del servidor y las crea la primera vez. Con datos reales van en un gestor de secretos. */
export function leerSecretos(archivo: string) {
  if (!existsSync(archivo))
    writeFileSync(archivo, JSON.stringify({
      dni: randomBytes(32).toString('hex'),
      seudonimos: randomBytes(32).toString('hex'),
      firma: nuevaFirma(),
    }), { mode: 0o600, flag: 'wx' })
  const s = JSON.parse(readFileSync(archivo, 'utf8'))
  return {
    claveDni: Buffer.from(s.dni, 'hex'),
    claveSeudonimos: Buffer.from(s.seudonimos, 'hex'),
    claveFirma: createPrivateKey(s.firma),
  }
}

/** Demo pública: el servidor gratuito no conserva archivos, así que todas las claves salen de una sola, que va en una variable. */
export function derivarSecretos(maestra: string) {
  if (maestra.length < 32) throw new Error('CLAVE_MAESTRA tiene que tener al menos 32 caracteres al azar')
  const derivar = (uso: string) => Buffer.from(hkdfSync('sha256', maestra, '', `appvotar-demo:${uso}`, 32))
  const PKCS8_ED25519 = Buffer.from('302e020100300506032b657004220420', 'hex')
  return {
    claveDni: derivar('dni'),
    claveSeudonimos: derivar('seudonimos'),
    claveFirma: createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, derivar('firma')]), format: 'der', type: 'pkcs8' }),
  }
}
