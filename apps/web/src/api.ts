import type { Consulta, Voto } from '@appvotar/cripto'

/** El servidor respondió que no. El mensaje se puede mostrar tal cual. */
export class ErrorApi extends Error {
  constructor(mensaje: string, readonly codigo?: string) {
    super(mensaje)
  }
}
/** No sabemos si el pedido llegó. */
export class SinConexion extends Error {
  constructor() {
    super('No pudimos conectarnos. Revisá tu conexión y probá de nuevo.')
  }
}

async function pedir<T>(ruta: string, cuerpo?: object): Promise<T> {
  let r: Response
  let datos: any
  try {
    r = await fetch(`/api/${ruta}`, {
      ...(cuerpo && { method: 'POST', body: JSON.stringify(cuerpo), headers: { 'content-type': 'application/json' } }),
      signal: AbortSignal.timeout(30_000),
    })
    datos = await r.json()
  } catch {
    throw new SinConexion()
  }
  if (!r.ok) throw new ErrorApi(datos.mensaje ?? 'Tuvimos un problema. Probá de nuevo.', datos.codigo)
  return datos
}

export type Resumen = { id: string; titulo: string; descripcion: string; organizador: string; abierta: boolean }
export type Resultados = {
  titulo: string; abierta: boolean; tamanioBloque: number; umbral: number; contados: number; enEspera: number
  preguntas: { id: string; texto: string; opciones: { nombre: string; votos: number }[] }[]
}
export type Panel = {
  id: string; titulo: string; abierta: boolean; umbral: number; tamanioBloque: number; votos: number; sueltos: number
  custodios: { numero: number; pendientes: number }[]
}
export type EmailSimulado = { para: string; codigo: string }
export type Permiso = { seudonimo: string; permiso: string }

export const api = {
  consultas: () => pedir<Resumen[]>('votacion/consultas'),
  consulta: (id: string) => pedir<{ consulta: Consulta; abierta: boolean }>(`votacion/consultas/${encodeURIComponent(id)}`),
  comprobantes: (id: string) =>
    pedir<{ comprobantes: string[] }>(`votacion/consultas/${encodeURIComponent(id)}/comprobantes`),
  resultados: (id: string) => pedir<Resultados>(`votacion/consultas/${encodeURIComponent(id)}/resultados`),
  panel: () => pedir<Panel>('demo/'),
  panelVotos: (cantidad: number) => pedir('demo/votos', { cantidad }),
  panelCustodio: (n: number) => pedir<{ bloque: number; publicado: boolean }>(`demo/custodios/${n}`, {}),
  panelCerrar: () => pedir('demo/cierre', {}),
  panelNueva: () => pedir('demo/consulta', {}),
  sesion: () => pedir<{ activa: boolean; email?: string }>('identidad/sesion'),
  salir: () => pedir('identidad/salir', {}),
  verificar: (dni: string) => pedir<{ ficha: string; nombre: string; yaTeniaCuenta: boolean }>('identidad/verificacion', { dni }),
  cuenta: (d: { ficha: string; email: string; clave: string }) => pedir<{ emailSimulado?: EmailSimulado }>('identidad/cuenta', d),
  ingreso: (d: { email: string; clave: string }) => pedir<{ ficha: string; emailSimulado?: EmailSimulado }>('identidad/ingreso', d),
  codigo: (d: { ficha: string; codigo: string }) => pedir('identidad/codigo', d),
  permiso: (consulta: string) => pedir<Permiso>('identidad/permiso', { consulta }),
  estado: (permiso: string) => pedir<{ comprobante: string | null }>('votacion/estado', { permiso }),
  votar: (permiso: string, voto: Voto) => pedir<{ comprobante: string }>('votacion/votos', { permiso, voto }),
}
