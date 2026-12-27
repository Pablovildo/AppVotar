import type { ConfigConsulta, Dimension, Requisitos } from '@appvotar/cripto'
import { startAuthentication, startRegistration, WebAuthnError } from '@simplewebauthn/browser'
import { pedir } from '../api.ts'

export type Estado = 'borrador' | 'claves' | 'publicada' | 'cerrada' | 'cancelada'
export type Fase = Estado | 'programada' | 'abierta' | 'cerrando'
export type Formulario = {
  titulo: string; descripcion: string; organizador: string
  preguntas: { texto: string; opciones: string[] }[]
  ordenAleatorio: boolean; abre: string; cierra: string; requisitos: Requisitos
  desagregacion: { dimensiones: Dimension[]; minimo: number }
  tamanioBloque: number; nombresCustodios: string[]; umbral: number; avales: number
}
export type Detalle = {
  id: string; config: ConfigConsulta; estado: Estado; fase: Fase; motivo: string | null; huella: string | null
  custodios: { numero: number; nombre: string; clave: boolean; comparo: boolean; confirmo: boolean }[]
}
export type Invitacion = { numero: number; nombre: string; enlace: string }
export type Entrada = { n: number; momento: string; quien: string; accion: string; detalle: string; huella: string }

const conPasskey = async <T>(f: () => Promise<T>): Promise<T> => {
  try {
    return await f()
  } catch (e) {
    if (e instanceof WebAuthnError || (e instanceof Error && e.name === 'NotAllowedError'))
      throw new Error('No se completó la passkey. Probá de nuevo, y revisá que tu dispositivo tenga bloqueo con huella, rostro o PIN.')
    throw e
  }
}

export const admin = {
  sesion: () => pedir<{ nombre: string | null }>('admin/sesion'),
  salir: () => pedir('admin/salir', {}),
  async alta(alta: string, nombre: string) {
    const { opciones, desafio } = await pedir<any>('admin/alta/opciones', { alta, nombre })
    const respuesta = await conPasskey(() => startRegistration({ optionsJSON: opciones }))
    return pedir<{ nombre: string }>('admin/alta', { desafio, respuesta })
  },
  async ingreso() {
    const { opciones, desafio } = await pedir<any>('admin/ingreso/opciones', {})
    const respuesta = await conPasskey(() => startAuthentication({ optionsJSON: opciones }))
    return pedir<{ nombre: string }>('admin/ingreso', { desafio, respuesta })
  },
  consultas: () => pedir<{ id: string; titulo: string; fase: Fase }[]>('admin/consultas'),
  consulta: (id: string) => pedir<Detalle>(`admin/consultas/${id}`),
  guardar: (id: string | undefined, f: Formulario) =>
    pedir<{ id: string }>(id ? `admin/consultas/${id}` : 'admin/consultas', f, id ? 'PUT' : 'POST'),
  borrar: (id: string) => pedir(`admin/consultas/${id}`, undefined, 'DELETE'),
  claves: (id: string) => pedir<Invitacion[]>(`admin/consultas/${id}/claves`, {}),
  borrador: (id: string) => pedir(`admin/consultas/${id}/borrador`, {}),
  publicar: (id: string) => pedir(`admin/consultas/${id}/publicar`, {}),
  cancelar: (id: string, motivo: string) => pedir(`admin/consultas/${id}/cancelar`, { motivo }),
  invitar: () => pedir<{ enlace: string }>('admin/altas', {}),
  auditoria: () => pedir<{ integra: boolean; entradas: Entrada[] }>('admin/auditoria'),
}
