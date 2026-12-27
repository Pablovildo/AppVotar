import { createPrivateKey, generateKeyPairSync, randomBytes } from 'node:crypto'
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
