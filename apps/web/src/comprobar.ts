// Comprobaciones que hace el dispositivo, sin creerle al servidor.
import { comprobanteDe, verificarBloque, verificarRegistro, type Registro, type Resultado } from '@appvotar/cripto'
import type { Comprobantes, Resultados } from './api.ts'

const limpio = (s: string) => s.toUpperCase().replace(/[^0-9A-F]/g, '')

export type Situacion =
  | { t: 'comprobado'; custodios: string[] }
  /** Figura como contado, pero la prueba de ese bloque no se publica. Ver docs/requisitos.md, RF-22. */
  | { t: 'contado' }
  | { t: 'registrado' }
  | { t: 'no-figura' }

/** Lanza un error si la prueba publicada no corresponde a los votos que dice contar. */
export async function buscarComprobante(c: Comprobantes, codigo: string): Promise<Situacion> {
  const buscado = limpio(codigo)
  const esta = (lista: string[]) => lista.some((x) => limpio(x) === buscado)
  const prueba = c.pruebas.find((p) => esta(p.votos.map(comprobanteDe)))
  if (prueba) {
    await verificarBloque(c.consulta, prueba).catch(() => {
      throw new Error('La prueba publicada no corresponde a estos votos. Guardá tu comprobante y avisá a los custodios.')
    })
    return { t: 'comprobado', custodios: prueba.avales.map((p) => c.consulta.config.nombresCustodios[p.custodio - 1]!) }
  }
  return { t: esta(c.contados) ? 'contado' : esta(c.pendientes) ? 'registrado' : 'no-figura' }
}

/** Vuelve a calcular los totales desde las partes de los custodios. `false`: algún bloque no tiene prueba publicada. */
export async function comprobarTotales(c: Comprobantes, r: Resultados, registro: Registro | null): Promise<boolean> {
  if (registro) {
    verificarRegistro(c.consulta, registro)
    if (registro.personas.length !== r.habilitados || registro.personas.length < r.contados + r.enEspera)
      throw new Error('Hay más votos que personas habilitadas. Avisá a los custodios.')
  }
  if (c.contados.length) return false
  const bloques: Resultado[] = []
  for (const p of c.pruebas) {
    bloques.push(await verificarBloque(c.consulta, p))
    await new Promise((sigue) => setTimeout(sigue)) // Con muchos bloques, la pantalla sigue respondiendo.
  }
  const coincide = c.consulta.huella === r.huella && c.pruebas.reduce((s, p) => s + p.votos.length, 0) === r.contados &&
    r.preguntas.every((p) => p.opciones.every((o) => bloques.reduce((s, b) => s + b[p.id]![o.nombre]!, 0) === o.votos))
  if (!coincide) throw new Error('Los totales publicados no coinciden con lo que abrieron los custodios. Actualizá la página. Si se repite, avisá a los custodios.')
  return true
}
