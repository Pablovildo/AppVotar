// La comprobación de la página publicada, contra un servidor que hace trampa de distintas formas.
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { comprobarPagina } from '../../custodio/src/pagina.ts'
import { leerEnlace } from '../../custodio/src/herramienta.ts'
import { ponerCodigo, versionDe } from '../../custodio/src/version.ts'

const HTML = '<html><meta name="version" content="" /><script src="/assets/a.js"></script></html>'
const bytes = (s: string) => new TextEncoder().encode(s)
let servidor: Server, url: string, sitio: Record<string, string>, extra: Record<string, string>, original: string
const publicar = (archivos: Record<string, string>) => {
  const v = versionDe(new Map(Object.entries(archivos).map(([k, d]) => [k, bytes(d)])))
  sitio = { ...archivos, 'index.html': ponerCodigo(archivos['index.html']!, v), 'version.json': JSON.stringify(Object.keys(archivos)) }
  return v
}
beforeAll(async () => {
  servidor = createServer((p, r) => {
    const d = sitio[p.url!.slice(1) || 'index.html']
    r.writeHead(d === undefined ? 404 : 200, extra).end(d)
  })
  await new Promise<void>((listo) => servidor.listen(0, '127.0.0.1', listo))
  url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`
})
beforeEach(() => {
  extra = {}
  original = publicar({ 'index.html': HTML, 'assets/a.js': 'votar()', 'icono.svg': '<svg/>' })
})
afterAll(() => void servidor.close())

it('calcula la misma versión que quien la compiló, sin importar el orden', async () => {
  expect(original).toMatch(/^([0-9A-F]{4}-){5}[0-9A-F]{4}$/)
  expect(await comprobarPagina(`${url}/#algo`)).toBe(original)
  expect(publicar({ 'icono.svg': '<svg/>', 'assets/a.js': 'votar()', 'index.html': HTML })).toBe(original)
})

it('detecta un archivo cambiado, una página cambiada y un archivo que falta', async () => {
  sitio['assets/a.js'] = 'espiar()'
  await expect(comprobarPagina(url)).rejects.toThrow('Alguien los cambió')
  publicar({ 'index.html': HTML, 'assets/a.js': 'votar()' })
  sitio['index.html'] = sitio['index.html']!.replace('</html>', '<script src="//otro"></script></html>')
  await expect(comprobarPagina(url)).rejects.toThrow('Alguien los cambió')
  delete sitio['assets/a.js']
  await expect(comprobarPagina(url)).rejects.toThrow('respondió 404')
})

it('si el código se recalcula para tapar un cambio, u oculta un archivo, la versión es otra', async () => {
  expect(publicar({ 'index.html': HTML, 'assets/a.js': 'espiar()', 'icono.svg': '<svg/>' })).not.toBe(original)
  expect(await comprobarPagina(url)).not.toBe(original)
  expect(publicar({ 'index.html': HTML, 'icono.svg': '<svg/>' })).not.toBe(original)
})

it('rechaza trucos que no tocan los archivos', async () => {
  for (const h of ['refresh', 'link']) {
    extra = { [h]: 'x' }
    await expect(comprobarPagina(url)).rejects.toThrow(`agrega "${h}"`)
  }
  extra = {}
  const lista = sitio['version.json']!
  for (const mala of ['["../x","index.html"]', '["https://otro/x","index.html"]', '["a.js"]', '{}']) {
    sitio['version.json'] = mala
    await expect(comprobarPagina(url)).rejects.toThrow('no es válida')
  }
  sitio['version.json'] = lista
  // Dos códigos: uno para quien mira y otro para quien comprueba.
  sitio['index.html'] += '<meta name="version" content="AAAA" />'
  await expect(comprobarPagina(url)).rejects.toThrow('no muestra un código')
})

it('el enlace del custodio dice a qué servidor de votación conectarse', () => {
  const i = 'x'.repeat(24)
  expect(leerEnlace(`https://votar.test/#custodio=${i}`)).toEqual({ servidor: 'https://votar.test', invitacion: i })
  expect(leerEnlace(`https://votar.test/#custodio=${i}&servidor=https://votos.test`)).toEqual({ servidor: 'https://votos.test', invitacion: i })
  expect(leerEnlace(`https://votar.test/#custodio=${i}&servidor=http://votos.test`)).toBeNull()
})
