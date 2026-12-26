import { createPrivateKey, generateKeyPairSync, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

/** Lee las claves del servidor y las crea la primera vez. Con datos reales van en un gestor de secretos. */
export function leerSecretos(archivo: string) {
  if (!existsSync(archivo))
    writeFileSync(archivo, JSON.stringify({
      dni: randomBytes(32).toString('hex'),
      seudonimos: randomBytes(32).toString('hex'),
      firma: generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }),
    }), { mode: 0o600, flag: 'wx' })
  const s = JSON.parse(readFileSync(archivo, 'utf8'))
  return {
    claveDni: Buffer.from(s.dni, 'hex'),
    claveSeudonimos: Buffer.from(s.seudonimos, 'hex'),
    claveFirma: createPrivateKey(s.firma),
  }
}
