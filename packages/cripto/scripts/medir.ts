// Mide los costos que definen la escala. Uso: npm run medir -w packages/cripto
import { availableParallelism } from 'node:os'
import { crearMotor } from '../src/rapido.ts'
import { cifrarVoto, combinarApertura, verificarVoto } from '../src/index.ts'
import { abrirEntre, config, firmar, preparar } from '../test/ayuda.ts'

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
const firmados = votos.map((v) => firmar(consulta, v))
await medir('Un custodio revisa y firma 50 votos', 1, () => custodios[0]!.avalar(firmados))
const partes = await abrirEntre(custodios, firmados)
await medir('Combinar la apertura de 50 votos', 1, () => combinarApertura(consulta, votos, partes))

const muchos = Array.from({ length: 1000 }, (_, i) => votos[i % 50]!)
const rapido = crearMotor()
await rapido.verificar(consulta, muchos)
const inicio = performance.now()
await rapido.verificar(consulta, muchos)
console.log(`Verificar en tanda, con ${availableParallelism()} núcleos: ${(1_000_000 / (performance.now() - inicio)).toFixed(0)} votos por segundo`)
