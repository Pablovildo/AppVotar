// Intercambio de partes de clave entre custodios. El servidor solo hace de cartero:
// cada parte viaja cifrada con HPKE (RFC 9180) para su destinatario.
import { huella, type AporteClave, type ConfigConsulta } from '@appvotar/cripto'
import { Aes256Gcm, CipherSuite, DhkemX25519HkdfSha256, HkdfSha256 } from '@hpke/core'

const hpke = new CipherSuite({ kem: new DhkemX25519HkdfSha256(), kdf: new HkdfSha256(), aead: new Aes256Gcm() })
const a64 = (b: ArrayBuffer | Uint8Array) => Buffer.from(b as Uint8Array).toString('base64url')
const de64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64url')).buffer
const bytes = (s: string) => new Uint8Array(new TextEncoder().encode(s)).buffer

export type Participante = { readonly numero: number; readonly aporte: AporteClave; readonly transporte: string }
export type Sobre = { readonly enc: string; readonly ct: string }

export async function nuevoTransporte(): Promise<{ publica: string; privada: string }> {
  const par = await hpke.kem.generateKeyPair()
  return {
    publica: a64(await hpke.kem.serializePublicKey(par.publicKey)),
    privada: a64(await hpke.kem.serializePrivateKey(par.privateKey)),
  }
}

/**
 * Resume todo lo que cada custodio vio. Si el servidor le mostró a alguien una clave o una
 * consulta distinta, los códigos no coinciden. Por eso se comparan por otro medio, y antes
 * de enviar cualquier secreto.
 */
export const resumen = (config: ConfigConsulta, participantes: readonly Participante[]): string =>
  huella({ config, participantes: participantes.map(({ numero, aporte, transporte }) => ({ numero, aporte, transporte })) })
export const codigoCorto = (h: string): string => h.slice(0, 24).toUpperCase().match(/.{4}/g)!.join('-')

const datosAtados = (ceremonia: string, de: number, para: number) => bytes(JSON.stringify([ceremonia, de, para]))

export async function cerrarSobre(transporte: string, ceremonia: string, de: number, para: number, valor: string): Promise<Sobre> {
  const recipientPublicKey = await hpke.kem.deserializePublicKey(de64(transporte))
  const { enc, ct } = await hpke.seal({ recipientPublicKey }, bytes(valor), datosAtados(ceremonia, de, para))
  return { enc: a64(enc), ct: a64(ct) }
}

export async function abrirSobre(privada: string, ceremonia: string, de: number, para: number, s: Sobre): Promise<string> {
  const recipientKey = await hpke.kem.deserializePrivateKey(de64(privada))
  try {
    return new TextDecoder().decode(await hpke.open({ recipientKey, enc: de64(s.enc) }, de64(s.ct), datosAtados(ceremonia, de, para)))
  } catch {
    throw new Error(`No se pudo abrir la parte enviada por el custodio ${de}`)
  }
}
