// Código de versión de la página: sale del contenido de todos sus archivos. Lo usan quien la compila y quien la comprueba.
import { createHash } from 'node:crypto'

const sha = (d: string | Uint8Array) => createHash('sha256').update(d).digest('hex')
const MARCA = /<meta name="version" content="([0-9A-F-]*)"/g

export const codigoEnPagina = (html: string): string | null => {
  const marcas = [...html.matchAll(MARCA)]
  return marcas.length === 1 ? marcas[0]![1]! : null
}
export const ponerCodigo = (html: string, codigo: string) => html.replace(MARCA, `<meta name="version" content="${codigo}"`)

/** El código va escrito en index.html, así que ese archivo se cuenta como si todavía no lo tuviera. */
export function versionDe(archivos: ReadonlyMap<string, Uint8Array>): string {
  const lista = [...archivos].map(([ruta, d]) => [ruta, sha(ruta === 'index.html' ? ponerCodigo(new TextDecoder().decode(d), '') : d)] as const)
  return sha(JSON.stringify(lista.sort(([a], [b]) => (a < b ? -1 : 1)))).slice(0, 24).toUpperCase().match(/.{4}/g)!.join('-')
}
