import type { ConfigConsulta, Consulta, Dimension, PruebaDeBloque, Registro, Requisitos, VotoFirmado } from '@appvotar/cripto'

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

/** Direcciones de los servicios. Vacías: la misma de la página. Se deciden al compilar. */
const IDENTIDAD: string = import.meta.env.VITE_IDENTIDAD ?? ''
const VOTACION: string = import.meta.env.VITE_VOTACION ?? ''
/** Código que resume todos los archivos de la página. No está mientras se desarrolla. */
export const VERSION = document.querySelector<HTMLMetaElement>('meta[name=version]')?.content

export async function pedir<T>(ruta: string, cuerpo?: object, metodo = cuerpo ? 'POST' : 'GET'): Promise<T> {
  // Los datos de la persona van directo a identidad, sin pasar por el servidor que recibe los votos ni por el de la página.
  const aIdentidad = ruta.startsWith('identidad/')
  const conSesion = aIdentidad || ruta.startsWith('admin/')
  let r: Response
  let datos: any
  try {
    r = await fetch(`${aIdentidad ? IDENTIDAD : VOTACION}/api/${ruta}`, {
      ...(conSesion && { credentials: 'include' as const }),
      method: metodo,
      ...(cuerpo && { body: JSON.stringify(cuerpo), headers: { 'content-type': 'application/json' } }),
      signal: AbortSignal.timeout(ruta.startsWith('admin/demo/') ? 100_000 : 30_000),
    })
    datos = await r.json()
  } catch {
    throw new SinConexion()
  }
  if (!r.ok) throw new ErrorApi(datos.mensaje ?? 'Tuvimos un problema. Probá de nuevo.', datos.codigo)
  return datos
}

export type Fase = 'programada' | 'abierta' | 'cerrando' | 'cerrada' | 'cancelada'
export type Resumen = { id: string; titulo: string; descripcion: string; organizador: string; abre: string; cierra: string; requisitos: Requisitos; desagregacion: ConfigConsulta['desagregacion']; fase: Fase; motivo: string | null }
export type Resultados = {
  titulo: string; grupos: Grupos | null; fase: Fase; motivo: string | null; huella: string; custodios: string[]; tamanioBloque: number; umbral: number; avales: number; contados: number; enEspera: number
  /** Personas que habilitó identidad. Se sabe después del cierre. */
  habilitados: number | null
  preguntas: { id: string; texto: string; opciones: { nombre: string; votos: number }[] }[]
}
export type Comprobantes = { consulta: Consulta; fase: Fase; pruebas: PruebaDeBloque[]; contados: string[]; pendientes: string[] }
export type Tabla = {
  dimension: Dimension
  grupos: { nombre: string; cantidad: number }[]
  preguntas: { id: string; texto: string; oculta: boolean; opciones: { nombre: string; votos: number[] }[] }[]
}
export type Grupos = { dimensiones: Dimension[]; minimo: number; omitidas: Dimension[]; tablas: Tabla[] | null }
export type Panel = {
  id: string; titulo: string; estado: string; fase: Fase | 'claves'; umbral: number; avales: number; tamanioBloque: number; votos: number; sueltos: number
  custodios: { numero: number; nombre: string; confirmo: boolean; firmar: number; abrir: number; tablas: 'firmar' | 'abrir' | null; simulado: boolean }[]
}
export type HizoCustodio = { hizo: 'firmo-bloques'; cuantos: number } | { hizo: 'abrio-bloque'; bloque: number; publicado: boolean } | { hizo: 'firmo-tablas' } | { hizo: 'abrio-tablas'; publicado: boolean }
export type EmailSimulado = { para: string; codigo: string }
export type Permiso = { seudonimo: string; permiso: string; habilitacion?: string }

/** Versión para el ensayo con personas: sin panel, con invitación y sin datos propios. Se decide al compilar. */
export const ENSAYO = import.meta.env.MODE === 'ensayo'
const CLAVE_INVITACION = 'invitacion'
/** Dura lo que la pestaña. Si se pierde, alcanza con abrir otra vez el enlace. */
export const invitacion = {
  leer: () => sessionStorage.getItem(CLAVE_INVITACION),
  guardar: (ficha: string) => sessionStorage.setItem(CLAVE_INVITACION, ficha),
}

export const api = {
  invitacion: (ficha: string) => pedir<{ dni: string; email: string }>('identidad/invitacion', { invitacion: ficha }),
  consultas: () => pedir<Resumen[]>('votacion/consultas'),
  consulta: (id: string) => pedir<{ consulta: Consulta; fase: Fase }>(`votacion/consultas/${encodeURIComponent(id)}`),
  comprobantes: (id: string) =>
    pedir<Comprobantes>(`votacion/consultas/${encodeURIComponent(id)}/comprobantes`),
  registro: (id: string) => pedir<{ registro: Registro | null }>(`votacion/consultas/${encodeURIComponent(id)}/registro`),
  resultados: (id: string) => pedir<Resultados>(`votacion/consultas/${encodeURIComponent(id)}/resultados`),
  paneles: () => pedir<{ id: string; titulo: string }[]>('admin/demo/'),
  panel: (id: string) => pedir<Panel>(`admin/demo/${id}`),
  panelClaves: (id: string) => pedir(`admin/demo/${id}/claves`, {}),
  panelVotos: (id: string, cantidad: number) => pedir(`admin/demo/${id}/votos`, { cantidad }),
  panelCustodio: (id: string, n: number) => pedir<HizoCustodio>(`admin/demo/${id}/custodios/${n}`, {}),
  panelCerrar: (id: string) => pedir(`admin/demo/${id}/cierre`, {}),
  panelNueva: () => pedir('admin/demo/', {}),
  sesion: () => pedir<{ activa: boolean; email?: string }>('identidad/sesion'),
  salir: () => pedir('identidad/salir', {}),
  verificar: (dato: { dni: string } | { invitacion: string }) => pedir<{ ficha: string; nombre: string; yaTeniaCuenta: boolean }>('identidad/verificacion', dato),
  cuenta: (d: { ficha: string; email: string; clave: string }) => pedir<{ emailSimulado?: EmailSimulado }>('identidad/cuenta', d),
  ingreso: (d: { email: string; clave: string }) => pedir<{ ficha: string; emailSimulado?: EmailSimulado }>('identidad/ingreso', d),
  codigo: (d: { ficha: string; codigo: string }) => pedir('identidad/codigo', d),
  /** `clave`: solo al votar. Es la mitad pública de una clave de un solo uso, para que identidad la habilite. */
  permiso: (consulta: string, clave?: string) => pedir<Permiso>('identidad/permiso', { consulta, ...(clave && { clave }) }),
  estado: (permiso: string) => pedir<{ comprobante: string | null }>('votacion/estado', { permiso }),
  votar: (permiso: string, v: VotoFirmado) => pedir<{ comprobante: string }>('votacion/votos', { permiso, ...v }),
}
