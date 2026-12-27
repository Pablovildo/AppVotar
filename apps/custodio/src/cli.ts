import { resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { codigoCorto } from './ceremonia.ts'
import { comprobarPagina } from './pagina.ts'
import { abrirHerramienta, leerEnlace, porHttp, SinConexion, sumarse } from './herramienta.ts'

const COMANDO = process.argv[1]?.endsWith('custodio.mjs') ? 'node custodio.mjs' : 'npm run custodio --'
const args = process.argv.slice(2)
if (args[0] === 'pagina' && args[1]) {
  try {
    const version = await comprobarPagina(args[1])
    const esperada = args[2]?.toUpperCase()
    console.log(`La página está completa. Versión: ${version}`)
    if (!esperada) console.log('Comparala con la que te dieron por teléfono.')
    else if (esperada === version) console.log('Es la versión esperada.')
    else throw new Error(`Esperabas la versión ${esperada}. No voten desde ahí hasta saber por qué cambió`)
    process.exit(0)
  } catch (e) {
    console.error(`Atención: ${e instanceof Error ? e.message : e}.`)
    process.exit(1)
  }
}
const enlace = leerEnlace(args[0] ?? '')
const archivo = args[enlace ? 1 : 0]
if (!archivo) {
  console.error(`Uso:
  ${COMANDO} "<enlace de invitación>" <archivo nuevo>   Sumarse a una consulta
  ${COMANDO} <archivo>                                  Continuar
  ${COMANDO} pagina <dirección> [versión]              Comprobar la página publicada`)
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
        console.log(`  Abre: ${fecha(c.abre)}\n  Cierra: ${fecha(c.cierra)}\n  Custodios: ${c.nombresCustodios.join(', ')}. Hacen falta ${c.umbral} para abrir, y ${c.avales} firmas.`)
        console.log(`  Código del servicio de identidad: ${codigoCorto(c.habilita)}`)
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
      const rechazados = new Set<number>()
      let sinTablas = false
      let controlados = -1
      /** Si algo no coincide lanza un error, y no se firma ni se abre nada más. */
      const controlar = async () => {
        const r = await h.registro()
        if (!r || r.votos === controlados) return
        controlados = r.votos
        console.log(`\nControl de identidad: declaró ${r.personas} personas habilitadas, y los ${r.votos} votos que firmaste son de personas de esa lista.\nAnotá ese ${r.personas} y pedile a quien organiza que lo explique: no puede superar a las personas invitadas o validadas.`)
      }
      /** Hace todo lo posible con lo que hay. Devuelve a quiénes hay que esperar. */
      const avanzar = async (): Promise<string[]> => {
        for (;;) {
          await controlar()
          let hizo = false
          const p = await h.pendientes()
          for (const b of p.abrir) {
            console.log(`Bloque ${b.numero}: ya firmaron los que hacen falta. Entregando tu parte…`)
            console.log((await h.abrir(b)) ? 'Listo. El bloque quedó abierto.' : 'Listo. Faltan las partes de otros custodios.')
            hizo = true
          }
          for (const b of p.firmar.filter((x) => !rechazados.has(x.numero))) {
            if (!(await confirma(`¿Firmar el bloque ${b.numero}, de ${b.cantidad} votos, y abrir su total cuando firmen los demás?`))) {
              rechazados.add(b.numero)
              continue
            }
            console.log('Verificando los votos…')
            await h.firmar(b)
            console.log('Firmado.')
            hizo = true
          }
          const plan = sinTablas ? null : await h.tablas()
          if (plan?.paso === 'firmar') {
            console.log('\nLa consulta cerró. Estas son las tablas por grupo:')
            for (const t of plan.tablas) console.log(`  ${t.dimension}: ${t.grupos.map((g) => `${g.nombre} (${g.votos.length})`).join(', ')}`)
            console.log('Vas a poder abrir este conjunto de tablas y ningún otro.')
            if (await confirma('¿Firmarlas, y abrirlas cuando firmen los demás?')) {
              console.log('Verificando los votos y buscando si alguna combinación aísla a alguien…')
              await h.firmarTablas(plan)
              console.log('Firmadas.')
              hizo = true
            } else sinTablas = true
          } else if (plan?.paso === 'abrir') {
            console.log('Tablas: ya firmaron los que hacen falta. Entregando tu parte…')
            console.log((await h.abrirTablas(plan)) ? 'Listo. Las tablas ya son públicas.' : 'Listo. Faltan las partes de otros custodios.')
            hizo = true
          }
          if (!hizo) return [...new Set([...p.faltan, ...(plan?.paso === 'esperar' ? plan.faltan : [])])]
        }
      }
      let faltan = await avanzar()
      if (!faltan.length) console.log('No tenés nada más para hacer por ahora.')
      if (controlados < 0 && h.cierra < new Date()) console.log('Falta el registro de identidad, que sale unos minutos después del cierre. Volvé a ejecutar este comando más tarde. Si al día siguiente sigue faltando, avisá a los demás custodios.')
      let avisado = ''
      while (faltan.length) {
        const quienes = faltan.join(', ')
        if (quienes !== avisado) console.log(`\nTodavía no firmaron: ${quienes}. ${process.stdin.isTTY
          ? 'Podés dejar esta ventana abierta: cuando firmen, tu parte se entrega sola. O cerrala y volvé más tarde.' : 'Volvé a ejecutar este comando más tarde.'}`)
        avisado = quienes
        if (!process.stdin.isTTY) break
        await new Promise((sigue) => setTimeout(sigue, 10_000))
        try {
          faltan = await avanzar()
        } catch (e) {
          if (!(e instanceof SinConexion)) throw e
          continue // Un corte pasajero no termina la espera.
        }
        if (!faltan.length) console.log('No tenés nada más para hacer por ahora.')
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
