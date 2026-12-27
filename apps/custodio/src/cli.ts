import { resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { codigoCorto } from './ceremonia.ts'
import { abrirHerramienta, leerEnlace, porHttp, sumarse } from './herramienta.ts'

const COMANDO = process.argv[1]?.endsWith('custodio.mjs') ? 'node custodio.mjs' : 'npm run custodio --'
const args = process.argv.slice(2)
const enlace = leerEnlace(args[0] ?? '')
const archivo = args[enlace ? 1 : 0]
if (!archivo) {
  console.error(`Uso:
  ${COMANDO} "<enlace de invitación>" <archivo nuevo>   Sumarse a una consulta
  ${COMANDO} <archivo>                                  Continuar`)
  process.exit(2)
}
// npm cambia de carpeta al ejecutar: INIT_CWD es donde estaba la persona.
const ruta = resolve(process.env.INIT_CWD ?? '.', archivo)

const teclado = createInterface({ input: process.stdin, output: process.stdout })
// Leer por líneas, y no con question(), conserva las respuestas que llegan antes de tiempo.
const respuestas = teclado[Symbol.asyncIterator]()
async function confirma(texto: string): Promise<boolean> {
  for (;;) {
    process.stdout.write(`${texto} (s/n) `)
    const { value, done } = await respuestas.next()
    if (done) throw new Error('No hubo respuesta')
    const r = value.trim().toLowerCase()
    if (['s', 'si', 'sí'].includes(r)) return true
    if (['n', 'no'].includes(r)) return false
    console.log('Escribí s para sí o n para no, y Enter.')
  }
}
const fecha = (iso: string) =>
  `${new Date(iso).toLocaleString('es-AR', { dateStyle: 'long', timeStyle: 'short', timeZone: 'America/Argentina/Buenos_Aires' })} (hora argentina)`

try {
  if (enlace) {
    const sigue = await sumarse({
      archivo: ruta, ...enlace, pedir: porHttp(enlace.servidor),
      aceptar: (c, nombre) => {
        console.log(`\n${nombre}, te invitan a custodiar los resultados de:\n\n  ${c.titulo}\n  Organiza: ${c.organizador}`)
        for (const p of c.preguntas) console.log(`  - ${p.texto} ${p.opciones.join(' / ')}`)
        console.log(`  Abre: ${fecha(c.abre)}\n  Cierra: ${fecha(c.cierra)}\n  Custodios: ${c.nombresCustodios.join(', ')}. Hacen falta ${c.umbral}.`)
        const { edadMinima, lugares } = c.requisitos
        console.log(`  Participan: desde ${edadMinima} años, ${lugares.map((l) => l.ciudad ? `${l.ciudad} (${l.provincia})` : l.provincia).join(', ') || 'de todo el país'}`)
        console.log(`  Bloques de ${c.tamanioBloque} votos o más`)
        const { dimensiones, minimo } = c.desagregacion
        console.log(dimensiones.length ? `  Tablas al cierre por ${dimensiones.join(', ')}, en grupos de ${minimo} o más\n` : '  Sin tablas por grupo\n')
        return confirma('¿Aceptás?')
      },
    })
    if (!sigue) process.exit(0)
    console.log(`Tu clave quedó en ${ruta}\nEs secreta: guardala bien y no la mandes a nadie, tampoco al administrador.`)
  }

  const h = await abrirHerramienta(ruta)
  try {
    console.log(`\n${h.nombre}, custodio ${h.numero}: ${h.titulo}`)
    const e = await h.ceremonia((codigo) => {
      console.log(`\nLlamá a los otros custodios y comparen este código:\n\n  ${codigo}\n`)
      return confirma('¿Todos ven exactamente el mismo?')
    })
    if (e.paso !== 'lista') {
      const que = { 'faltan-aportes': 'generar su clave', 'faltan-partes': 'comparar el código', 'faltan-confirmaciones': 'terminar' }[e.paso]
      console.log(`Tu parte está al día. Falta ${que}: ${e.faltan.join(', ')}. Después volvé a ejecutar este comando con tu archivo.`)
    } else {
      console.log(`Clave lista. Huella de la consulta: ${codigoCorto(e.huella)}`)
      const pendientes = await h.pendientes()
      if (!pendientes.length) console.log('Por ahora no hay bloques para abrir.')
      for (const b of pendientes) {
        if (!(await confirma(`¿Abrir el total del bloque ${b.numero}, de ${b.cantidad} votos?`))) continue
        console.log('Verificando los votos…')
        console.log((await h.abrir(b)) ? 'Listo. El bloque quedó abierto.' : 'Listo. Faltan otros custodios.')
      }
      const plan = await h.tablas()
      if (plan) {
        console.log('\nLa consulta cerró. Estas son las tablas por grupo:')
        for (const t of plan.tablas) console.log(`  ${t.dimension}: ${t.grupos.map((g) => `${g.nombre} (${g.votos.length})`).join(', ')}`)
        console.log('Vas a poder abrir este conjunto de tablas y ningún otro.')
        if (await confirma('¿Abrirlas?')) {
          console.log('Verificando los votos y buscando si alguna combinación aísla a alguien…')
          console.log((await h.abrirTablas(plan)) ? 'Listo. Las tablas ya son públicas.' : 'Listo. Faltan otros custodios.')
        }
      }
    }
  } finally {
    h.cerrar()
  }
} catch (error) {
  console.error(`No se pudo continuar: ${error instanceof Error ? error.message : error}`)
  process.exitCode = 1
} finally {
  teclado.close()
}
