/* =========================================================================
 *  FINAV · Activos Fijos Cafetería — Frontend v2
 * ========================================================================= */
(() => {
'use strict';

const CFG = window.FINAV_CONFIG;
const S = {
  token: sessionStorage.getItem('finav_token'),
  user: JSON.parse(sessionStorage.getItem('finav_user') || 'null'),
  cat: null, camp: null, tomaActual: null, tomaContador: 0,
  listado: [], etiquetas: [], repDep: null, repMov: [], acta: null
};

/* ----------------------------- Utilidades ----------------------------- */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const FMT = new Intl.NumberFormat('es-EC', { style: 'currency', currency: CFG.MONEDA || 'USD' });
const money = n => { n = Number(n) || 0; return n < 0 ? `(${FMT.format(-n)})` : FMT.format(n); }; // negativos en formato contable
const pad = n => String(n).padStart(2, '0');
const hoyISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const mesISO = (k = 0) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + k); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const ahoraTxt = () => new Date().toLocaleString('es-EC');
const formData = form => Object.fromEntries(new FormData(form).entries());
const ubicNombre = c => (S.cat?.ubicaciones.find(u => u.CODIGO === c)?.DESCRIPCION) || c || '';
const esRol = (...r) => r.includes(S.user?.rol);

function toast(msg, tipo = 'ok') {
  const t = $('#toast');
  t.textContent = msg;
  t.className = `toast no-print show ${tipo}`;
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove('show'), tipo === 'err' ? 7000 : 3500);
}
let cargas = 0;
function loading(on) { cargas = Math.max(0, cargas + (on ? 1 : -1)); $('#loader').classList.toggle('hidden', cargas === 0); }

async function api(action, data = {}, silencioso = false) {
  if (!CFG.API_URL || CFG.API_URL.includes('REEMPLAZAR')) throw new Error('Configure API_URL en js/config.js');
  if (!silencioso) loading(true);
  try {
    const res = await fetch(CFG.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // evita preflight CORS con Apps Script
      body: JSON.stringify({ action, token: S.token, ...data })
    });
    const j = await res.json();
    if (!j.ok) { if (j.auth) cerrarSesion(false); throw new Error(j.error || 'Error desconocido'); }
    return j.data;
  } catch (e) {
    if (e instanceof TypeError) throw new Error('Sin conexión con el servidor. Verifique su internet e intente nuevamente.');
    throw e;
  } finally { if (!silencioso) loading(false); }
}
const intentar = fn => (...a) => Promise.resolve().then(() => fn(...a)).catch(e => toast(e.message, 'err'));

/** Reduce la foto (máx. 1280 px, JPEG) antes de enviarla a Drive. */
function comprimirImagen(file, max = 1280, calidad = 0.78) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) return reject(new Error('Seleccione una imagen válida'));
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      const dataUrl = c.toDataURL('image/jpeg', calidad);
      resolve({ mime: 'image/jpeg', base64: dataUrl.split(',')[1], dataUrl });
    };
    img.onerror = () => reject(new Error('No se pudo leer la imagen'));
    img.src = url;
  });
}
function previsualizar(input, imgEl) {
  input.addEventListener('change', async () => {
    imgEl.classList.add('hidden'); input._foto = null;
    if (!input.files[0]) return;
    try { const f = await comprimirImagen(input.files[0]); input._foto = f; imgEl.src = f.dataUrl; imgEl.classList.remove('hidden'); }
    catch (e) { toast(e.message, 'err'); }
  });
}

/**
 * Contenido del QR: SOLO un enlace a la app con un identificador aleatorio (?a=TOKEN).
 * Leído con cualquier cámara no muestra datos del activo: abre la app y exige iniciar sesión.
 */
function urlApp() {
  const u = (CFG.APP_URL || (location.origin + location.pathname)).replace(/index\.html$/, '');
  return u.endsWith('/') ? u : u + '/';
}
const contenidoQR = a => `${urlApp()}?a=${a.QR_TOKEN}`;

/** Dibuja un código QR (SVG escalable, corrección de errores M ≈ 15 %) dentro de un contenedor. */
function dibujarQR(el, texto) {
  const qr = qrcode(0, 'M');
  qr.addData(String(texto));
  qr.make();
  el.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 4, scalable: true }); // zona de silencio de 4 módulos (ISO/IEC 18004)
}

function badge(e) {
  const m = { ACTIVO: 'ok', 'DADO DE BAJA': 'err', NUEVO: 'ok', BUENO: 'ok', REGULAR: 'warn', MALO: 'err', INSERVIBLE: 'err',
    ENCONTRADO: 'ok', 'NO ENCONTRADO': 'err', ABIERTA: 'warn', CERRADA: 'ok', PENDIENTE: 'warn', REGULARIZADO: 'ok' };
  return e ? `<span class="badge badge-${m[e] || 'warn'}">${esc(e)}</span>` : '';
}

function tabla(cols, filas, opts = {}) {
  // cols: [[titulo, fn(row) => html, clase]]
  if (!filas.length) return `<p class="muted">${opts.vacio || 'Sin registros.'}</p>`;
  return `<table><tr>${cols.map(c => `<th>${c[0]}</th>`).join('')}</tr>
    ${filas.map(r => `<tr ${opts.click ? `class="click" data-cod="${esc(r.CODIGO)}"` : ''}>${cols.map(c => `<td class="${c[2] || ''}">${c[1](r)}</td>`).join('')}</tr>`).join('')}
    ${opts.total ? `<tr class="tot">${opts.total}</tr>` : ''}</table>`;
}

function csv(nombre, filas) {
  if (!filas.length) return toast('No hay datos para exportar', 'err');
  const cols = Object.keys(filas[0]).filter(k => typeof filas[0][k] !== 'object');
  const linea = arr => arr.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';');
  const txt = '﻿' + [linea(cols), ...filas.map(a => linea(cols.map(c => a[c])))].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([txt], { type: 'text/csv;charset=utf-8' }));
  a.download = `${nombre}_${hoyISO()}.csv`;
  a.click();
}

/* ------------------------------ Impresión ------------------------------ */
function docHead(titulo, sub = '') {
  return `<div class="doc-head"><img src="assets/logo.png" alt="FINAV"><div class="t">
    <h2>${esc(titulo)}</h2><p>${esc(S.cat?.empresa || CFG.EMPRESA)}${S.cat?.ruc ? ' · RUC ' + esc(S.cat.ruc) : ''}${sub ? ' · ' + esc(sub) : ''}</p>
    <p>Emitido: ${esc(ahoraTxt())} por ${esc(S.user?.nombre)}</p></div></div>`;
}
const firmas = nombres => `<div class="firmas">${nombres.map(n => `<div>${n}</div>`).join('')}</div>`;
function imprimir(html, clase = 'doc') {
  const area = $('#print-area');
  area.className = clase;
  area.innerHTML = clase === 'doc' ? `<div class="doc">${html}</div>` : html;
  setTimeout(() => window.print(), 350);
}

/* ------------------------------ Escáner ------------------------------ */
let scanner = null;
async function abrirEscaner(onCodigo) {
  $('#modal-scan').classList.remove('hidden');
  try {
    const F = window.Html5QrcodeSupportedFormats;
    scanner = new Html5Qrcode('reader', { verbose: false, formatsToSupport: [F.QR_CODE, F.CODE_128],
      experimentalFeatures: { useBarCodeDetectorIfSupported: true } });
    await scanner.start({ facingMode: 'environment' },
      { fps: 12, qrbox: (w, h) => { const l = Math.floor(Math.min(w, h) * 0.7); return { width: l, height: l }; } },
      txt => { cerrarEscaner(); if (navigator.vibrate) navigator.vibrate(80); onCodigo(txt); }, () => {});
  } catch (e) { cerrarEscaner(); toast('No se pudo abrir la cámara: ' + (e.message || e), 'err'); }
}
async function cerrarEscaner() {
  $('#modal-scan').classList.add('hidden');
  if (scanner) { const s = scanner; scanner = null; try { if (s.isScanning) await s.stop(); s.clear(); } catch (e) { /* noop */ } }
}

function abrirModal(titulo, html) { $('#modal-titulo').textContent = titulo; $('#modal-cuerpo').innerHTML = html; $('#modal').classList.remove('hidden'); }
const cerrarModal = () => $('#modal').classList.add('hidden');

/* ------------------------------ Sesión ------------------------------ */
async function login(e) {
  e.preventDefault();
  const btn = $('#form-login button'); btn.disabled = true;
  $('#login-error').textContent = '';
  try {
    const d = formData(e.target);
    const r = await api('login', { usuario: d.usuario, password: d.password });
    S.token = r.token; S.user = r.usuario;
    sessionStorage.setItem('finav_token', S.token);
    sessionStorage.setItem('finav_user', JSON.stringify(S.user));
    e.target.reset();
    await entrar();
  } catch (err) { $('#login-error').textContent = err.message; }
  finally { btn.disabled = false; }
}
function cerrarSesion(avisar = true) {
  if (avisar && S.token) api('logout', {}, true).catch(() => {});
  S.token = null; S.user = null;
  sessionStorage.removeItem('finav_token'); sessionStorage.removeItem('finav_user');
  $('#app').classList.add('hidden'); $('#login').classList.remove('hidden');
}
async function entrar() {
  $('#login').classList.add('hidden'); $('#app').classList.remove('hidden');
  $('#user-nombre').textContent = S.user.nombre; $('#user-rol').textContent = S.user.rol;
  $$('[data-roles]').forEach(el => el.classList.toggle('hidden', !el.dataset.roles.split(',').includes(S.user.rol)));
  try { await cargarCatalogos(); } catch (e) { toast(e.message, 'err'); return; }
  if (S.user.debeCambiar) { $('#aviso-cambio').classList.remove('hidden'); nav('cuenta'); return; }
  const qrPend = sessionStorage.getItem('finav_qr');
  if (qrPend) { sessionStorage.removeItem('finav_qr'); irAConsulta('?a=' + qrPend); } else nav('inicio');
}
async function cargarCatalogos() {
  S.cat = await api('catalogos');
  const optTipos = S.cat.tipos.map(t => `<option value="${esc(t.CODIGO_TIPO)}">${esc(t.CODIGO_TIPO)} – ${esc(t.DESCRIPCION)}</option>`).join('');
  const optUbic = S.cat.ubicaciones.map(u => `<option value="${esc(u.CODIGO)}">${esc(u.DESCRIPCION)}</option>`).join('');
  $('#sel-tipo').innerHTML = '<option value="">Seleccione…</option>' + optTipos;
  $$('.sel-ubic').forEach(s => { s.innerHTML = '<option value="">Seleccione…</option>' + optUbic; });
  $$('.sel-estado').forEach(s => { s.innerHTML = S.cat.estadosFisicos.map(e => `<option ${e === 'BUENO' ? 'selected' : ''}>${e}</option>`).join(''); });
  $$('.sel-tipo-filtro').forEach(s => { s.innerHTML = '<option value="">Todos los tipos</option>' + optTipos; });
  $$('.sel-ubic-filtro').forEach(s => { s.innerHTML = '<option value="">Todas las ubicaciones</option>' + optUbic; });
}

/* ------------------------------ Navegación ------------------------------ */
const TITULOS = { inicio: 'Inicio', registrar: 'Alta de activos', toma: 'Toma física de inventario', consulta: 'Consulta de activos',
  activos: 'Inventario de activos', reportes: 'Reportes y actas', etiquetas: 'Etiquetas', admin: 'Administración', cuenta: 'Mi cuenta' };
function nav(vista) {
  const link = $(`.sidebar a[data-view="${vista}"]`);
  if (!link || link.classList.contains('hidden')) vista = 'inicio';
  if (S.user?.debeCambiar && vista !== 'cuenta') { toast('Primero cambie su contraseña', 'err'); vista = 'cuenta'; }
  $$('.view').forEach(v => v.classList.toggle('hidden', v.id !== 'v-' + vista));
  $$('.sidebar a').forEach(a => a.classList.toggle('active', a.dataset.view === vista));
  $('#titulo-vista').textContent = TITULOS[vista];
  $('#sidebar').classList.remove('open');
  const carga = { inicio: cargarDashboard, activos: cargarListado, admin: cargarAdmin, toma: cargarCampania,
    reportes: cargarCampanias, consulta: () => $('#consulta-q').focus() };
  if (carga[vista]) intentar(carga[vista])();
}

/* ------------------------------ Dashboard ------------------------------ */
async function cargarDashboard() {
  const d = await api('dashboard');
  const c = d.campaniaActiva;
  $('#dash-camp').innerHTML = c ? `<div class="card camp-card"><div class="card-head"><h3>📷 Toma física en curso: ${esc(c.ID_CAMPANIA)} · ${esc(c.NOMBRE)}</h3>
      <button class="btn btn-gold btn-sm" id="dash-ir-toma">Ir a la toma</button></div>${progresoHTML(c)}</div>`
    : (d.ultimaCerrada ? `<div class="card camp-card"><b>Última toma física:</b> ${esc(d.ultimaCerrada.ID_CAMPANIA)} cerrada el ${esc(d.ultimaCerrada.FECHA_CIERRE)} —
      ${esc(d.ultimaCerrada.FALTANTES)} faltante(s) por ${money(d.ultimaCerrada.VALOR_LIBROS_FALTANTES)}, ${esc(d.ultimaCerrada.SOBRANTES)} sobrante(s).</div>` : '');
  $('#dash-ir-toma')?.addEventListener('click', () => nav('toma'));
  $('#kpis').innerHTML = [
    ['Activos vigentes', d.totalActivos, ''],
    ['Costo histórico', money(d.valorAdquisicion), 'gold'],
    ['(-) Dep. acumulada', money(d.depAcumulada), ''],
    ['Valor neto en libros', money(d.valorLibros), 'gold'],
    ['Totalmente depreciados', d.totalmenteDepreciados, ''],
    ['Sobrantes por regularizar', d.sobrantesPendientes, 'gold']
  ].map(([l, v, c2]) => `<div class="kpi ${c2}"><div class="lbl">${l}</div><div class="val">${esc(v)}</div></div>`).join('');

  const max = Math.max(1, ...d.porTipo.map(t => t.valor));
  $('#dash-tipos').innerHTML = d.porTipo.length ? d.porTipo.sort((a, b) => b.valor - a.valor).map(t => `
    <div class="bar-row"><div class="top"><span><b>${esc(t.tipo)}</b> · ${esc(t.cantidad)} activo(s)</span><span>${money(t.valor)} · libros ${money(t.libros)}</span></div>
    <div class="bar"><i style="width:${(t.valor / max * 100).toFixed(1)}%"></i></div></div>`).join('') : '<p class="muted">Aún no hay activos registrados.</p>';

  $('#dash-novedades').innerHTML = `<div class="table-wrap">${tabla([
    ['Fecha', n => esc(n.FECHA)], ['Código', n => `<b>${esc(n.CODIGO)}</b>`], ['Resultado', n => esc(n.RESULTADO)],
    ['Estado', n => badge(n.ESTADO_FISICO)],
    ['', n => n.PENDIENTE_REGULARIZAR && esRol('ADMIN') ? `<button class="btn btn-gold btn-sm" data-reg="${esc(n.CODIGO)}" data-ubic="${esc(n.UBICACION_ENCONTRADA)}" data-camp="${esc(n.ID_CAMPANIA)}">Regularizar</button>` : '']
  ], d.novedades, { vacio: 'Sin novedades.' })}</div>`;
  $$('#dash-novedades [data-reg]').forEach(b => b.addEventListener('click', intentar(async () => {
    const r = await api('consultar', { q: b.dataset.reg });
    trasladoModal(r.activo, { ubicacion: b.dataset.ubic, documento: b.dataset.camp, observaciones: 'Regularización por toma física ' + b.dataset.camp }, cargarDashboard);
  })));
}

/* ------------------------------ Alta ------------------------------ */
function actualizarCodigoPrevio() {
  const t = S.cat?.tipos.find(x => x.CODIGO_TIPO === $('#sel-tipo').value);
  if (!t) { $('#codigo-previo').textContent = '—'; return; }
  $('#codigo-previo').textContent = `${S.cat.prefijo}-${t.CODIGO_TIPO}-${String(Number(t.ULTIMO_SECUENCIAL || 0) + 1).padStart(S.cat.digitos, '0')}`;
  $('#inp-vida').value = t.VIDA_UTIL_ANIOS;
  infoDep();
}
function infoDep() {
  const f = $('#form-activo');
  const v = Number(f.valorAdquisicion.value) || 0, r = Number(f.valorResidual.value) || 0, n = Number(f.vidaUtil.value) || 0;
  $('#info-dep').textContent = v && n ? `Depreciación mensual estimada: ${money((v - r) / (n * 12))} · anual ${money((v - r) / n)} · ${n * 12} meses` : 'Depreciación mensual estimada: —';
}

function altaDesdeSobrante(s) {
  nav('registrar');
  const f = $('#form-activo');
  f.reset();
  f.idSobrante.value = s.ID_SOBRANTE;
  f.descripcion.value = s.DESCRIPCION; f.ubicacion.value = s.UBICACION; f.estadoFisico.value = s.ESTADO_FISICO || 'BUENO';
  f.fechaAdquisicion.value = hoyISO();
  $('#aviso-sobrante').innerHTML = `Regularizando el sobrante <b>${esc(s.ID_SOBRANTE)}</b> (${esc(s.DESCRIPCION)}). Registre el costo con su sustento
    (factura o, si no existe, avalúo técnico) y se usará la foto tomada en el conteo. <button class="btn btn-ghost btn-sm" id="btn-cancel-sob">Cancelar</button>`;
  $('#aviso-sobrante').classList.remove('hidden');
  $('#btn-cancel-sob').onclick = limpiarAlta;
}
function limpiarAlta() {
  const f = $('#form-activo');
  f.reset(); f.idSobrante.value = ''; f.fechaAdquisicion.value = hoyISO();
  $('#foto-alta')._foto = null; $('#prev-alta').classList.add('hidden');
  $('#aviso-sobrante').classList.add('hidden'); $('#codigo-previo').textContent = '—'; infoDep();
}

async function guardarActivo(e) {
  e.preventDefault();
  const form = e.target;
  const d = formData(form);
  if (!d.idSobrante) delete d.idSobrante;
  if (S.cat.umbral && Number(d.valorAdquisicion) < S.cat.umbral &&
      !confirm(`El costo (${money(d.valorAdquisicion)}) es menor al umbral de capitalización (${money(S.cat.umbral)}).\nSegún la política contable debería registrarse como gasto.\n¿Desea registrarlo igualmente como activo fijo?`)) return;
  const inpFoto = $('#foto-alta');
  if (inpFoto._foto) d.foto = { mime: inpFoto._foto.mime, base64: inpFoto._foto.base64 };
  const btn = $('button[type=submit]', form); btn.disabled = true;
  try {
    const a = await api('crearActivo', d);
    toast(`Activo registrado: ${a.CODIGO}`);
    limpiarAlta();
    await cargarCatalogos();
    const box = $('#resultado-alta');
    box.classList.remove('hidden');
    box.innerHTML = `<div class="card-head"><h3>✅ Activo codificado</h3>
        <div><button class="btn btn-gold" id="btn-imp-uno">🖨️ Etiqueta</button> <button class="btn btn-ghost" id="btn-acta-uno">Acta de entrega</button>
        <button class="btn btn-ghost" id="btn-ver-uno">Ver ficha</button></div></div>
      <div class="ficha-codigo">${esc(a.CODIGO)}</div><p>${esc(a.DESCRIPCION)} · ${esc(ubicNombre(a.UBICACION))} · Custodio: ${esc(a.RESPONSABLE)}</p>
      <div class="qr-box"><div id="qr-alta"></div><code>🔒 QR seguro · sólo se lee desde la app con sesión iniciada</code></div>`;
    dibujarQR($('#qr-alta'), contenidoQR(a));
    $('#btn-imp-uno').onclick = () => imprimirEtiquetas([a]);
    $('#btn-acta-uno').onclick = () => actaEntrega(a, null);
    $('#btn-ver-uno').onclick = () => irAConsulta(a.CODIGO);
    box.scrollIntoView({ behavior: 'smooth' });
  } catch (err) { toast(err.message, 'err'); }
  finally { btn.disabled = false; }
}

/* ------------------------------ Toma física ------------------------------ */
function progresoHTML(c) {
  const p = c.progreso || {};
  const pct = p.esperados ? Math.round(p.contados / p.esperados * 100) : 0;
  return `<div class="meta"><span>Alcance: <b>${esc(c.ALCANCE === 'TODAS' ? 'Todas las ubicaciones' : String(c.ALCANCE).split(',').map(ubicNombre).join(', '))}</b></span>
      <span>Responsable: <b>${esc(c.RESPONSABLE)}</b></span><span>Inicio: ${esc(c.FECHA_INICIO)}</span></div>
    <div class="progress"><i style="width:${pct}%"></i></div>
    <div class="mini-kpis">
      <div><b>${pct}%</b><span>Avance</span></div><div><b>${esc(p.contados)} / ${esc(p.esperados)}</b><span>Contados / esperados</span></div>
      <div><b>${esc(p.esperados - p.contados)}</b><span>Pendientes</span></div><div><b>${esc(p.otraUbicacion)}</b><span>Otra ubicación</span></div>
      <div><b>${esc(p.fueraDeAlcance)}</b><span>Fuera de alcance</span></div><div><b>${esc(p.sobrantes)}</b><span>Sobrantes</span></div></div>`;
}

async function cargarCampania(silencioso = false) {
  S.camp = await api('campaniaActiva', {}, silencioso);
  const box = $('#toma-campania');
  const puedeContar = esRol('ADMIN', 'OPERADOR');
  $('#toma-trabajo').classList.toggle('hidden', !(S.camp && puedeContar));
  if (!S.camp) {
    box.innerHTML = esRol('ADMIN') ? `<form id="form-campania" class="card camp-card">
        <h3>Abrir toma física</h3>
        <p class="muted">No hay una toma física en curso. Defina el alcance y el responsable del conteo. Mientras esté abierta, los operadores podrán registrar conteos y sobrantes.</p>
        <div class="form-grid">
          <label class="span-2">Nombre *<input name="nombre" required value="Toma física ${new Date().toLocaleDateString('es-EC', { month: 'long', year: 'numeric' })}"></label>
          <label>Responsable del conteo *<input name="responsable" required></label>
        </div>
        <label>Alcance (deje todo sin marcar para contar todas las ubicaciones)</label>
        <div class="checks">${S.cat.ubicaciones.map(u => `<label><input type="checkbox" name="alc" value="${esc(u.CODIGO)}"> ${esc(u.DESCRIPCION)}</label>`).join('')}</div>
        <label>Observaciones / instrucciones<textarea name="observaciones" rows="2"></textarea></label>
        <div class="actions"><button class="btn btn-primary">Abrir toma física</button></div></form>`
      : `<div class="card camp-card"><h3>No hay una toma física abierta</h3><p class="muted">El administrador debe abrir una toma física para poder registrar conteos.</p></div>`;
    $('#form-campania')?.addEventListener('submit', intentar(async e => {
      e.preventDefault();
      const f = e.target;
      const c = await api('abrirCampania', { nombre: f.nombre.value, responsable: f.responsable.value, observaciones: f.observaciones.value,
        alcance: $$('input[name=alc]:checked', f).map(x => x.value) });
      toast(`Toma ${c.ID_CAMPANIA} abierta: ${c.ESPERADOS} activos por contar`);
      cargarCampania();
    }));
    return;
  }
  const c = S.camp;
  box.innerHTML = `<div class="card camp-card"><div class="card-head"><h3>${esc(c.ID_CAMPANIA)} · ${esc(c.NOMBRE)} ${badge(c.ESTADO)}</h3>
      <div><button class="btn btn-ghost btn-sm" id="btn-acta-prev">Acta preliminar</button>
      ${esRol('ADMIN') ? '<button class="btn btn-danger btn-sm" id="btn-cerrar-camp">Cerrar toma</button>' : ''}</div></div>
      ${progresoHTML(c)}${c.OBSERVACIONES ? `<p class="small"><b>Instrucciones:</b> ${esc(c.OBSERVACIONES)}</p>` : ''}</div>`;
  $('#btn-acta-prev').addEventListener('click', intentar(() => { nav('reportes'); return verActa(c.ID_CAMPANIA); }));
  $('#btn-cerrar-camp')?.addEventListener('click', intentar(cerrarCampania));
  if (puedeContar && !silencioso) $('#toma-codigo').focus();
}

async function cerrarCampania() {
  const p = S.camp.progreso;
  const pend = p.esperados - p.contados;
  if (!confirm(`¿Cerrar la toma ${S.camp.ID_CAMPANIA}?\n\nContados: ${p.contados} de ${p.esperados}\nPendientes que quedarán como NO ENCONTRADOS (faltantes): ${pend}\nSobrantes: ${p.sobrantes}\n\nDespués del cierre no se pueden registrar más conteos.`)) return;
  const obs = prompt('Observaciones del cierre (opcional):') || '';
  const c = await api('cerrarCampania', { observaciones: obs });
  toast(`Toma ${c.ID_CAMPANIA} cerrada: ${c.FALTANTES} faltante(s)`);
  await cargarCampania();
  nav('reportes');
  await verActa(c.ID_CAMPANIA);
}

async function cargarPendientes() {
  const l = await api('pendientesCampania');
  $('#toma-pendientes').innerHTML = tabla([
    ['Código', a => `<b>${esc(a.CODIGO)}</b>`], ['Descripción', a => esc(a.DESCRIPCION)],
    ['Ubicación registrada', a => esc(ubicNombre(a.UBICACION))], ['Custodio', a => esc(a.RESPONSABLE)], ['', () => '<button class="btn btn-primary btn-sm">Contar</button>']
  ], l, { click: true, vacio: '✅ Todos los activos del alcance han sido contados.' });
  $$('#toma-pendientes tr.click').forEach(tr => tr.addEventListener('click', () => buscarParaToma(tr.dataset.cod)));
}

async function buscarParaToma(q) {
  q = (q ?? $('#toma-codigo').value).trim();
  if (!q) return;
  $('#toma-codigo').value = q;
  try {
    const r = await api('consultar', { q });
    if (!r.encontrado) {
      toast('Código no registrado: ' + q + '. Si el bien existe, regístrelo como sobrante.', 'err');
      $('#form-toma').classList.add('hidden'); return;
    }
    const a = r.activo;
    if (a.ESTADO !== 'ACTIVO') { toast(`El activo ${a.CODIGO} está ${a.ESTADO}. Informe al administrador.`, 'err'); return; }
    S.tomaActual = a;
    const form = $('#form-toma');
    form.reset(); $('#foto-toma')._foto = null; $('#prev-toma').classList.add('hidden');
    form.ubicacionEncontrada.value = a.UBICACION;
    form.estadoFisico.value = a.ESTADO_FISICO || 'BUENO';
    const ya = r.tomas.find(t => t.ID_CAMPANIA === S.camp?.ID_CAMPANIA);
    $('#toma-activo').innerHTML = `
      ${ya ? `<p class="alert">⚠️ Este activo ya fue contado en esta toma el ${esc(ya.FECHA)} por ${esc(ya.USUARIO)}. Si continúa se registrará como RECONTEO.</p>` : ''}
      <div class="card-head"><div><div class="ficha-codigo">${esc(a.CODIGO)}</div><b>${esc(a.DESCRIPCION)}</b></div>${badge(a.ESTADO_FISICO)}</div>
      <div class="datos">
        <div><span>Tipo</span>${esc(a.TIPO)}</div><div><span>Ubicación registrada</span>${esc(ubicNombre(a.UBICACION))}</div>
        <div><span>Custodio</span>${esc(a.RESPONSABLE || '—')}</div><div><span>Marca / Modelo</span>${esc([a.MARCA, a.MODELO].filter(Boolean).join(' / ') || '—')}</div>
        <div><span>Serie</span>${esc(a.SERIE || '—')}</div><div><span>Última toma</span>${esc(a.FECHA_ULTIMA_TOMA || 'Nunca')}</div>
      </div>`;
    form.classList.remove('hidden');
    form.scrollIntoView({ behavior: 'smooth' });
  } catch (e) { toast(e.message, 'err'); }
}

async function registrarToma(e) {
  e.preventDefault();
  const foto = $('#foto-toma')._foto;
  if (!foto) { toast('La fotografía del activo es obligatoria', 'err'); return; }
  const d = formData(e.target);
  const btn = $('button[type=submit]', e.target); btn.disabled = true;
  const payload = { codigo: S.tomaActual.CODIGO, ...d, foto: { mime: foto.mime, base64: foto.base64 } };
  try {
    let r = await api('registrarToma', payload);
    if (r.duplicado) {
      if (!confirm(`${r.codigo} ya fue contado en esta toma (${r.previo.FECHA}, ${r.previo.USUARIO}).\n¿Registrar un RECONTEO que reemplace al conteo anterior?`)) return;
      r = await api('registrarToma', { ...payload, reconteo: true });
    }
    S.tomaContador++;
    $('#toma-contador').textContent = S.tomaContador;
    toast(`${r.codigo}: ${r.resultado}${r.reconteo ? ' (reconteo)' : ''}`, r.resultado === 'ENCONTRADO' ? 'ok' : 'err');
    cancelarToma();
    cargarCampania(true).catch(() => {});
  } catch (err) { toast(err.message, 'err'); }
  finally { btn.disabled = false; }
}
function cancelarToma() { S.tomaActual = null; $('#form-toma').classList.add('hidden'); $('#toma-codigo').value = ''; $('#toma-codigo').focus(); }

function sobranteModal() {
  abrirModal('Registrar bien sobrante (sin etiqueta / no registrado)', `
    <form id="form-sobr">
      <p class="muted">Use esta opción para bienes encontrados físicamente que no tienen etiqueta o cuyo código no existe. El administrador decidirá su alta con el costo sustentado.</p>
      <label>Descripción del bien *<input name="descripcion" required></label>
      <div class="form-grid"><label>Ubicación *<select name="ubicacion" required>${S.cat.ubicaciones.map(u => `<option value="${esc(u.CODIGO)}">${esc(u.DESCRIPCION)}</option>`).join('')}</select></label>
      <label>Estado físico<select name="estadoFisico">${S.cat.estadosFisicos.map(e => `<option ${e === 'BUENO' ? 'selected' : ''}>${e}</option>`).join('')}</select></label></div>
      <label>Observaciones (marca, serie, posible origen)<textarea name="observaciones" rows="2"></textarea></label>
      <label class="req-foto">📸 Fotografía (OBLIGATORIA)<input type="file" accept="image/*" capture="environment" id="foto-sobr" required></label>
      <img id="prev-sobr" class="foto-prev hidden" alt="">
      <div class="actions"><button class="btn btn-primary">Registrar sobrante</button></div>
    </form>`);
  previsualizar($('#foto-sobr'), $('#prev-sobr'));
  $('#form-sobr').addEventListener('submit', intentar(async e => {
    e.preventDefault();
    const f = $('#foto-sobr')._foto;
    if (!f) throw new Error('La fotografía es obligatoria');
    const r = await api('registrarSobrante', { ...formData(e.target), foto: { mime: f.mime, base64: f.base64 } });
    cerrarModal(); toast('Sobrante registrado: ' + r.idSobrante); cargarCampania(true);
  }));
}

/* ------------------------------ Consulta ------------------------------ */
function irAConsulta(codigo) { cerrarModal(); nav('consulta'); $('#consulta-q').value = codigo; consultar(codigo); }

async function consultar(q) {
  q = (q ?? $('#consulta-q').value).trim();
  if (!q) return;
  $('#consulta-q').value = q;
  const out = $('#consulta-resultado');
  try {
    const r = await api('consultar', { q });
    if (!r.encontrado) {
      if (r.mensaje) { out.innerHTML = `<div class="card"><h3>⚠️ ${esc(r.mensaje)}</h3><p class="muted">La etiqueta no pertenece a este sistema o el activo fue eliminado. Informe al administrador.</p></div>`; return; }
      out.innerHTML = `<div class="card"><h3>Sin coincidencia exacta</h3><div class="table-wrap">${tabla([
        ['Código', s => esc(s.CODIGO)], ['Descripción', s => esc(s.DESCRIPCION)], ['Ubicación', s => esc(ubicNombre(s.UBICACION))], ['Estado', s => badge(s.ESTADO)]
      ], r.sugerencias, { click: true, vacio: 'No se encontraron activos.' })}</div></div>`;
      $$('tr.click', out).forEach(tr => tr.addEventListener('click', () => consultar(tr.dataset.cod)));
      return;
    }
    $('#consulta-q').value = r.activo.CODIGO;   // muestra el código, no el identificador del QR
    renderFicha(r.activo, r.tomas, r.movimientos);
  } catch (e) { toast(e.message, 'err'); }
}

function renderFicha(a, tomas, movs) {
  const dep = a.DEPRECIACION || {};
  const vig = a.ESTADO === 'ACTIVO';
  $('#consulta-resultado').innerHTML = `
    <div class="card"><div class="ficha">
      <div><div class="ficha-foto" id="ficha-foto">${a.FOTO_ID ? 'Cargando foto…' : 'Sin fotografía'}</div>
        <div class="qr-box"><div id="qr-ficha"></div><code>🔒 QR seguro · ID ${esc(a.QR_TOKEN)}</code></div></div>
      <div>
        <div class="card-head"><div><div class="ficha-codigo">${esc(a.CODIGO)}</div><h3>${esc(a.DESCRIPCION)}</h3></div>
          <div>${badge(a.ESTADO)} ${vig ? badge(a.ESTADO_FISICO) : ''} ${dep.totalmenteDepreciado ? '<span class="badge badge-warn">TOTALMENTE DEPRECIADO</span>' : ''}</div></div>
        <h4 class="sec">Identificación y custodia</h4>
        <div class="datos">
          <div><span>Tipo</span>${esc(a.CODIGO_TIPO)} – ${esc(a.TIPO)}</div><div><span>Ubicación</span>${esc(ubicNombre(a.UBICACION))}</div>
          <div><span>Custodio</span>${esc(a.RESPONSABLE || '—')}</div><div><span>Marca</span>${esc(a.MARCA || '—')}</div>
          <div><span>Modelo</span>${esc(a.MODELO || '—')}</div><div><span>Serie</span>${esc(a.SERIE || '—')}</div>
          <div><span>Última toma física</span>${esc(a.FECHA_ULTIMA_TOMA || 'Nunca')}</div><div><span>Registrado por</span>${esc(a.CREADO_POR)} · ${esc(a.FECHA_CREACION)}</div>
        </div>
        <h4 class="sec">Información contable</h4>
        <div class="datos">
          <div><span>Proveedor</span>${esc(a.PROVEEDOR || '—')}</div><div><span>Factura</span>${esc(a.NUM_FACTURA || '—')}</div>
          <div><span>Fecha adquisición</span>${esc(a.FECHA_ADQUISICION)}</div><div><span>Inicio de uso</span>${esc(a.FECHA_INICIO_USO || a.FECHA_ADQUISICION)}</div>
          <div><span>Costo</span>${money(a.VALOR_ADQUISICION)}</div><div><span>Valor residual</span>${money(a.VALOR_RESIDUAL)}</div>
          <div><span>Vida útil</span>${esc(a.VIDA_UTIL_ANIOS)} años</div><div><span>Depreciación mensual</span>${money(dep.mensual)}</div>
          <div><span>Dep. acumulada</span>${money(dep.acumulada)} (${esc(dep.mesesUsados)} meses)</div><div><span>Valor neto en libros</span><b>${money(dep.valorLibros)}</b></div>
          ${a.FECHA_BAJA ? `<div><span>Baja</span>${esc(a.FECHA_BAJA)} · ${esc(a.TIPO_BAJA)}</div><div><span>Doc. baja</span>${esc(a.DOCUMENTO_BAJA)}</div>
            <div><span>V. libros a la baja</span>${money(a.VALOR_LIBROS_BAJA)}</div><div><span>Resultado</span>${money(a.RESULTADO_BAJA)}</div>
            <div><span>Motivo</span>${esc(a.MOTIVO_BAJA)}</div>` : ''}
        </div>
        ${a.OBSERVACIONES ? `<p><b>Observaciones:</b> ${esc(a.OBSERVACIONES)}</p>` : ''}
        <div class="actions">
          ${esRol('ADMIN', 'OPERADOR') ? '<button class="btn btn-gold" id="btn-f-imp">🖨️ Etiqueta</button>' : ''}
          ${vig ? '<button class="btn btn-ghost" id="btn-f-acta">Acta de entrega</button>' : ''}
          ${esRol('ADMIN') && vig ? `<button class="btn btn-primary" id="btn-f-tras">⇄ Traslado / custodio</button>
            <button class="btn btn-ghost" id="btn-f-editar">✏️ Corregir datos</button><button class="btn btn-danger" id="btn-f-baja">Dar de baja</button>` : ''}
        </div>
      </div></div></div>
    <div class="card"><h3>Movimientos (kardex)</h3><div class="table-wrap">${tabla([
      ['Fecha', m => esc(m.FECHA)], ['Movimiento', m => `<b>${esc(m.TIPO_MOVIMIENTO)}</b>`],
      ['Ubicación', m => esc([ubicNombre(m.UBICACION_ORIGEN), ubicNombre(m.UBICACION_DESTINO)].filter(Boolean).join(' → '))],
      ['Custodio', m => esc([m.RESPONSABLE_ORIGEN, m.RESPONSABLE_DESTINO].filter(Boolean).join(' → '))],
      ['Valor', m => m.VALOR ? money(m.VALOR) : '', 'num'], ['Documento', m => esc(m.DOCUMENTO)], ['Usuario', m => esc(m.USUARIO)], ['Obs.', m => esc(m.OBSERVACIONES)]
    ], movs || [])}</div></div>
    <div class="card"><h3>Historial de tomas físicas</h3><div class="table-wrap">${tabla([
      ['Fecha', t => esc(t.FECHA)], ['Toma', t => esc(t.ID_CAMPANIA)], ['Ubicación encontrada', t => esc(ubicNombre(t.UBICACION_ENCONTRADA))],
      ['Estado', t => badge(t.ESTADO_FISICO)], ['Resultado', t => badge(t.RESULTADO === 'NO ENCONTRADO' ? 'NO ENCONTRADO' : t.RESULTADO)],
      ['Registro', t => esc(t.TIPO_REGISTRO)], ['Usuario', t => esc(t.USUARIO)],
      ['Foto', t => t.FOTO_ID ? `<button class="btn btn-ghost btn-sm" data-foto="${esc(t.FOTO_ID)}">Ver</button>` : '']
    ], tomas, { vacio: 'El activo aún no tiene tomas físicas.' })}</div></div>`;

  dibujarQR($('#qr-ficha'), contenidoQR(a));
  if (a.FOTO_ID) cargarFoto(a.FOTO_ID).then(src => { $('#ficha-foto').innerHTML = `<img src="${src}" alt="Foto del activo">`; })
    .catch(() => { $('#ficha-foto').textContent = 'No se pudo cargar la foto'; });
  $$('#consulta-resultado [data-foto]').forEach(b => b.addEventListener('click', intentar(async () =>
    abrirModal('Fotografía de toma física', `<img src="${await cargarFoto(b.dataset.foto)}" style="width:100%;border-radius:10px">`))));
  const recargar = () => consultar(a.CODIGO);
  $('#btn-f-imp')?.addEventListener('click', () => imprimirEtiquetas([a]));
  $('#btn-f-acta')?.addEventListener('click', () => actaEntrega(a, null));
  $('#btn-f-tras')?.addEventListener('click', () => trasladoModal(a, {}, recargar));
  $('#btn-f-editar')?.addEventListener('click', () => editarActivo(a));
  $('#btn-f-baja')?.addEventListener('click', () => bajaModal(a));
}

const cacheFotos = {};
async function cargarFoto(id) {
  if (!cacheFotos[id]) { const f = await api('foto', { fotoId: id }, true); cacheFotos[id] = `data:${f.mime};base64,${f.base64}`; }
  return cacheFotos[id];
}

function editarActivo(a) {
  abrirModal(`Corregir datos de ${a.CODIGO}`, `
    <form id="form-editar">
      <p class="alert small">Use esta opción sólo para corregir errores de registro. Los cambios de ubicación o custodio se hacen con <b>Traslado</b>; la salida del bien con <b>Dar de baja</b>.</p>
      <div class="form-grid">
        <label class="span-3">Descripción<input name="descripcion" value="${esc(a.DESCRIPCION)}" required></label>
        <label>Marca<input name="marca" value="${esc(a.MARCA)}"></label><label>Modelo<input name="modelo" value="${esc(a.MODELO)}"></label>
        <label>Serie<input name="serie" value="${esc(a.SERIE)}"></label>
        <label>Proveedor<input name="proveedor" value="${esc(a.PROVEEDOR)}"></label><label>N.º factura<input name="numFactura" value="${esc(a.NUM_FACTURA)}"></label>
        <label>Estado físico<select name="estadoFisico">${S.cat.estadosFisicos.map(e => `<option ${e === a.ESTADO_FISICO ? 'selected' : ''}>${e}</option>`).join('')}</select></label>
        <label>Fecha adquisición<input type="date" name="fechaAdquisicion" value="${esc(String(a.FECHA_ADQUISICION).slice(0, 10))}"></label>
        <label>Inicio de uso<input type="date" name="fechaInicioUso" value="${esc(String(a.FECHA_INICIO_USO || a.FECHA_ADQUISICION).slice(0, 10))}"></label>
        <label>Costo<input type="number" step="0.01" name="valorAdquisicion" value="${esc(a.VALOR_ADQUISICION)}"></label>
        <label>Valor residual<input type="number" step="0.01" name="valorResidual" value="${esc(a.VALOR_RESIDUAL)}"></label>
        <label>Vida útil (años)<input type="number" name="vidaUtil" value="${esc(a.VIDA_UTIL_ANIOS)}"></label>
        <label class="span-3">Observaciones<textarea name="observaciones" rows="2">${esc(a.OBSERVACIONES)}</textarea></label>
        <label class="span-2">Motivo / sustento de la corrección *<input name="motivo" required placeholder="Ej. Error de digitación según factura 001-001-45"></label>
        <label>Documento<input name="documento"></label>
      </div>
      <div class="actions"><button class="btn btn-primary">Guardar corrección</button></div>
    </form>`);
  $('#form-editar').addEventListener('submit', intentar(async e => {
    e.preventDefault();
    const r = await api('editarActivo', { codigo: a.CODIGO, ...formData(e.target) });
    cerrarModal();
    toast(r.reimprimir ? 'Corrección guardada. La descripción cambió: reimprima la etiqueta.' : 'Corrección guardada');
    consultar(a.CODIGO);
  }));
}

function trasladoModal(a, preset = {}, despues) {
  abrirModal(`Traslado / cambio de custodio · ${a.CODIGO}`, `
    <form id="form-tras">
      <p><b>${esc(a.DESCRIPCION)}</b><br><span class="muted">Actual: ${esc(ubicNombre(a.UBICACION))} · Custodio: ${esc(a.RESPONSABLE)}</span></p>
      <div class="form-grid">
        <label>Nueva ubicación<select name="ubicacion">${S.cat.ubicaciones.map(u => `<option value="${esc(u.CODIGO)}" ${u.CODIGO === (preset.ubicacion || a.UBICACION) ? 'selected' : ''}>${esc(u.DESCRIPCION)}</option>`).join('')}</select></label>
        <label>Nuevo custodio<input name="responsable" value="${esc(preset.responsable || a.RESPONSABLE)}" required></label>
        <label>Documento de soporte<input name="documento" value="${esc(preset.documento || '')}" placeholder="Memo / acta / ID de toma"></label>
        <label class="span-3">Observaciones<textarea name="observaciones" rows="2">${esc(preset.observaciones || '')}</textarea></label>
      </div>
      <div class="actions"><button class="btn btn-primary">Registrar traslado</button></div>
    </form>`);
  $('#form-tras').addEventListener('submit', intentar(async e => {
    e.preventDefault();
    const r = await api('trasladarActivo', { codigo: a.CODIGO, ...formData(e.target) });
    cerrarModal();
    toast(r.movimiento.TIPO_MOVIMIENTO + ' registrado');
    if (confirm('¿Imprimir el acta de entrega-recepción para firmas?')) actaEntrega(r.activo, r.movimiento);
    if (despues) despues();
  }));
}

function bajaModal(a) {
  const dep = a.DEPRECIACION || {};
  abrirModal(`Dar de baja ${a.CODIGO}`, `
    <form id="form-baja">
      <p><b>${esc(a.DESCRIPCION)}</b><br><span class="muted">Costo ${money(a.VALOR_ADQUISICION)} · Dep. acumulada hoy ${money(dep.acumulada)} · Valor en libros hoy ${money(dep.valorLibros)}</span></p>
      <div class="form-grid">
        <label>Tipo de baja *<select name="tipoBaja" id="sel-tbaja" required><option value="">Seleccione…</option>${S.cat.tiposBaja.map(t => `<option>${t}</option>`).join('')}</select></label>
        <label>Fecha de baja *<input type="date" name="fechaBaja" value="${hoyISO()}" required></label>
        <label>Documento de sustento *<input name="documento" required placeholder="Acta, factura de venta, denuncia…"></label>
        <label id="lbl-venta" class="hidden">Valor de venta (USD, sin IVA)<input type="number" step="0.01" min="0" name="valorVenta" value="0"></label>
        <label class="span-3">Motivo *<textarea name="motivo" rows="2" required></textarea></label>
      </div>
      <p class="alert small">La baja es definitiva: el activo deja de depreciarse en la fecha indicada y se calcula la utilidad o pérdida contra su valor en libros (NIC 16 ¶67-72).</p>
      <div class="actions"><button class="btn btn-danger">Confirmar baja</button></div>
    </form>`);
  $('#sel-tbaja').addEventListener('change', e => $('#lbl-venta').classList.toggle('hidden', e.target.value !== 'VENTA'));
  $('#form-baja').addEventListener('submit', intentar(async e => {
    e.preventDefault();
    const d = formData(e.target);
    if (!confirm(`¿Confirma la baja definitiva de ${a.CODIGO} por ${d.tipoBaja}?`)) return;
    const r = await api('bajaActivo', { codigo: a.CODIGO, ...d });
    const html = `${docHead('Acta de baja de activo fijo', a.CODIGO)}
      <div class="datos"><div><span>Activo</span>${esc(a.CODIGO)} – ${esc(a.DESCRIPCION)}</div><div><span>Tipo de baja</span>${esc(d.tipoBaja)}</div>
      <div><span>Fecha</span>${esc(d.fechaBaja)}</div><div><span>Documento</span>${esc(d.documento)}</div><div><span>Motivo</span>${esc(d.motivo)}</div></div>
      <table><tr><th>Costo</th><th>Dep. acumulada</th><th>Valor en libros</th><th>Valor de venta</th><th>Utilidad / (pérdida)</th></tr>
      <tr><td class="num">${money(r.costo)}</td><td class="num">${money(r.depAcumulada)}</td><td class="num">${money(r.valorLibros)}</td>
      <td class="num">${money(r.valorVenta)}</td><td class="num ${r.resultado < 0 ? 'neg' : ''}">${money(r.resultado)}</td></tr></table>
      <h4>Asiento contable sugerido</h4>${asientoHTML(r.asiento)}
      ${firmas(['Elaborado por', 'Custodio', 'Contador', 'Gerente / Administrador'])}`;
    abrirModal('Baja registrada', `<div class="doc">${html}</div><div class="actions"><button class="btn btn-gold" id="btn-imp-baja">🖨️ Imprimir acta de baja</button></div>`);
    $('#btn-imp-baja').onclick = () => imprimir(html);
    consultar(a.CODIGO);
  }));
}

function asientoHTML(lineas) {
  const td = lineas.reduce((s, l) => s + l.debe, 0), th = lineas.reduce((s, l) => s + l.haber, 0);
  return tabla([['Cuenta', l => esc(l.cuenta)], ['Detalle', l => esc(l.nombre)], ['Debe', l => l.debe ? money(l.debe) : '', 'num'], ['Haber', l => l.haber ? money(l.haber) : '', 'num']],
    lineas, { vacio: 'Sin movimiento en el período.', total: `<td colspan="2">Totales</td><td class="num">${money(td)}</td><td class="num">${money(th)}</td>` });
}

function actaEntrega(a, mov) {
  const html = `${docHead('Acta de entrega-recepción de activo fijo', mov ? mov.ID_MOV : a.CODIGO)}
    <p>En la fecha ${esc(mov ? mov.FECHA : hoyISO())} se realiza la ${mov ? esc(mov.TIPO_MOVIMIENTO.toLowerCase()) : 'entrega en custodia'} del siguiente bien de propiedad de la empresa:</p>
    <table><tr><th>Código</th><th>Descripción</th><th>Marca / Modelo</th><th>Serie</th><th>Estado</th><th>Costo</th></tr>
    <tr><td>${esc(a.CODIGO)}</td><td>${esc(a.DESCRIPCION)}</td><td>${esc([a.MARCA, a.MODELO].filter(Boolean).join(' / '))}</td><td>${esc(a.SERIE)}</td><td>${esc(a.ESTADO_FISICO)}</td><td class="num">${money(a.VALOR_ADQUISICION)}</td></tr></table>
    ${mov ? `<table><tr><th></th><th>Origen</th><th>Destino</th></tr>
      <tr><td><b>Ubicación</b></td><td>${esc(ubicNombre(mov.UBICACION_ORIGEN))}</td><td>${esc(ubicNombre(mov.UBICACION_DESTINO))}</td></tr>
      <tr><td><b>Custodio</b></td><td>${esc(mov.RESPONSABLE_ORIGEN)}</td><td>${esc(mov.RESPONSABLE_DESTINO)}</td></tr></table>
      <p>Documento de soporte: ${esc(mov.DOCUMENTO || '—')}. ${esc(mov.OBSERVACIONES || '')}</p>`
      : `<p>Ubicación: <b>${esc(ubicNombre(a.UBICACION))}</b> · Custodio: <b>${esc(a.RESPONSABLE)}</b></p>`}
    <p class="nota">El custodio declara recibir el bien en el estado descrito y se compromete a su buen uso, conservación y a informar cualquier novedad.
    El bien no podrá trasladarse sin autorización y registro en el sistema.</p>
    ${firmas(mov ? ['Entrega: ' + esc(mov.RESPONSABLE_ORIGEN), 'Recibe: ' + esc(mov.RESPONSABLE_DESTINO), 'Autoriza (Administración)'] : ['Entrega (Administración)', 'Recibe: ' + esc(a.RESPONSABLE)])}`;
  imprimir(html);
}

/* ------------------------------ Inventario ------------------------------ */
async function cargarListado() {
  const filtros = { texto: $('#f-texto').value, tipo: $('#f-tipo').value, ubicacion: $('#f-ubic').value, estado: $('#f-estado').value };
  S.listado = await api('listarActivos', { filtros });
  $('#tabla-activos').innerHTML = tablaInventario(S.listado, true);
  $$('#tabla-activos tr.click').forEach(tr => tr.addEventListener('click', () => irAConsulta(tr.dataset.cod)));
}
function tablaInventario(l, click) {
  const s = f => l.reduce((x, a) => x + a[f], 0);
  return tabla([
    ['Código', a => `<b>${esc(a.CODIGO)}</b>`], ['Descripción', a => esc(a.DESCRIPCION)], ['Tipo', a => esc(a.CODIGO_TIPO)],
    ['Ubicación', a => esc(ubicNombre(a.UBICACION))], ['Custodio', a => esc(a.RESPONSABLE)], ['Adquisición', a => esc(a.FECHA_ADQUISICION)],
    ['Costo', a => money(a.VALOR_ADQUISICION), 'num'], ['Dep. acum.', a => money(a.DEP_ACUMULADA), 'num'], ['V. libros', a => money(a.VALOR_LIBROS), 'num'],
    ['Estado', a => a.ESTADO === 'ACTIVO' ? badge(a.ESTADO_FISICO) : badge(a.ESTADO)], ['Última toma', a => esc(a.FECHA_ULTIMA_TOMA || '—')]
  ], l, { click, vacio: 'Sin activos con esos filtros.',
    total: `<td colspan="6">${l.length} activo(s)</td><td class="num">${money(s('VALOR_ADQUISICION'))}</td><td class="num">${money(s('DEP_ACUMULADA'))}</td><td class="num">${money(s('VALOR_LIBROS'))}</td><td colspan="2"></td>` });
}

/* ------------------------------ Reportes ------------------------------ */
async function cargarCampanias() {
  const l = await api('listarCampanias');
  $('#lista-campanias').innerHTML = `<h3>Tomas físicas</h3>${tabla([
    ['ID', c => `<b>${esc(c.ID_CAMPANIA)}</b>`], ['Nombre', c => esc(c.NOMBRE)], ['Estado', c => badge(c.ESTADO)],
    ['Inicio', c => esc(c.FECHA_INICIO)], ['Cierre', c => esc(c.FECHA_CIERRE || '—')], ['Esperados', c => esc(c.ESPERADOS), 'num'],
    ['Faltantes', c => c.ESTADO === 'CERRADA' ? esc(c.FALTANTES) : '—', 'num'], ['V. libros faltantes', c => c.ESTADO === 'CERRADA' ? money(c.VALOR_LIBROS_FALTANTES) : '—', 'num'],
    ['Sobrantes', c => c.ESTADO === 'CERRADA' ? esc(c.SOBRANTES) : '—', 'num'],
    ['', c => `<button class="btn btn-primary btn-sm" data-acta="${esc(c.ID_CAMPANIA)}">${c.ESTADO === 'ABIERTA' ? 'Acta preliminar' : 'Ver acta'}</button>`]
  ], l, { vacio: 'Aún no se han realizado tomas físicas.' })}`;
  $$('[data-acta]').forEach(b => b.addEventListener('click', intentar(() => verActa(b.dataset.acta))));
}

async function verActa(id) {
  const r = await api('actaCampania', { id });
  S.acta = r;
  const c = r.campania, s = r.resumen, prelim = c.ESTADO === 'ABIERTA';
  const filas = (l, extra = []) => tabla([
    ['Código', x => esc(x.CODIGO)], ['Descripción', x => esc(x.DESCRIPCION)], ['Ubic. registrada', x => esc(ubicNombre(x.UBICACION_REGISTRADA))],
    ...extra, ['Custodio', x => esc(x.RESPONSABLE)], ['V. libros', x => money(x.VALOR_LIBROS), 'num']], l, { vacio: 'Ninguno.' });
  const html = `${docHead(`Acta de toma física de activos fijos${prelim ? ' (PRELIMINAR)' : ''}`, c.ID_CAMPANIA)}
    <div class="datos">
      <div><span>Toma</span>${esc(c.ID_CAMPANIA)} – ${esc(c.NOMBRE)}</div><div><span>Responsable del conteo</span>${esc(c.RESPONSABLE)}</div>
      <div><span>Alcance</span>${esc(c.ALCANCE === 'TODAS' ? 'Todas las ubicaciones' : String(c.ALCANCE).split(',').map(ubicNombre).join(', '))}</div>
      <div><span>Inicio</span>${esc(c.FECHA_INICIO)} (${esc(c.ABIERTA_POR)})</div><div><span>Cierre</span>${esc(c.FECHA_CIERRE || 'En curso')} ${c.CERRADA_POR ? '(' + esc(c.CERRADA_POR) + ')' : ''}</div>
    </div>
    <h4>1. Resumen de la conciliación (físico vs. registros contables)</h4>
    <table><tr><th>Concepto</th><th>Cantidad</th><th>Valor en libros</th></tr>
      <tr><td>Activos según registros (alcance)</td><td class="num">${s.esperados}</td><td></td></tr>
      <tr><td>Encontrados</td><td class="num">${s.encontrados}</td><td class="num">${money(s.valorEncontrados)}</td></tr>
      <tr><td>&nbsp;&nbsp;– en ubicación distinta a la registrada</td><td class="num">${s.otraUbicacion}</td><td></td></tr>
      <tr><td>&nbsp;&nbsp;– en mal estado / inservibles</td><td class="num">${s.malEstado}</td><td class="num">${money(s.valorMalEstado)}</td></tr>
      <tr><td><b>Faltantes (no encontrados)${prelim ? ' – preliminar' : ''}</b></td><td class="num"><b>${s.faltantes}</b></td><td class="num neg"><b>${money(s.valorFaltantes)}</b></td></tr>
      <tr><td>Sobrantes (bienes sin registro)</td><td class="num">${s.sobrantes}</td><td></td></tr>
      <tr class="tot"><td>Cumplimiento de la toma</td><td class="num">${s.cumplimiento}%</td><td></td></tr></table>
    <div class="doc-section"><h4>2. Faltantes</h4>${filas(r.faltantes)}</div>
    <div class="doc-section"><h4>3. Encontrados en otra ubicación</h4>${filas(r.otraUbicacion, [['Ubic. encontrada', x => esc(ubicNombre(x.UBICACION_ENCONTRADA))], ['Ubic. actual', x => esc(ubicNombre(x.UBICACION_ACTUAL))]])}</div>
    <div class="doc-section"><h4>4. En mal estado / inservibles</h4>${filas(r.malEstado, [['Estado', x => esc(x.ESTADO_FISICO)]])}</div>
    <div class="doc-section"><h4>5. Sobrantes</h4>${tabla([['ID', x => esc(x.ID_SOBRANTE)], ['Descripción', x => esc(x.DESCRIPCION)], ['Ubicación', x => esc(ubicNombre(x.UBICACION))],
      ['Estado', x => esc(x.ESTADO_FISICO)], ['Situación', x => esc(x.ESTADO) + (x.CODIGO_ASIGNADO ? ' → ' + esc(x.CODIGO_ASIGNADO) : '')],
      ['', x => x.ESTADO === 'PENDIENTE' && esRol('ADMIN') ? `<button class="btn btn-gold btn-sm no-print" data-sob="${esc(x.ID_SOBRANTE)}">Dar de alta</button>` : '']], r.sobrantes, { vacio: 'Ninguno.' })}</div>
    <div class="doc-section"><h4>6. Detalle del conteo</h4>${tabla([['Código', x => esc(x.CODIGO)], ['Descripción', x => esc(x.DESCRIPCION)],
      ['Resultado', x => esc(x.RESULTADO)], ['Estado', x => esc(x.ESTADO_FISICO)], ['Registro', x => esc(x.TIPO_REGISTRO)], ['Fecha', x => esc(x.FECHA)], ['Contó', x => esc(x.USUARIO)]], r.detalle)}</div>
    <h4>Observaciones</h4><p>${esc(c.OBSERVACIONES || '—')}</p>
    <p class="nota">Tratamiento recomendado: los faltantes se investigan y, de confirmarse, se dan de baja como “FALTANTE DE INVENTARIO” (pérdida por su valor en libros);
    las diferencias de ubicación se regularizan mediante traslado; los sobrantes se dan de alta con su costo sustentado o valor razonable.</p>
    ${firmas(['Responsable del conteo', 'Custodio(s)', 'Contador', 'Gerente / Administrador'])}`;
  $('#acta-vista').innerHTML = `<div class="card doc">${html}<div class="actions no-print"><button class="btn btn-gold" id="btn-imp-acta">🖨️ Imprimir acta</button>
    <button class="btn btn-ghost" id="btn-csv-acta">⬇ CSV detalle</button></div></div>`;
  $('#btn-imp-acta').onclick = () => imprimir(html.replace(/<button[^>]*no-print[^>]*>.*?<\/button>/g, ''));
  $('#btn-csv-acta').onclick = () => csv('acta_' + c.ID_CAMPANIA, r.detalle);
  $$('#acta-vista [data-sob]').forEach(b => b.addEventListener('click', () => altaDesdeSobrante(r.sobrantes.find(x => x.ID_SOBRANTE === b.dataset.sob))));
  $('#acta-vista').scrollIntoView({ behavior: 'smooth' });
}

async function reporteDepreciacion() {
  const mes = $('#rep-mes').value;
  if (!mes) throw new Error('Seleccione el mes');
  const r = await api('reporteDepreciacion', { mes });
  S.repDep = r;
  const t = r.totales;
  const html = `${docHead('Reporte de depreciación de activos fijos', 'Cierre al ' + r.corte)}
    <h4>Resumen por tipo de activo / cuenta contable</h4>
    ${tabla([['Tipo', p => `<b>${esc(p.tipo)}</b> ${esc(p.descripcion)}`], ['Cta. activo', p => esc(p.cuentaActivo)], ['Cant.', p => esc(p.cantidad), 'num'],
      ['Costo', p => money(p.costo), 'num'], ['Dep. del mes', p => money(p.depMes), 'num'], ['Dep. acumulada', p => money(p.depAcumulada), 'num'], ['V. libros', p => money(p.valorLibros), 'num']],
      r.resumen, { total: `<td colspan="3">Totales</td><td class="num">${money(t.costo)}</td><td class="num">${money(t.depMes)}</td><td class="num">${money(t.depAcumulada)}</td><td class="num">${money(t.valorLibros)}</td>` })}
    <h4>Asiento contable sugerido del mes</h4>${asientoHTML(r.asiento)}
    <div class="doc-section"><h4>Detalle por activo</h4>
    ${tabla([['Código', i => esc(i.CODIGO)], ['Descripción', i => esc(i.DESCRIPCION)], ['Inicio uso', i => esc(i.FECHA_INICIO_USO)], ['Vida', i => esc(i.VIDA_UTIL), 'num'],
      ['Costo', i => money(i.COSTO), 'num'], ['Residual', i => money(i.RESIDUAL), 'num'], ['Meses', i => esc(i.MESES), 'num'], ['Dep. mes', i => money(i.DEP_MES), 'num'],
      ['Dep. acum.', i => money(i.DEP_ACUMULADA), 'num'], ['V. libros', i => money(i.VALOR_LIBROS), 'num'],
      ['Obs.', i => i.ESTADO === 'BAJA EN EL MES' ? 'Baja en el mes' : (i.TOTALMENTE_DEPRECIADO ? 'Totalmente depreciado' : '')]], r.items)}</div>
    <p class="nota">Método: línea recta mensual sobre (costo – valor residual), desde la fecha de inicio de uso y por meses completos (NIC 16 ¶50-62).
    Los activos totalmente depreciados que siguen en uso se mantienen al valor residual y deben revisarse (vida útil y residual) al menos al cierre de cada ejercicio.</p>
    ${firmas(['Elaborado por', 'Contador', 'Aprobado por'])}`;
  $('#rep-dep').innerHTML = `<div class="card doc">${html}</div>`;
}

async function reporteMovimientos() {
  const r = await api('reporteMovimientos', { desde: $('#mov-desde').value, hasta: $('#mov-hasta').value, tipo: $('#mov-tipo').value });
  S.repMov = r;
  const html = `${docHead('Reporte de movimientos de activos fijos', `${$('#mov-desde').value || 'inicio'} a ${$('#mov-hasta').value || hoyISO()}`)}
    ${tabla([['Fecha', m => esc(m.FECHA)], ['Código', m => esc(m.CODIGO)], ['Descripción', m => esc(m.DESCRIPCION)], ['Movimiento', m => `<b>${esc(m.TIPO_MOVIMIENTO)}</b>`],
      ['Ubicación', m => esc([ubicNombre(m.UBICACION_ORIGEN), ubicNombre(m.UBICACION_DESTINO)].filter(Boolean).join(' → '))],
      ['Custodio', m => esc([m.RESPONSABLE_ORIGEN, m.RESPONSABLE_DESTINO].filter(Boolean).join(' → '))],
      ['Valor', m => m.VALOR ? money(m.VALOR) : '', 'num'], ['Documento', m => esc(m.DOCUMENTO)], ['Usuario', m => esc(m.USUARIO)]], r,
      { vacio: 'Sin movimientos en el período.', total: `<td colspan="6">${r.length} movimiento(s) · variación neta del costo</td><td class="num">${money(r.reduce((s, m) => s + (Number(m.VALOR) || 0), 0))}</td><td colspan="2"></td>` })}`;
  $('#rep-mov').innerHTML = `<div class="card doc">${html}</div>`;
}

/* ------------------------------ Etiquetas ------------------------------ */
async function cargarEtiquetas() {
  S.etiquetas = await api('listarActivos', { filtros: { tipo: $('#e-tipo').value, ubicacion: $('#e-ubic').value, estado: 'ACTIVO' } });
  $('#tabla-etiquetas').innerHTML = `
    <tr><th><input type="checkbox" id="e-todos" checked></th><th>Código</th><th>Descripción</th><th>Identificador QR</th><th>Ubicación</th></tr>
    ${S.etiquetas.map((a, i) => `<tr><td><input type="checkbox" class="e-chk" data-i="${i}" checked></td><td>${esc(a.CODIGO)}</td>
      <td>${esc(a.DESCRIPCION)}</td><td><code>${esc(a.QR_TOKEN)}</code></td><td>${esc(ubicNombre(a.UBICACION))}</td></tr>`).join('')}`;
  $('#e-todos').addEventListener('change', e => $$('.e-chk').forEach(c => { c.checked = e.target.checked; }));
}
function imprimirEtiquetas(lista) {
  if (!lista.length) return toast('Seleccione al menos un activo', 'err');
  const area = $('#print-area');
  area.className = 'labels';
  area.innerHTML = lista.map((a, i) => `<div class="etiqueta">
      <div class="et-qr" id="et-${i}"></div>
      <div class="et-info"><div class="et-tit">ACTIVO FIJO</div><div class="et-cod">${esc(a.CODIGO)}</div></div>
    </div>`).join('');
  lista.forEach((a, i) => dibujarQR($(`#et-${i}`), contenidoQR(a)));
  setTimeout(() => window.print(), 350);
}

/* ------------------------------ Administración ------------------------------ */
async function cargarAdmin() {
  const [usuarios] = await Promise.all([api('listarUsuarios'), cargarCatalogos()]);
  $('#tabla-usuarios').innerHTML = tabla([['Usuario', u => esc(u.USUARIO)], ['Nombre', u => esc(u.NOMBRE)], ['Rol', u => esc(u.ROL)], ['Estado', u => badge(u.ESTADO)],
    ['Último acceso', u => esc(u.ULTIMO_ACCESO || '—')],
    ['Acciones', u => `<button class="btn btn-ghost btn-sm" data-u="${esc(u.USUARIO)}" data-acc="rol">Rol</button>
      <button class="btn btn-ghost btn-sm" data-u="${esc(u.USUARIO)}" data-acc="estado" data-est="${esc(u.ESTADO)}">${u.ESTADO === 'ACTIVO' ? 'Desactivar' : 'Activar'}</button>
      <button class="btn btn-ghost btn-sm" data-u="${esc(u.USUARIO)}" data-acc="clave">Restablecer clave</button>`]], usuarios);
  $$('#tabla-usuarios [data-acc]').forEach(b => b.addEventListener('click', () => accionUsuario(b.dataset)));
  $('#tabla-tipos').innerHTML = tabla([['Código', t => `<b>${esc(t.CODIGO_TIPO)}</b>`], ['Descripción', t => esc(t.DESCRIPCION)], ['Cta. activo', t => esc(t.CUENTA_CONTABLE)],
    ['Cta. dep. acumulada', t => esc(t.CUENTA_DEP_ACUMULADA)], ['Cta. gasto dep.', t => esc(t.CUENTA_GASTO_DEP)], ['Vida útil', t => esc(t.VIDA_UTIL_ANIOS) + ' años'],
    ['% anual', t => esc(t.PORC_DEPRECIACION) + '%'], ['Último código', t => `${esc(S.cat.prefijo)}-${esc(t.CODIGO_TIPO)}-${String(t.ULTIMO_SECUENCIAL).padStart(S.cat.digitos, '0')}`]],
    S.cat.tipos);
  $('#tabla-ubic').innerHTML = tabla([['Código', u => esc(u.CODIGO)], ['Descripción', u => esc(u.DESCRIPCION)]], S.cat.ubicaciones);
  const info = await api('infoSistema');
  $('#info-sistema').innerHTML = `<h3>Información del sistema</h3>
    <p>Versión: <b>${esc(info.version)}</b> · Esquema de datos: ${esc(info.esquema)}</p>
    <p><a href="${esc(info.sheetUrl)}" target="_blank" rel="noopener">📄 Abrir Google Sheet (protegido)</a> ·
       <a href="${esc(info.folderUrl)}" target="_blank" rel="noopener">📁 Carpeta de fotografías</a></p>
    <p class="muted small">Empresa, RUC y umbral de capitalización se configuran en la hoja CONFIG del Google Sheet.</p>
    <h3>Bitácora (últimos 40 eventos)</h3><div class="table-wrap">${tabla([['Fecha', b => esc(b.FECHA)], ['Usuario', b => esc(b.USUARIO)],
      ['Acción', b => esc(b.ACCION)], ['Referencia', b => esc(b.REFERENCIA)], ['Detalle', b => esc(b.DETALLE)]], info.bitacora)}</div>`;
}
async function accionUsuario({ u, acc, est }) {
  try {
    if (acc === 'rol') {
      const rol = prompt(`Nuevo rol para ${u} (ADMIN, OPERADOR, CONSULTA):`);
      if (!rol) return;
      await api('actualizarUsuario', { usuario: u, rol: rol.trim().toUpperCase() });
    } else if (acc === 'estado') {
      await api('actualizarUsuario', { usuario: u, estado: est === 'ACTIVO' ? 'INACTIVO' : 'ACTIVO' });
    } else if (acc === 'clave') {
      const p = prompt(`Contraseña temporal para ${u} (mín. 8, letras y números). Deberá cambiarla al ingresar:`);
      if (!p) return;
      await api('actualizarUsuario', { usuario: u, password: p });
    }
    toast('Usuario actualizado'); cargarAdmin();
  } catch (e) { toast(e.message, 'err'); }
}
function formAdmin(id, accion, msg) {
  $(id).addEventListener('submit', intentar(async e => { e.preventDefault(); await api(accion, formData(e.target)); e.target.reset(); toast(msg); cargarAdmin(); }));
}

/* ------------------------------ Mi cuenta ------------------------------ */
async function cambiarPassword(e) {
  e.preventDefault();
  const d = formData(e.target);
  if (d.nueva !== d.confirmar) return toast('Las contraseñas no coinciden', 'err');
  try {
    await api('cambiarPassword', { actual: d.actual, nueva: d.nueva });
    e.target.reset(); S.user.debeCambiar = false;
    sessionStorage.setItem('finav_user', JSON.stringify(S.user));
    $('#aviso-cambio').classList.add('hidden'); toast('Contraseña actualizada'); nav('inicio');
  } catch (err) { toast(err.message, 'err'); }
}

/* ------------------------------ Inicio ------------------------------ */
function init() {
  $('#form-login').addEventListener('submit', login);
  $('#btn-salir').addEventListener('click', () => cerrarSesion(true));
  $('#btn-menu').addEventListener('click', () => $('#sidebar').classList.toggle('open'));
  $$('.sidebar a').forEach(a => a.addEventListener('click', () => nav(a.dataset.view)));
  $('#btn-scan-cerrar').addEventListener('click', cerrarEscaner);
  $('#btn-modal-cerrar').addEventListener('click', cerrarModal);

  // Alta
  $('#sel-tipo').addEventListener('change', actualizarCodigoPrevio);
  ['valorAdquisicion', 'valorResidual', 'vidaUtil'].forEach(n => $(`#form-activo [name=${n}]`).addEventListener('input', infoDep));
  $('#form-activo').addEventListener('submit', guardarActivo);
  $('#form-activo [name=fechaAdquisicion]').value = hoyISO();
  previsualizar($('#foto-alta'), $('#prev-alta'));

  // Toma física (el lector USB envía ENTER al final)
  $('#toma-codigo').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); buscarParaToma(); } });
  $('#btn-toma-buscar').addEventListener('click', () => buscarParaToma());
  $('#btn-toma-camara').addEventListener('click', () => abrirEscaner(buscarParaToma));
  $('#btn-toma-cancelar').addEventListener('click', cancelarToma);
  $('#btn-sobrante').addEventListener('click', sobranteModal);
  $('#btn-pendientes').addEventListener('click', intentar(cargarPendientes));
  $('#form-toma').addEventListener('submit', registrarToma);
  previsualizar($('#foto-toma'), $('#prev-toma'));

  // Consulta
  $('#consulta-q').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); consultar(); } });
  $('#btn-consultar').addEventListener('click', () => consultar());
  $('#btn-consulta-camara').addEventListener('click', () => abrirEscaner(consultar));

  // Inventario
  $('#btn-filtrar').addEventListener('click', intentar(cargarListado));
  $('#f-texto').addEventListener('keydown', e => { if (e.key === 'Enter') $('#btn-filtrar').click(); });
  $('#btn-csv').addEventListener('click', () => csv('inventario_activos', S.listado));
  $('#btn-imp-inv').addEventListener('click', () => imprimir(`${docHead('Inventario de activos fijos', 'Valores al ' + hoyISO())}${tablaInventario(S.listado, false)}${firmas(['Elaborado por', 'Contador'])}`));

  // Reportes
  $('#rep-mes').value = mesISO(-1);
  $('#mov-desde').value = `${new Date().getFullYear()}-01-01`; $('#mov-hasta').value = hoyISO();
  $('#btn-rep-dep').addEventListener('click', intentar(reporteDepreciacion));
  $('#btn-rep-dep-csv').addEventListener('click', () => S.repDep ? csv('depreciacion_' + S.repDep.mes, S.repDep.items) : toast('Genere el reporte', 'err'));
  $('#btn-rep-dep-imp').addEventListener('click', () => S.repDep ? imprimir($('#rep-dep .doc').innerHTML) : toast('Genere el reporte', 'err'));
  $('#btn-rep-mov').addEventListener('click', intentar(reporteMovimientos));
  $('#btn-rep-mov-csv').addEventListener('click', () => csv('movimientos', S.repMov));
  $('#btn-rep-mov-imp').addEventListener('click', () => $('#rep-mov .doc') ? imprimir($('#rep-mov .doc').innerHTML) : toast('Genere el reporte', 'err'));

  // Etiquetas
  $('#btn-e-cargar').addEventListener('click', intentar(cargarEtiquetas));
  $('#btn-e-imprimir').addEventListener('click', () => imprimirEtiquetas($$('.e-chk:checked').map(c => S.etiquetas[c.dataset.i])));

  // Pestañas
  $$('.tabs').forEach(g => $$('.tab', g).forEach(t => t.addEventListener('click', () => {
    $$('.tab', g).forEach(x => x.classList.toggle('active', x === t));
    $$('.tab', g).forEach(x => $('#' + x.dataset.tab).classList.toggle('hidden', x !== t));
  })));
  formAdmin('#form-usuario', 'crearUsuario', 'Usuario creado (deberá cambiar su clave al ingresar)');
  formAdmin('#form-tipo', 'crearTipo', 'Tipo de activo creado');
  formAdmin('#form-ubic', 'crearUbicacion', 'Ubicación creada');
  $('#form-password').addEventListener('submit', cambiarPassword);

  // Llegada desde un QR leído con la cámara del teléfono: se guarda el identificador, se limpia la
  // dirección y sólo después de iniciar sesión se muestra el activo. Sin sesión no se revela nada.
  const qrToken = new URLSearchParams(location.search).get('a');
  if (qrToken && /^[A-Za-z0-9]{8,20}$/.test(qrToken)) {
    sessionStorage.setItem('finav_qr', qrToken);
    history.replaceState(null, '', location.pathname);
    $('#login-error').textContent = '';
    $('#login-aviso').textContent = '🔒 Inicie sesión para ver la información del activo escaneado.';
  }
  if (S.token && S.user) entrar(); else $('#login').classList.remove('hidden');
}
document.addEventListener('DOMContentLoaded', init);
})();
