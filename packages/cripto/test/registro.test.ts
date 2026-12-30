import { ed25519 } from '@noble/curves/ed25519.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { expect, it } from 'vitest'
import { codigoDePersona, exigirRegistrados, mensajeRegistro, nuevaClaveDeFirma, verificarRegistro, type Consulta, type Registro } from '../src/index.ts'
import { config, identidad } from './ayuda.ts'

const consulta = { config: { ...config, habilita: identidad.publica }, huella: 'a'.repeat(64) } as Consulta
const publicar = (seudonimos: string[], o: { quien?: typeof identidad; huella?: string; orden?: (p: string[]) => string[] } = {}): Registro => {
  const huella = o.huella ?? consulta.huella
  const personas = (o.orden ?? ((p) => p.sort()))(seudonimos.map((s) => codigoDePersona(huella, s)))
  return { consulta: huella, personas, firma: bytesToHex(ed25519.sign(mensajeRegistro(huella, personas), hexToBytes((o.quien ?? identidad).privada))) }
}

it('acepta el registro firmado por identidad y encuentra a cada votante', () => {
  const r = publicar(['ana', 'beto', 'caro'])
  verificarRegistro(consulta, r)
  exigirRegistrados(consulta, r, ['ana', 'caro'])
  expect(() => exigirRegistrados(consulta, r, ['ana', 'nadie'])).toThrow('no figura en el registro')
  expect(JSON.stringify(r)).not.toContain('ana')
  verificarRegistro(consulta, publicar([]))
})

it.each([
  ['firmado por otro', publicar(['ana'], { quien: nuevaClaveDeFirma() })],
  ['de otra consulta', publicar(['ana'], { huella: 'b'.repeat(64) })],
  ['con repetidos', publicar(['ana', 'ana'])],
  ['desordenado', publicar(['ana', 'beto', 'caro'], { orden: (p) => p.sort().reverse() })],
  ['con alguien agregado', { ...publicar(['ana']), personas: [...publicar(['ana']).personas, 'f'.repeat(64)] }],
  ['sin alguien', { ...publicar(['ana', 'beto']), personas: publicar(['ana']).personas }],
])('rechaza un registro %s', (_, r) => expect(() => verificarRegistro(consulta, r)).toThrow('no es válido'))
