import { ENSAYO } from './api.ts'
import { Icono } from './Icono.tsx'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'

/** Una pantalla: título con foco (para lectores de pantalla), contenido y botón de volver. */
export function Pantalla(p: { titulo: string; paso?: string; clase?: string; volver?: (() => void) | undefined; children: ReactNode }) {
  const h1 = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    document.title = `${p.titulo} | AppVotar`
    window.scrollTo(0, 0)
    h1.current?.focus()
  }, [p.titulo])
  return (
    <main className={p.clase}>
      {p.volver && <button type="button" className="volver" onClick={p.volver}><Icono de="atras" />Volver</button>}
      {p.paso && <Paso texto={p.paso} />}
      <h1 ref={h1} tabIndex={-1}>{p.titulo}</h1>
      {p.children}
    </main>
  )
}

/** "Paso 2 de 4" con su barra de avance. */
function Paso({ texto }: { texto: string }) {
  const [actual, total] = texto.match(/\d+/g)!.map(Number) as [number, number]
  return (
    <div className="paso">
      {texto}
      <div className="paso-barra" aria-hidden="true">
        {Array.from({ length: total }, (_, i) => <span key={i} className={i < actual ? 'hecho' : undefined} />)}
      </div>
    </div>
  )
}

export const Simulacion = ({ children }: { children?: ReactNode }) => (
  <aside className="simulacion" aria-label="Aviso"><strong>{ENSAYO ? 'Ensayo.' : 'Simulación.'}</strong> No uses datos reales. Los votos no tienen validez. {children}</aside>
)

/** Ejecuta una acción mostrando espera y error, y evita el doble toque. */
export function useAccion() {
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState('')
  const enCurso = useRef(false)
  const ejecutar = async (f: () => Promise<void>) => {
    if (enCurso.current) return
    enCurso.current = true
    setOcupado(true)
    setError('')
    try {
      await f()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Tuvimos un problema. Probá de nuevo.')
    } finally {
      enCurso.current = false
      setOcupado(false)
    }
  }
  return { ocupado, error, ejecutar }
}

export const Error_ = ({ children }: { children: string }) => (
  <div role="alert">{children && <p className="error">{children}</p>}</div>
)

export const Boton = (p: { children: string; ocupado?: boolean; espera?: string; onClick?: () => void }) => (
  <button type={p.onClick ? 'button' : 'submit'} className="principal" aria-disabled={p.ocupado} onClick={p.onClick}>
    {p.ocupado ? (p.espera ?? 'Un momento…') : p.children}
  </button>
)

export function Campo(p: { nombre: string; etiqueta: string; ayuda?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  const { nombre, etiqueta, ayuda, ...resto } = p
  return (
    <div className="campo">
      <label htmlFor={nombre}>{etiqueta}</label>
      {ayuda && <p id={`${nombre}-ayuda`} className="ayuda">{ayuda}</p>}
      <input id={nombre} name={nombre} required aria-describedby={ayuda && `${nombre}-ayuda`} {...resto} />
    </div>
  )
}

export const alEnviar = (f: (datos: Record<string, string>) => void) => (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault()
  f(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>)
}
