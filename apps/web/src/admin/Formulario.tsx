import { avalesRecomendados, DIMENSIONES, EN_BLANCO, MAXIMO_GRUPOS, PISO_EDAD, PISO_VOTOS, toleranciaDeCustodios } from '@appvotar/cripto'
import { useState, type FormEvent } from 'react'
import { DIMENSION } from '../textos.ts'
import { Boton, Campo, Error_, Pantalla, useAccion } from '../ui.tsx'
import { admin, type Detalle, type Formulario as Datos } from './api.ts'

const PROVINCIAS = [
  'Buenos Aires', 'Ciudad Autónoma de Buenos Aires', 'Catamarca', 'Chaco', 'Chubut', 'Córdoba', 'Corrientes', 'Entre Ríos', 'Formosa', 'Jujuy',
  'La Pampa', 'La Rioja', 'Mendoza', 'Misiones', 'Neuquén', 'Río Negro', 'Salta', 'San Juan', 'San Luis', 'Santa Cruz', 'Santa Fe',
  'Santiago del Estero', 'Tierra del Fuego', 'Tucumán',
]
const DIA = 24 * 3600_000

/** Entre la hora argentina del formulario y la fecha universal que se guarda. */
const aLocal = (iso: string) => new Date(Date.parse(iso) - 3 * 3600_000).toISOString().slice(0, 16)
const aIso = (local: string) => new Date(`${local.slice(0, 16)}:00-03:00`).toISOString()

const inicial = (d?: Detalle): Datos => {
  if (!d) {
    const abre = new Date()
    abre.setMinutes(0, 0, 0)
    return {
      titulo: '', descripcion: '', organizador: '', preguntas: [{ texto: '', opciones: ['', ''] }], ordenAleatorio: false,
      abre: abre.toISOString(), cierra: new Date(abre.getTime() + 14 * DIA).toISOString(),
      requisitos: { edadMinima: 18, lugares: [] }, tamanioBloque: PISO_VOTOS,
      desagregacion: { dimensiones: [], minimo: PISO_VOTOS }, nombresCustodios: ['', '', '', '', ''], umbral: 3, avales: 4,
    }
  }
  const { titulo, descripcion, organizador, preguntas, ordenAleatorio, abre, cierra, requisitos, tamanioBloque, desagregacion, nombresCustodios, umbral, avales } = d.config
  return {
    titulo, descripcion, organizador, ordenAleatorio, abre, cierra, requisitos, tamanioBloque, umbral, avales,
    desagregacion: { ...desagregacion, dimensiones: [...desagregacion.dimensiones] }, nombresCustodios: [...nombresCustodios],
    preguntas: preguntas.map((p) => ({ texto: p.texto, opciones: p.opciones.filter((o) => o !== EN_BLANCO) })),
  }
}

const cambiar = <T,>(lista: readonly T[], i: number, valor: T) => lista.map((x, j) => (j === i ? valor : x))
const quitar = <T,>(lista: readonly T[], i: number) => lista.filter((_, j) => j !== i)

export function Formulario({ detalle, volver, listo }: { detalle?: Detalle | undefined; volver: () => void; listo: (id: string) => void }) {
  const [f, setF] = useState(() => inicial(detalle))
  const { ocupado, error, ejecutar } = useAccion()
  const poner = (c: Partial<Datos>) => setF((x) => ({ ...x, ...c }))
  const { lugares } = f.requisitos
  const ponerPregunta = (i: number, c: Partial<Datos['preguntas'][number]>) => poner({ preguntas: cambiar(f.preguntas, i, { ...f.preguntas[i]!, ...c }) })
  const ponerCustodios = (nombresCustodios: string[]) => {
    const n = nombresCustodios.length
    const minimo = Math.floor(n / 2) + 1
    if (n === f.nombresCustodios.length) return poner({ nombresCustodios })
    // Al cambiar la cantidad se vuelve a lo recomendado.
    poner({ nombresCustodios, umbral: minimo, avales: avalesRecomendados(n, minimo) })
  }
  const minimo = Math.floor(f.nombresCustodios.length / 2) + 1
  const cuantos = f.nombresCustodios.length
  const resiste = toleranciaDeCustodios(cuantos, f.umbral, f.avales)
  const sobran = cuantos - f.avales
  const opciones = (desde: number) => Array.from({ length: cuantos - desde + 1 }, (_, i) => desde + i).map((n) => <option key={n} value={n}>{n} de {cuantos}</option>)
  const agregar = (texto: string, f_: () => void) => <button type="button" className="secundario chico" onClick={f_}>{texto}</button>
  const sacar = (que: string, f_: () => void, texto = 'Quitar') => <button type="button" className="enlace" aria-label={`Quitar ${que}`} onClick={f_}>{texto}</button>

  return (
    <Pantalla titulo={detalle ? 'Editar consulta' : 'Nueva consulta'} volver={volver}>
      <form onSubmit={(e: FormEvent) => {
        e.preventDefault()
        void ejecutar(async () => listo((await admin.guardar(detalle?.id, f)).id))
      }}>
        <Campo nombre="titulo" etiqueta="Título" maxLength={200} value={f.titulo} onChange={(e) => poner({ titulo: e.target.value })} />
        <div className="campo">
          <label htmlFor="descripcion">Descripción</label>
          <textarea id="descripcion" required rows={3} maxLength={2000} value={f.descripcion} onChange={(e) => poner({ descripcion: e.target.value })} />
        </div>
        <Campo nombre="organizador" etiqueta="Quién organiza" maxLength={200} value={f.organizador} onChange={(e) => poner({ organizador: e.target.value })} />

        <h2>Preguntas</h2>
        <p className="ayuda">Cada pregunta suma sola la opción "{EN_BLANCO}".</p>
        {f.preguntas.map((p, i) => (
          <fieldset key={i} className="grupo">
            <legend>Pregunta {i + 1}</legend>
            <Campo nombre={`p${i}`} etiqueta="Texto de la pregunta" maxLength={200} value={p.texto} onChange={(e) => ponerPregunta(i, { texto: e.target.value })} />
            {p.opciones.map((o, j) => (
              <div key={j} className="fila">
                <Campo nombre={`p${i}o${j}`} etiqueta={`Opción ${j + 1}`} maxLength={200} value={o}
                  onChange={(e) => ponerPregunta(i, { opciones: cambiar(p.opciones, j, e.target.value) })} />
                {p.opciones.length > 2 && sacar(`la opción ${j + 1} de la pregunta ${i + 1}`, () => ponerPregunta(i, { opciones: quitar(p.opciones, j) }))}
              </div>
            ))}
            {p.opciones.length < 20 && agregar('Agregar opción', () => ponerPregunta(i, { opciones: [...p.opciones, ''] }))}
            {f.preguntas.length > 1 && <p>{sacar(`la pregunta ${i + 1}`, () => poner({ preguntas: quitar(f.preguntas, i) }), 'Quitar la pregunta')}</p>}
          </fieldset>
        ))}
        {f.preguntas.length < 10 && agregar('Agregar pregunta', () => poner({ preguntas: [...f.preguntas, { texto: '', opciones: ['', ''] }] }))}
        <label className="casilla">
          <input type="checkbox" checked={f.ordenAleatorio} onChange={(e) => poner({ ordenAleatorio: e.target.checked })} />
          <span>Mostrar las opciones en orden al azar, para no favorecer a la primera</span>
        </label>

        <h2>Fechas</h2>
        <p className="ayuda">En hora argentina.</p>
        <Campo nombre="abre" etiqueta="Abre" type="datetime-local" value={aLocal(f.abre)} onChange={(e) => e.target.value && poner({ abre: aIso(e.target.value) })} />
        <Campo nombre="cierra" etiqueta="Cierra" type="datetime-local" value={aLocal(f.cierra)} onChange={(e) => e.target.value && poner({ cierra: aIso(e.target.value) })} />

        <h2>Quién puede participar</h2>
        <Campo nombre="edad" etiqueta="Edad mínima" type="number" min={PISO_EDAD} max={100} value={f.requisitos.edadMinima || ''}
          onChange={(e) => poner({ requisitos: { ...f.requisitos, edadMinima: Number(e.target.value) } })} />
        <p>{lugares.length ? 'Domicilio en el documento:' : 'Puede participar todo el país.'}</p>
        {lugares.map((l, i) => {
          const poner_ = (c: Partial<typeof l>) => poner({ requisitos: { ...f.requisitos, lugares: cambiar(lugares, i, { ...l, ...c }) } })
          return (
            <fieldset key={i} className="grupo">
              <legend>Lugar {i + 1}</legend>
              <div className="campo">
                <label htmlFor={`prov${i}`}>Provincia</label>
                <select id={`prov${i}`} required value={l.provincia} onChange={(e) => poner_({ provincia: e.target.value })}>
                  <option value="">Elegí una</option>
                  {PROVINCIAS.map((p) => <option key={p}>{p}</option>)}
                </select>
              </div>
              <Campo nombre={`ciudad${i}`} etiqueta="Ciudad (opcional)" ayuda="Vacía, vale toda la provincia." required={false} maxLength={200}
                value={l.ciudad} onChange={(e) => poner_({ ciudad: e.target.value })} />
              {sacar(`el lugar ${i + 1}`, () => poner({ requisitos: { ...f.requisitos, lugares: quitar(lugares, i) } }), 'Quitar el lugar')}
            </fieldset>
          )
        })}
        {agregar(lugares.length ? 'Agregar otro lugar' : 'Limitar por lugar', () => poner({ requisitos: { ...f.requisitos, lugares: [...lugares, { provincia: '', ciudad: '' }] } }))}

        <h2>Secreto y resultados</h2>
        <Campo nombre="bloque" etiqueta="Votos por bloque" type="number" min={PISO_VOTOS} max={1_000_000} value={f.tamanioBloque || ''}
          ayuda={`Los resultados se publican de a esta cantidad. Mínimo ${PISO_VOTOS}. Más grande protege más, pero tarda más en mostrar resultados.`}
          onChange={(e) => poner({ tamanioBloque: Number(e.target.value) })} />
        <fieldset className="grupo">
          <legend>Tablas después del cierre</legend>
          <p className="ayuda">Opcional. Muestran cómo votó cada grupo, sin cruzar datos. Se avisa antes de votar. Si esperás más de {(f.tamanioBloque * MAXIMO_GRUPOS * 0.8).toLocaleString('es-AR')} votos, usá bloques más grandes: si no, son demasiados para revisarlas y no se publican.</p>
          {DIMENSIONES.map((d) => (
            <label key={d} className="casilla">
              <input type="checkbox" checked={f.desagregacion.dimensiones.includes(d)} onChange={(e) => poner({ desagregacion: { ...f.desagregacion,
                dimensiones: DIMENSIONES.filter((x) => (x === d ? e.target.checked : f.desagregacion.dimensiones.includes(x))) } })} />
              <span>Por {DIMENSION[d].toLowerCase()}</span>
            </label>
          ))}
          {f.desagregacion.dimensiones.length > 0 && <Campo nombre="minimo" etiqueta="Personas por grupo, como mínimo" type="number" min={PISO_VOTOS} max={1_000_000}
            ayuda="Los grupos más chicos se unen a otros. Si el tema es sensible, conviene un número más alto."
            value={f.desagregacion.minimo || ''} onChange={(e) => poner({ desagregacion: { ...f.desagregacion, minimo: Number(e.target.value) } })} />}
        </fieldset>
        <p><strong>Custodios.</strong> Guardan la clave repartida: solo juntos pueden abrir los totales. Elegí personas u organizaciones independientes entre sí y de quien organiza.</p>
        {f.nombresCustodios.map((n, i) => (
          <div key={i} className="fila">
            <Campo nombre={`custodio${i}`} etiqueta={`Custodio ${i + 1}`} maxLength={200} value={n} onChange={(e) => ponerCustodios(cambiar(f.nombresCustodios, i, e.target.value))} />
            {f.nombresCustodios.length > 3 && sacar(`el custodio ${i + 1}`, () => ponerCustodios(quitar(f.nombresCustodios, i)))}
          </div>
        ))}
        {f.nombresCustodios.length < 9 && agregar('Agregar custodio', () => ponerCustodios([...f.nombresCustodios, '']))}
        <div className="campo">
          <label htmlFor="umbral">Cuántos hacen falta para abrir</label>
          <p id="umbral-ayuda" className="ayuda">Más de la mitad.</p>
          <select id="umbral" aria-describedby="umbral-ayuda" value={f.umbral} onChange={(e) => {
            const umbral = Number(e.target.value)
            poner({ umbral, avales: avalesRecomendados(cuantos, umbral) })
          }}>{opciones(minimo)}</select>
        </div>
        <div className="campo">
          <label htmlFor="avales">Cuántos tienen que firmar antes</label>
          <p id="avales-ayuda" className="ayuda">Antes de abrir, cada custodio firma qué votos vio. Así se controlan entre sí.</p>
          <select id="avales" aria-describedby="avales-ayuda" value={f.avales} onChange={(e) => poner({ avales: Number(e.target.value) })}>{opciones(f.umbral)}</select>
        </div>
        <p className="aviso">{resiste
          ? `El secreto resiste a ${resiste === 1 ? 'un custodio deshonesto' : `${resiste} custodios deshonestos`}, aunque se ${resiste === 1 ? 'alíe' : 'alíen'} con quien maneja el servidor.`
          : 'Un solo custodio deshonesto aliado con quien maneja el servidor podría averiguar votos.'} {sobran
          ? `${sobran === 1 ? 'Puede faltar 1 custodio' : `Pueden faltar ${sobran} custodios`}. Si se pierden más claves, los resultados no se recuperan.`
          : 'No puede faltar ninguno: si uno pierde su clave, los resultados no se recuperan.'}{resiste < 2 || !sobran ? ' Para una consulta real conviene 5 custodios, 3 para abrir y 4 firmas.' : ''}</p>
        <Error_>{error}</Error_>
        <Boton ocupado={ocupado}>Guardar borrador</Boton>
      </form>
    </Pantalla>
  )
}
