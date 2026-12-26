import { useEffect, useState } from 'react'
import { api, type Panel } from './api.ts'
import { Boton, Error_, Pantalla, useAccion } from './ui.tsx'

/** Solo existe en la demo: permite que una persona haga de votantes, custodios y administrador. */
export function PanelDemo({ volver, verResultados }: { volver: () => void; verResultados: (id: string) => void }) {
  const [p, setP] = useState<Panel>()
  const [aviso, setAviso] = useState('')
  const { ocupado, error, ejecutar } = useAccion()
  const hacer = (f: () => Promise<string>) => ejecutar(async () => {
    setAviso('')
    try {
      setAviso(await f())
    } finally {
      setP(await api.panel())
    }
  })
  useEffect(() => void ejecutar(async () => setP(await api.panel())), [])
  const accion = (texto: string, f: () => Promise<string>) => (
    <button type="button" className="secundario" aria-disabled={ocupado} onClick={() => hacer(f)}>{texto}</button>
  )

  return (
    <Pantalla titulo="Panel de la demo" volver={volver}>
      <p>Acá hacés el papel de los demás. En la aplicación real este panel no existe.</p>
      {p && <>
        <p><strong>{p.titulo}</strong></p>
        <dl className="datos">
          <div><dt>Estado</dt><dd>{p.abierta ? 'Abierta' : 'Cerrada'}</dd></div>
          <div><dt>Votos</dt><dd>{p.votos}</dd></div>
          <div><dt>Sin bloque</dt><dd>{p.sueltos}</dd></div>
        </dl>
      </>}
      <div role="status">{ocupado ? <p className="aviso">Trabajando. Puede tardar unos segundos…</p> : aviso && <p className="bien">{aviso}</p>}</div>
      <Error_>{error}</Error_>
      {p && <>
        {p.abierta && <section>
          <h2>1. Sumar votantes</h2>
          <p>Con {p.tamanioBloque * 2} votos se arma el primer bloque de {p.tamanioBloque}. Siempre queda uno retenido hasta el cierre.</p>
          <div className="botones">
            {accion('Agregar 1 voto', () => api.panelVotos(1).then(() => 'Se agregó 1 voto ficticio.'))}
            {accion('Agregar 50 votos', () => api.panelVotos(50).then(() => 'Se agregaron 50 votos ficticios.'))}
          </div>
        </section>}
        <section>
          <h2>{p.abierta ? '2' : '1'}. Hacer de custodio</h2>
          <p>Hacen falta {p.umbral} de {p.custodios.length} para publicar cada bloque.</p>
          <ul className="custodios">
            {p.custodios.map((c) => (
              <li key={c.numero}>
                <span>Custodio {c.numero}</span>
                {c.pendientes
                  ? accion(`Abrir un bloque (${c.pendientes})`, async () => {
                      const r = await api.panelCustodio(c.numero)
                      return `El custodio ${c.numero} abrió su parte del bloque ${r.bloque}. ${r.publicado ? 'El total ya es público.' : 'Falta otro custodio.'}`
                    })
                  : <span className="ayuda">Sin bloques pendientes</span>}
              </li>
            ))}
          </ul>
        </section>
        <section>
          <h2>{p.abierta ? '3. Cerrar la consulta' : '2. Empezar otra'}</h2>
          {p.abierta
            ? <><p>No se aceptan más votos. El último bloque absorbe a los que quedaron sueltos.</p>
              {accion('Cerrar la consulta', () => api.panelCerrar().then(() => 'La consulta cerró.'))}</>
            : <><p>Crea una consulta igual, con claves nuevas.</p>
              {accion('Crear una nueva ronda', () => api.panelNueva().then(() => 'Se creó una nueva ronda.'))}</>}
        </section>
        <Boton onClick={() => verResultados(p.id)}>Ver resultados</Boton>
      </>}
    </Pantalla>
  )
}
