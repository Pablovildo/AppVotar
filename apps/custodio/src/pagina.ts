// Baja la página publicada y calcula su versión. La puede usar cualquiera: no necesita clave ni permiso.
import { codigoEnPagina, versionDe } from './version.ts'

const RUTA = /^(?!.*(?:^|\/)\.)[\w@.-]+(?:\/[\w@.-]+)*$/
// Se presenta como un navegador: un servidor deshonesto no tendría que poder reconocer a quien comprueba.
const COMO_NAVEGADOR = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  'accept-language': 'es-AR,es;q=0.9',
}

export async function comprobarPagina(direccion: string): Promise<string> {
  const { origin } = new URL(direccion)
  const bajar = async (ruta: string) => {
    const r = await fetch(new URL(ruta, origin), { headers: COMO_NAVEGADOR, redirect: 'manual', signal: AbortSignal.timeout(60_000) }).catch(() => {
      throw new Error(`No se pudo conectar con ${origin}`)
    })
    if (r.status !== 200) throw new Error(`${origin}/${ruta} respondió ${r.status}`)
    // Con estos datos un servidor puede cargar otra cosa sin tocar los archivos.
    for (const h of ['refresh', 'link', 'service-worker-allowed'])
      if (r.headers.has(h)) throw new Error(`${origin}/${ruta} agrega "${h}", que la página original no usa`)
    return new Uint8Array(await r.arrayBuffer())
  }
  const html = await bajar('')
  if (codigoEnPagina(new TextDecoder().decode(html)) === null) throw new Error(`${origin} no muestra un código de versión`)
  let rutas: unknown
  try {
    rutas = JSON.parse(new TextDecoder().decode(await bajar('version.json')))
  } catch (e) {
    throw e instanceof SyntaxError ? new Error(`${origin} no publica la lista de sus archivos`) : e
  }
  if (!Array.isArray(rutas) || rutas.length > 500 || !rutas.includes('index.html') || !rutas.every((r) => typeof r === 'string' && RUTA.test(r)))
    throw new Error('La lista de archivos de la página no es válida')
  const archivos = new Map<string, Uint8Array>([['index.html', html]])
  await Promise.all((rutas as string[]).filter((r) => r !== 'index.html').map(async (r) => archivos.set(r, await bajar(r))))
  const version = versionDe(archivos)
  if (codigoEnPagina(new TextDecoder().decode(html)) !== version)
    throw new Error(`La página dice ser la versión ${codigoEnPagina(new TextDecoder().decode(html))}, pero sus archivos son la ${version}. Alguien los cambió`)
  return version
}
