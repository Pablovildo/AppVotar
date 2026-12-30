//! Verificador rápido de votos, para el servidor y los custodios. Hace exactamente lo mismo que
//! `verificarVotoLento` en ../src/voto.ts, que queda como referencia: las pruebas comparan los dos.
//! Solo recibe datos públicos (votos cifrados). Ninguna clave privada entra acá, y por eso puede
//! usar operaciones de tiempo variable.
//!
//! Los datos entran y salen por la memoria de WebAssembly. El formato está en ../src/rapido.ts.

use curve25519_dalek::constants::{RISTRETTO_BASEPOINT_COMPRESSED, RISTRETTO_BASEPOINT_POINT as G};
use curve25519_dalek::ristretto::{CompressedRistretto, RistrettoPoint, VartimeRistrettoPrecomputation};
use curve25519_dalek::scalar::Scalar;
use curve25519_dalek::traits::{Identity, IsIdentity, VartimeMultiscalarMul, VartimePrecomputedMultiscalarMul};
use sha2::{Digest, Sha512};
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

// ---------- Memoria compartida con JavaScript ----------

/// Reserva la entrada. Se libera sola cuando la usa `verificar` o `sumar`.
#[unsafe(no_mangle)]
pub extern "C" fn reservar(largo: usize) -> *mut u8 {
    Box::leak(vec![0u8; largo].into_boxed_slice()).as_mut_ptr()
}

/// Libera una salida: los primeros 4 bytes dicen el largo del resto.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn liberar(p: *mut u8) {
    unsafe {
        let largo = u32::from_le_bytes(*(p as *const [u8; 4])) as usize + 4;
        drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(p, largo)));
    }
}

unsafe fn tomar(p: *mut u8, largo: usize) -> Box<[u8]> {
    unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(p, largo)) }
}

fn entregar(datos: &[u8]) -> *mut u8 {
    let mut v = Vec::with_capacity(datos.len() + 4);
    v.extend_from_slice(&(datos.len() as u32).to_le_bytes());
    v.extend_from_slice(datos);
    Box::leak(v.into_boxed_slice()).as_mut_ptr()
}

struct Lector<'a>(&'a [u8]);
impl<'a> Lector<'a> {
    fn bytes(&mut self, n: usize) -> Option<&'a [u8]> {
        let (a, b) = self.0.split_at_checked(n)?;
        self.0 = b;
        Some(a)
    }
    fn numero(&mut self) -> Option<usize> {
        Some(u32::from_le_bytes(self.bytes(4)?.try_into().ok()?) as usize)
    }
    fn texto(&mut self) -> Option<&'a [u8]> {
        let n = self.numero()?;
        self.bytes(n)
    }
    fn b32(&mut self) -> Option<[u8; 32]> {
        self.bytes(32)?.try_into().ok()
    }
}

// ---------- Pruebas ----------

/// Mismo formato que `encodeForChallenge` de threshold-elgamal: largo de 4 bytes y contenido.
fn campo(t: &mut Vec<u8>, dato: &[u8]) {
    t.extend_from_slice(&(dato.len() as u32).to_be_bytes());
    t.extend_from_slice(dato);
}

struct Consulta<'a> {
    huella: &'a [u8],
    clave: [u8; 32],
    tabla: Tabla,
    preguntas: Vec<(&'a [u8], usize)>,
}

type Tabla = Rc<VartimeRistrettoPrecomputation>;

/// Armar la tabla cuesta un tercio de lo que cuesta verificar un voto: se conserva la última.
fn tabla_de(clave: [u8; 32], pk: RistrettoPoint) -> Tabla {
    thread_local!(static ULTIMA: RefCell<Option<([u8; 32], Tabla)>> = const { RefCell::new(None) });
    ULTIMA.with_borrow_mut(|u| match u {
        Some((k, t)) if *k == clave => t.clone(),
        _ => u.insert((clave, Rc::new(VartimeRistrettoPrecomputation::new([G, pk])))).1.clone(),
    })
}

/// Un compromiso por recalcular es `a·G + b·clave − d·P`. Se guarda su mitad y se duplican todos juntos
/// al final: así una sola inversión sirve para el lote entero.
fn mitad(c: &Consulta, a: Scalar, b: Scalar, d: Scalar, p: RistrettoPoint) -> RistrettoPoint {
    c.tabla.vartime_mixed_multiscalar_mul([a.div_by_2(), b.div_by_2()], [-d.div_by_2()], [p])
}

/// Lo que falta comprobar de una prueba cuando se conozcan los compromisos.
struct Pendiente {
    voto: usize,
    transcripcion: Vec<u8>,
    ramas: usize,
    desafio: Scalar,
}

struct Prueba<'a> {
    voto: usize,
    id: &'a [u8],
    pregunta: &'a [u8],
    /// Vacío en la prueba de la suma.
    opcion: Option<usize>,
    c1: ([u8; 32], RistrettoPoint),
    c2: ([u8; 32], RistrettoPoint),
    /// (valor que afirma, desafío, respuesta)
    ramas: &'a [(u8, Scalar, Scalar)],
}

/// Comienzo de toda transcripción: a qué consulta, voto o apertura y lugar está atada la prueba.
fn contexto(huella: &[u8], sesion: &[u8], etiqueta: &[u8], participante: Option<usize>, opcion: Option<usize>) -> Vec<u8> {
    let mut t = Vec::with_capacity(1024);
    campo(&mut t, b"appvotar/v1");
    campo(&mut t, b"ristretto255");
    campo(&mut t, huella);
    campo(&mut t, sesion);
    campo(&mut t, etiqueta);
    for (nombre, valor) in [("participant", participante), ("coefficient", None), ("voter", None), ("option", opcion.map(|i| i + 1))] {
        campo(&mut t, format!("proof-context/{nombre}-index").as_bytes());
        match valor {
            None => campo(&mut t, &[0]),
            Some(i) => {
                campo(&mut t, &[1]);
                let n = (i as u32).to_be_bytes();
                let desde = n.iter().position(|&b| b != 0).unwrap_or(3);
                campo(&mut t, &n[desde..]);
            }
        }
    }
    campo(&mut t, RISTRETTO_BASEPOINT_COMPRESSED.as_bytes());
    t
}

fn desafio_de(transcripcion: &[u8]) -> Scalar {
    let mut h: [u8; 64] = Sha512::digest(transcripcion).into();
    h.reverse(); // La biblioteca de referencia lo lee como número de mayor a menor.
    Scalar::from_bytes_mod_order_wide(&h)
}

fn preparar(c: &Consulta, p: Prueba, mitades: &mut Vec<RistrettoPoint>) -> Pendiente {
    let mut etiqueta = if p.opcion.is_some() { b"voto/opcion/".to_vec() } else { b"voto/suma/".to_vec() };
    etiqueta.extend_from_slice(p.pregunta);
    let mut t = contexto(c.huella, p.id, &etiqueta, None, p.opcion);
    campo(&mut t, &c.clave);
    campo(&mut t, &p.c1.0);
    campo(&mut t, &p.c2.0);
    let mut valores = (p.ramas.len() as u32).to_be_bytes().to_vec();
    for (valor, _, _) in p.ramas {
        campo(&mut valores, Scalar::from(*valor).as_bytes());
    }
    campo(&mut t, &valores);

    let mut desafio = Scalar::ZERO;
    for &(valor, d, r) in p.ramas {
        desafio += d;
        mitades.push(mitad(c, r, Scalar::ZERO, d, p.c1.1)); // r·G − d·c1
        mitades.push(mitad(c, d * Scalar::from(valor), r, d, p.c2.1)); // r·clave − d·(c2 − valor·G)
    }
    Pendiente { voto: p.voto, transcripcion: t, ramas: p.ramas.len(), desafio }
}

fn cierra(mut p: Pendiente, compromisos: &[CompressedRistretto]) -> bool {
    let mut lista = (p.ramas as u32).to_be_bytes().to_vec();
    for par in compromisos.chunks_exact(2) {
        let mut rama = Vec::with_capacity(72);
        campo(&mut rama, par[0].as_bytes());
        campo(&mut rama, par[1].as_bytes());
        campo(&mut lista, &rama);
    }
    campo(&mut p.transcripcion, &lista);
    desafio_de(&p.transcripcion) == p.desafio
}

fn punto(b: [u8; 32]) -> Option<([u8; 32], RistrettoPoint)> {
    Some((b, CompressedRistretto(b).decompress()?))
}

fn escalar(l: &mut Lector) -> Option<Option<Scalar>> {
    Some(Scalar::from_canonical_bytes(l.b32()?).into())
}

type Par = (RistrettoPoint, RistrettoPoint);

/// Un voto. `None` afuera: la entrada está mal armada. `None` adentro: el voto no es válido.
fn leer_voto<'a>(
    c: &Consulta<'a>, l: &mut Lector<'a>, voto: usize, mitades: &mut Vec<RistrettoPoint>, pendientes: &mut Vec<Pendiente>,
) -> Option<Option<Vec<Par>>> {
    let id = l.texto()?;
    let mut puntos = Vec::new();
    let mut valido = true;
    for &(pregunta, opciones) in &c.preguntas {
        let mut suma = (RistrettoPoint::identity(), RistrettoPoint::identity());
        for i in 0..opciones {
            let (c1, c2) = (punto(l.b32()?), punto(l.b32()?));
            let (d0, r0, d1, r1) = (escalar(l)?, escalar(l)?, escalar(l)?, escalar(l)?);
            let (Some(c1), Some(c2), Some(d0), Some(r0), Some(d1), Some(r1)) = (c1, c2, d0, r0, d1, r1) else {
                valido = false;
                continue;
            };
            if !valido || c1.1.is_identity() {
                valido = false;
                continue;
            }
            suma.0 += c1.1;
            suma.1 += c2.1;
            puntos.push((c1.1, c2.1));
            let ramas = [(0, d0, r0), (1, d1, r1)];
            pendientes.push(preparar(c, Prueba { voto, id, pregunta, opcion: Some(i), c1, c2, ramas: &ramas }, mitades));
        }
        let (d, r) = (escalar(l)?, escalar(l)?);
        let (Some(d), Some(r)) = (d, r) else {
            valido = false;
            continue;
        };
        if !valido || suma.0.is_identity() {
            valido = false;
            continue;
        }
        let (c1, c2) = ((suma.0.compress().0, suma.0), (suma.1.compress().0, suma.1));
        pendientes.push(preparar(c, Prueba { voto, id, pregunta, opcion: None, c1, c2, ramas: &[(1, d, r)] }, mitades));
    }
    Some(valido.then_some(puntos))
}

fn verificar_lote(entrada: &[u8]) -> Option<Vec<u8>> {
    let mut l = Lector(entrada);
    let (clave, pk) = punto(l.b32()?)?;
    if pk.is_identity() {
        return None;
    }
    let huella = l.texto()?;
    let preguntas = (0..l.numero()?).map(|_| Some((l.texto()?, l.numero()?))).collect::<Option<Vec<_>>>()?;
    let columnas: usize = preguntas.iter().map(|p| p.1).sum();
    let c = Consulta { huella, clave, tabla: tabla_de(clave, pk), preguntas };

    let cantidad = l.numero()?;
    let mut validos = vec![0u8; cantidad];
    let mut sumas = vec![(RistrettoPoint::identity(), RistrettoPoint::identity()); columnas];
    let (mut mitades, mut pendientes) = (Vec::new(), Vec::new());
    for (voto, valido) in validos.iter_mut().enumerate() {
        if let Some(puntos) = leer_voto(&c, &mut l, voto, &mut mitades, &mut pendientes)? {
            *valido = 1;
            for (s, p) in sumas.iter_mut().zip(&puntos) {
                s.0 += p.0;
                s.1 += p.1;
            }
        }
    }
    if !l.0.is_empty() {
        return None;
    }
    let compromisos = RistrettoPoint::double_and_compress_batch(&mitades);
    let mut n = 0;
    for p in pendientes {
        let (voto, hasta) = (p.voto, n + p.ramas * 2);
        if !cierra(p, &compromisos[n..hasta]) {
            validos[voto] = 0;
        }
        n = hasta;
    }
    // Las sumas solo sirven si todos los votos son válidos.
    if validos.iter().all(|&v| v == 1) {
        for (a, b) in sumas {
            validos.extend_from_slice(a.compress().as_bytes());
            validos.extend_from_slice(b.compress().as_bytes());
        }
    }
    Some(validos)
}

/// Verifica un lote. Devuelve un byte por voto y, si todos valen, la suma cifrada de cada opción.
/// Cero: la entrada está mal armada.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn verificar(p: *mut u8, largo: usize) -> *mut u8 {
    let entrada = unsafe { tomar(p, largo) };
    verificar_lote(&entrada).map_or(std::ptr::null_mut(), |r| entregar(&r))
}

/// Suma filas de puntos por grupos. Entrada: columnas, filas, puntos, y por cada grupo su cantidad y sus filas.
fn sumar_grupos(entrada: &[u8]) -> Option<Vec<u8>> {
    let mut l = Lector(entrada);
    let (columnas, filas) = (l.numero()?, l.numero()?);
    let puntos = (0..columnas.checked_mul(filas)?).map(|_| Some(punto(l.b32()?)?.1)).collect::<Option<Vec<_>>>()?;
    let mut r = Vec::new();
    while !l.0.is_empty() {
        let mut sumas = vec![RistrettoPoint::identity(); columnas];
        for _ in 0..l.numero()? {
            let desde = l.numero()?.checked_mul(columnas)?;
            for (s, p) in sumas.iter_mut().zip(puntos.get(desde..desde + columnas)?) {
                *s += p;
            }
        }
        for s in sumas {
            r.extend_from_slice(s.compress().as_bytes());
        }
    }
    Some(r)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sumar(p: *mut u8, largo: usize) -> *mut u8 {
    let entrada = unsafe { tomar(p, largo) };
    sumar_grupos(&entrada).map_or(std::ptr::null_mut(), |r| entregar(&r))
}

// ---------- Partes de los custodios ----------

/// Comprueba que cada valor sea la suma cifrada abierta con la clave de ese custodio (Chaum-Pedersen).
/// Entrada: huella, id de apertura, custodio, su clave de verificación, cantidad, y por cada una c1, c2, valor, d, r.
fn verificar_partes(entrada: &[u8]) -> Option<bool> {
    let mut l = Lector(entrada);
    let (huella, apertura, custodio) = (l.texto()?, l.texto()?, l.numero()?);
    let (clave, pk) = punto(l.b32()?)?;
    if pk.is_identity() {
        return None;
    }
    let tabla = tabla_de(clave, pk);
    let (mut mitades, mut pendientes) = (Vec::new(), Vec::new());
    for i in 0..l.numero()? {
        let (c1, c2, valor) = (punto(l.b32()?), punto(l.b32()?), punto(l.b32()?));
        let (d, r) = (escalar(&mut l)?, escalar(&mut l)?);
        let (Some(c1), Some(c2), Some(valor), Some(d), Some(r)) = (c1, c2, valor, d, r) else { return Some(false) };
        if c1.1.is_identity() {
            return Some(false);
        }
        let mut t = contexto(huella, apertura, b"apertura", Some(custodio), Some(i));
        for p in [&c1.0, &c2.0, &clave, &valor.0] {
            campo(&mut t, p);
        }
        let (d2, r2) = (d.div_by_2(), r.div_by_2());
        mitades.push(tabla.vartime_multiscalar_mul([r2, -d2])); // r·G − d·clave
        mitades.push(RistrettoPoint::vartime_multiscalar_mul([r2, -d2], [c1.1, valor.1])); // r·c1 − d·valor
        pendientes.push((t, d));
    }
    if !l.0.is_empty() {
        return None;
    }
    let compromisos = RistrettoPoint::double_and_compress_batch(&mitades);
    Some(pendientes.into_iter().zip(compromisos.chunks_exact(2)).all(|((mut t, d), par)| {
        campo(&mut t, par[0].as_bytes());
        campo(&mut t, par[1].as_bytes());
        desafio_de(&t) == d
    }))
}

/// Devuelve un byte: 1 si todas las partes son correctas.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn partes(p: *mut u8, largo: usize) -> *mut u8 {
    let entrada = unsafe { tomar(p, largo) };
    verificar_partes(&entrada).map_or(std::ptr::null_mut(), |r| entregar(&[r as u8]))
}

/// Junta las partes y encuentra cada total, que está entre 0 y `maximo`.
/// Entrada: máximo, custodios, sus números, cantidad, y por cada suma c2 y el valor de cada custodio.
fn combinar_partes(entrada: &[u8]) -> Option<Vec<u8>> {
    let mut l = Lector(entrada);
    let maximo = l.numero()?;
    let indices = (0..l.numero()?).map(|_| Some(Scalar::from(l.numero()? as u64))).collect::<Option<Vec<_>>>()?;
    // Coeficientes de Lagrange en cero.
    let lambdas: Vec<Scalar> = indices.iter().map(|i| {
        indices.iter().filter(|j| *j != i).fold(Scalar::ONE, |acc, j| acc * j * (j - i).invert())
    }).collect();
    // Pasos de bebé y de gigante: con saltos de √máximo alcanza para revisar todos los valores posibles.
    let salto = maximo.isqrt() + 1;
    let multiplos: Vec<RistrettoPoint> = std::iter::successors(Some(RistrettoPoint::identity()), |p| Some(p + G)).take(salto).collect();
    let chicos: HashMap<[u8; 32], usize> =
        RistrettoPoint::double_and_compress_batch(&multiplos).iter().enumerate().map(|(i, p)| (p.0, i)).collect();
    let gigante = Scalar::from(salto as u64) * G;

    let mut r = Vec::new();
    for _ in 0..l.numero()? {
        let c2 = punto(l.b32()?)?.1;
        let valores = indices.iter().map(|_| Some(punto(l.b32()?)?.1)).collect::<Option<Vec<_>>>()?;
        let total = c2 - RistrettoPoint::vartime_multiscalar_mul(&lambdas, &valores);
        let restos: Vec<RistrettoPoint> = std::iter::successors(Some(total), |p| Some(p - gigante)).take(salto).collect();
        let n = RistrettoPoint::double_and_compress_batch(&restos).iter().enumerate()
            .find_map(|(g, p)| Some(g * salto + chicos.get(&p.0)?)).filter(|n| *n <= maximo)?;
        r.extend_from_slice(&(n as u32).to_le_bytes());
    }
    l.0.is_empty().then_some(r)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn combinar(p: *mut u8, largo: usize) -> *mut u8 {
    let entrada = unsafe { tomar(p, largo) };
    combinar_partes(&entrada).map_or(std::ptr::null_mut(), |r| entregar(&r))
}
