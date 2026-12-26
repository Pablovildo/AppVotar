// Mide los costos que definen la escala. Uso: npm run medir -w packages/cripto
import { cifrarVoto, combinarApertura, verificarVoto } from '../src/index.ts'
import { config, preparar } from '../test/ayuda.ts'

const medir = async (nombre: string, veces: number, f: (i: number) => Promise<unknown>) => {
  const inicio = performance.now()
  for (let i = 0; i < veces; i++) await f(i)
  console.log(`${nombre}: ${((performance.now() - inicio) / veces).toFixed(1)} ms`)
}

const { consulta, custodios } = await preparar()
const eleccion = { p1: 'Plaza', p2: 'Este año' }
const votos = await Promise.all(Array.from({ length: 50 }, (_, i) => cifrarVoto(consulta, `v${i}`, eleccion)))
console.log(`Boleta: ${config.preguntas.length} preguntas de 3 opciones, ${JSON.stringify(votos[0]).length} bytes`)
await medir('Cifrar un voto', 50, (i) => cifrarVoto(consulta, `m${i}`, eleccion))
await medir('Verificar un voto', 50, (i) => verificarVoto(consulta, votos[i]!))
await medir('Un custodio abre 50 votos', 1, () => custodios[0]!.abrir(votos))
const partes = await Promise.all(custodios.slice(0, 2).map((c) => c.abrir(votos)))
await medir('Combinar la apertura de 50 votos', 1, () => combinarApertura(consulta, votos, partes))
