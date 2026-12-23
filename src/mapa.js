// Tela de mapa: rota até o cliente, posição ao vivo pelo GPS e registro dos km rodados.
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { acompanharPosicao, distanciaKm, fmtKm, fmtMin, linkGoogleMaps, linkWaze } from './rota.js';
import { brl, esc, pad } from './util.js';

const ponto = (cor, raio = 9) => ({ radius: raio, color: '#fff', weight: 3, fillColor: cor, fillOpacity: 1 });

// ctx: { $view, cfg, salvar(os), calcular(os) -> Promise, abrirUrl(url), toast(msg), combustivel(km) }
export function telaMapa(os, ctx) {
  const { $view } = ctx;
  $view.innerHTML = `
    <div class="mapa-wrap"><div id="mapa"></div>
      <button class="mapa-btn" id="mSeguir" title="Centralizar em mim">&#9678;</button>
    </div>
    <div class="painel">
      <div class="painel-l1"><b>OS ${pad(os.numero)} · ${esc(os.cliente.nome || '')}</b></div>
      <div class="painel-info" id="mInfo"></div>
      <div class="painel-gps" id="mGps">Procurando GPS...</div>
      <div class="btns3">
        <button class="btn" data-m="google">Google Maps</button>
        <button class="btn" data-m="waze">Waze</button>
        <button class="btn" data-m="recalc">Recalcular</button>
      </div>
      <div class="btns">
        <button class="btn" data-m="ajustar" id="mAjustar">Ajustar destino</button>
        <button class="btn pri" data-m="viagem" id="mViagem">&#9654; Iniciar viagem</button>
      </div>
    </div>`;

  const mapa = L.map('mapa', { zoomControl: false, attributionControl: true });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '&copy; OpenStreetMap',
  }).addTo(mapa);
  L.control.zoom({ position: 'topright' }).addTo(mapa);

  let camRota = null, mOrig = null, mDest = null, mEu = null, cEu = null, trilha = null;
  let seguir = false, ajustando = false, ultimaPos = null, pararGps = null, wake = null, tSalvar = null;

  const desenharRota = () => {
    [camRota, mOrig, mDest].forEach(x => x && x.remove());
    const r = os.rota;
    const dest = os.cliente.geo;
    if (r?.pontos?.length) camRota = L.polyline(r.pontos, { color: '#ff2e45', weight: 6, opacity: .8 }).addTo(mapa);
    if (r?.origem) mOrig = L.circleMarker([r.origem.lat, r.origem.lon], ponto('#2e7d32')).addTo(mapa).bindPopup('Saída');
    if (dest) mDest = L.circleMarker([dest.lat, dest.lon], ponto('#c62828', 11)).addTo(mapa).bindPopup(esc(os.cliente.endereco || 'Cliente'));
    const grupo = [camRota, mOrig, mDest].filter(Boolean);
    if (grupo.length) mapa.fitBounds(L.featureGroup(grupo).getBounds(), { padding: [30, 30] });
    else if (ctx.cfg.saida?.lat) mapa.setView([ctx.cfg.saida.lat, ctx.cfg.saida.lon], 13);
    else mapa.setView([-15.78, -47.93], 4);
    info();
  };
  const info = () => {
    const r = os.rota;
    const el = document.getElementById('mInfo');
    if (!el) return;
    if (!r) { el.innerHTML = 'Rota ainda não calculada. Toque em <b>Recalcular</b>.'; return; }
    const tr = r.atrasoMin == null ? '' : r.atrasoMin < 2 ? ' · trânsito livre' : ` · trânsito +${fmtMin(r.atrasoMin)}`;
    el.innerHTML = `<b>${fmtKm(r.km)}</b> · ${fmtMin(r.min)}${tr} · ${r.pedagio ? '<span class="aviso">tem pedágio</span>' : 'sem pedágio'}<br>
      Ida${r.idaVolta ? ' e volta' : ''}: ${fmtKm(r.kmTotal)} · ${r.litros.toFixed(1).replace('.', ',')} L · <b>${brl(r.custo)}</b>
      ${os.cliente.geo?.aproximado ? '<br><span class="aviso">Endereço aproximado: toque em Ajustar destino e marque a casa.</span>' : ''}`;
  };
  const gpsInfo = () => {
    const el = document.getElementById('mGps'); if (!el) return;
    if (!ultimaPos) return;
    const partes = [];
    if (os.cliente.geo) partes.push(`Faltam ~${fmtKm(distanciaKm(ultimaPos, os.cliente.geo))} em linha reta`);
    if (ultimaPos.vel != null && ultimaPos.vel >= 0) partes.push(`${Math.round(ultimaPos.vel * 3.6)} km/h`);
    if (os.viagem) {
      const c = ctx.combustivel(os.viagem.km);
      partes.push(`<b>Viagem: ${fmtKm(os.viagem.km)} · ${brl(c.custo)}</b>`);
    } else if (os.kmReal > 0) partes.push(`Já rodado nesta OS: ${fmtKm(os.kmReal)}`);
    el.innerHTML = partes.join(' · ') || 'GPS ativo';
  };

  const aoMover = (p, err) => {
    if (!p) { const el = document.getElementById('mGps'); if (el) el.textContent = 'Sem sinal de GPS' + (err?.message ? ` (${err.message})` : ''); return; }
    ultimaPos = p;
    const ll = [p.lat, p.lon];
    if (!mEu) {
      cEu = L.circle(ll, { radius: p.acc || 20, color: '#1e88e5', weight: 1, fillOpacity: .12 }).addTo(mapa);
      mEu = L.circleMarker(ll, ponto('#1e88e5', 8)).addTo(mapa);
    } else { mEu.setLatLng(ll); cEu.setLatLng(ll).setRadius(p.acc || 20); }
    if (seguir) mapa.setView(ll, Math.max(mapa.getZoom(), 16));
    if (os.viagem && (p.acc == null || p.acc <= 40)) {
      const v = os.viagem;
      const ult = v.pontos[v.pontos.length - 1];
      const d = ult ? distanciaKm({ lat: ult[0], lon: ult[1] }, p) : 0;
      if (!ult || d >= 0.015) { // ignora tremidas do GPS menores que 15 m
        if (ult) v.km += d;
        v.pontos.push([+p.lat.toFixed(6), +p.lon.toFixed(6)]);
        trilha?.addLatLng(ll);
      }
    }
    gpsInfo();
  };

  const pedirTelaLigada = async () => {
    try { wake = await navigator.wakeLock?.request('screen'); } catch { wake = null; }
  };
  const aoVoltarVisivel = () => { if (os.viagem && document.visibilityState === 'visible') pedirTelaLigada(); };
  document.addEventListener('visibilitychange', aoVoltarVisivel);

  const iniciarViagem = async () => {
    os.viagem = { inicio: new Date().toISOString(), km: 0, pontos: [] };
    if (ultimaPos) os.viagem.pontos.push([ultimaPos.lat, ultimaPos.lon]);
    trilha = L.polyline(os.viagem.pontos, { color: '#ef6c00', weight: 5 }).addTo(mapa);
    await pedirTelaLigada();
    await ctx.salvar(os);
    tSalvar = setInterval(() => ctx.salvar(os), 20000);
    seguir = true;
    botaoViagem();
    ctx.toast('Viagem iniciada. Deixe o app aberto para medir os km.');
  };
  const encerrarViagem = async () => {
    const v = os.viagem; if (!v) return;
    clearInterval(tSalvar);
    os.viagens = os.viagens || [];
    os.viagens.push({ inicio: v.inicio, fim: new Date().toISOString(), km: +v.km.toFixed(2) });
    os.kmReal = +((os.kmReal || 0) + v.km).toFixed(2);
    os.viagem = null;
    try { await wake?.release(); } catch { /* ignora */ }
    wake = null;
    await ctx.salvar(os);
    botaoViagem();
    const c = ctx.combustivel(v.km);
    ctx.toast(`Viagem: ${fmtKm(v.km)} · ${brl(c.custo)} de combustível`);
    gpsInfo();
  };
  const botaoViagem = () => {
    const b = document.getElementById('mViagem'); if (!b) return;
    b.innerHTML = os.viagem ? '&#9632; Encerrar viagem' : '&#9654; Iniciar viagem';
    b.classList.toggle('perigo-cheio', !!os.viagem);
  };

  mapa.on('click', async e => {
    if (!ajustando) return;
    ajustando = false;
    document.getElementById('mAjustar').classList.remove('on');
    os.cliente.geo = { lat: e.latlng.lat, lon: e.latlng.lng, label: 'Marcado no mapa', aproximado: false, end: os.cliente.endereco };
    ctx.toast('Destino marcado. Recalculando rota...');
    try { await ctx.calcular(os, false); desenharRota(); } catch (err) { ctx.toast(err.message); desenharRota(); }
  });

  document.getElementById('mSeguir').onclick = () => {
    seguir = !seguir;
    document.getElementById('mSeguir').classList.toggle('on', seguir);
    if (seguir && ultimaPos) mapa.setView([ultimaPos.lat, ultimaPos.lon], 16);
  };
  $view.querySelector('.painel').onclick = async e => {
    const a = e.target.closest('[data-m]')?.dataset.m; if (!a) return;
    if (a === 'google') ctx.abrirUrl(linkGoogleMaps(os.cliente.geo, os.cliente.endereco));
    if (a === 'waze') ctx.abrirUrl(linkWaze(os.cliente.geo, os.cliente.endereco));
    if (a === 'recalc') {
      ctx.toast('Calculando rota...');
      try { await ctx.calcular(os, true); desenharRota(); ctx.toast('Rota atualizada'); } catch (err) { ctx.toast(err.message); }
    }
    if (a === 'ajustar') {
      ajustando = !ajustando;
      e.target.classList.toggle('on', ajustando);
      if (ajustando) ctx.toast('Toque no mapa onde fica a casa do cliente');
    }
    if (a === 'viagem') { if (os.viagem) { if (confirm('Encerrar a viagem e salvar os km?')) await encerrarViagem(); } else await iniciarViagem(); }
  };

  // viagem que ficou aberta (app fechado no meio): continua
  if (os.viagem) {
    trilha = L.polyline(os.viagem.pontos || [], { color: '#ef6c00', weight: 5 }).addTo(mapa);
    pedirTelaLigada();
    tSalvar = setInterval(() => ctx.salvar(os), 20000);
    seguir = true;
  }
  botaoViagem();
  desenharRota();
  setTimeout(() => mapa.invalidateSize(), 50);

  acompanharPosicao(aoMover).then(f => { pararGps = f; }).catch(err => {
    const el = document.getElementById('mGps'); if (el) el.textContent = err.message;
  });

  // limpeza ao sair da tela
  return async () => {
    if (os.viagem) {
      if (confirm('Há uma viagem em andamento. Encerrar e salvar os km?')) await encerrarViagem();
      else await ctx.salvar(os); // continua salva; ao voltar ao mapa ela segue
    }
    clearInterval(tSalvar);
    document.removeEventListener('visibilitychange', aoVoltarVisivel);
    try { await wake?.release(); } catch { /* ignora */ }
    try { pararGps?.(); } catch { /* ignora */ }
    mapa.remove();
  };
}
