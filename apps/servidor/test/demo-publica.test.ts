import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { archivosEnBase } from '../src/archivos-demo.ts'
import { prepararAdmin } from '../src/admin/servicio.ts'
import { abrirBd } from '../src/bd.ts'
import { crearFastify } from '../src/http.ts'
import { panelDemo } from '../src/panel-demo.ts'
import { clavePublicaHex } from '../src/permisos.ts'
import { derivarSecretos } from '../src/secretos.ts'

it('las claves salen siempre iguales de la clave maestra, y distintas entre sí', () => {
  const maestra = 'a'.repeat(44)
  const [a, b, otra] = [derivarSecretos(maestra), derivarSecretos(maestra), derivarSecretos('b'.repeat(44))]
  expect(clavePublicaHex(a.claveFirma)).toBe(clavePublicaHex(b.claveFirma))
  expect(a.claveDni.equals(b.claveDni)).toBe(true)
  expect(a.claveDni.equals(a.claveSeudonimos)).toBe(false)
  expect(clavePublicaHex(otra.claveFirma)).not.toBe(clavePublicaHex(a.claveFirma))
  expect(() => derivarSecretos('corta')).toThrow('32 caracteres')
})

it('los archivos de los custodios vuelven después de un reinicio sin disco, con el último contenido', async () => {
  const bd = await abrirBd()
  const [antes, despues] = [0, 0].map(() => mkdtempSync(join(tmpdir(), 'demo-'))) as [string, string]
  const guardar = await archivosEnBase(bd, antes)
  mkdirSync(join(antes, 'c1'))
  const escribir = (nombre: string, texto: string) => writeFileSync(join(antes, 'c1', nombre), texto)
  escribir('custodio-1.json', 'viejo')
  await guardar()
  escribir('custodio-1.json', 'nuevo')
  escribir('custodio-1.json.abiertos', 'memoria')
  escribir('custodio-1.json.turno', '123') // Un turno viejo bloquearía al custodio.
  await guardar()
  await archivosEnBase(bd, despues)
  expect(readFileSync(join(despues, 'c1/custodio-1.json'), 'utf8')).toBe('nuevo')
  expect(readFileSync(join(despues, 'c1/custodio-1.json.abiertos'), 'utf8')).toBe('memoria')
  expect(() => readFileSync(join(despues, 'c1/custodio-1.json.turno'))).toThrow()
  await bd.cerrar()
})

it('en la demo pública, el panel es solo de quien administra', async () => {
  const bd = await abrirBd()
  await prepararAdmin(bd)
  const app = crearFastify()
  const noUsar = () => { throw new Error('no se usa') }
  let creadas = 0, guardadas = 0
  await app.register(async (s) => panelDemo(s, {
    bd, soloAdministradores: true, archivoCustodio: noUsar, archivoInvitaciones: noUsar, crearVotantes: noUsar, pedirGrupos: noUsar, pedirRegistro: noUsar,
    nuevaConsulta: async () => void creadas++, alTerminar: async () => void guardadas++,
  }), { prefix: '/p' })
  for (const [method, url] of [['GET', '/p/'], ['POST', '/p/'], ['GET', '/p/x'], ['POST', '/p/x/votos'], ['POST', '/p/x/cierre'], ['POST', '/p/x/custodios/1']] as const)
    for (const cookie of ['', 'admin=inventada'])
      expect((await app.inject({ method, url, headers: { cookie }, ...(method === 'POST' && { payload: {} }) })).statusCode).toBe(401)
  expect(creadas).toBe(0)
  await bd.consultar(`INSERT INTO administradores VALUES ('a', 'Ana', 'c', 'k', 0)`)
  await bd.consultar(`INSERT INTO sesiones_admin VALUES ($1, 'a', now() + interval '1 hour')`, [createHash('sha256').update('ficha').digest('hex')])
  expect((await app.inject({ method: 'POST', url: '/p/', headers: { cookie: 'admin=ficha' }, payload: {} })).statusCode).toBe(200)
  expect([creadas, guardadas]).toEqual([1, 1])
  await app.close()
  await bd.cerrar()
})
