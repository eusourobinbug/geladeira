// Rota até o cliente: endereço -> coordenadas -> rota (km, tempo, pedágio, trânsito) -> combustível.
// Sem chave: OpenStreetMap (Nominatim) + OSRM (grátis, sem trânsito em tempo real).
// Com chave TomTom (grátis até 2.500 consultas/dia): trânsito em tempo real e endereços melhores.
import { Capacitor } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';

const dormir = ms => new Promise(r => setTimeout(r, ms));

async function buscarJSON(url, ms = 15000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(url, { signal: ac.signal, headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error(`serviço respondeu ${r.status}`);
    return await r.json();
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Demorou demais. Verifique a internet.');
    if (e instanceof TypeError) throw new Error('Sem internet ou serviço fora do ar.');
    throw e;
  } finally { clearTimeout(t); }
}

// ---------- GPS ----------
async function garantirPermissao() {
  if (!Capacitor.isNativePlatform()) return;
  let p = await Geolocation.checkPermissions();
  if (p.location !== 'granted') p = await Geolocation.requestPermissions({ permissions: ['location'] });
  if (p.location === 'denied') throw new Error('Permissão de localização negada. Libere em Ajustes > Apps > OS Geladeira > Permissões.');
}
export async function posicaoAtual() {
  await garantirPermissao();
  try {
    const p = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 20000, maximumAge: 10000 });
    return { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy };
  } catch (e) {
    throw new Error('Não consegui pegar o GPS. Ligue a localização do celular. (' + (e.message || e) + ')');
  }
}
export async function acompanharPosicao(cb) {
  await garantirPermissao();
  const id = await Geolocation.watchPosition({ enableHighAccuracy: true, timeout: 30000, maximumAge: 3000 }, (p, err) => {
    if (err || !p) { cb(null, err); return; }
    cb({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, vel: p.coords.speed, t: p.timestamp });
  });
  return () => Geolocation.clearWatch({ id });
}

export function distanciaKm(a, b) {
  const R = 6371, rad = x => x * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// ---------- CEP (ViaCEP) ----------
export async function buscarCEP(cep) {
  const d = String(cep).replace(/\D/g, '');
  if (d.length !== 8) return null;
  const j = await buscarJSON(`https://viacep.com.br/ws/${d}/json/`, 10000);
  if (j.erro) return null;
  return j; // logradouro, bairro, localidade, uf
}

// ---------- Endereço -> coordenadas ----------
function variantesEndereco(end) {
  const limpo = end.replace(/\n/g, ', ').replace(/\s+/g, ' ').replace(/\b(n[º°o]\.?|número)\s*/gi, '').trim();
  const partes = limpo.split(/\s*[,;]\s*|\s+-\s+/).filter(Boolean)
    .filter(p => !/^(apto?|apartamento|casa|bloco|bl|fundos|frente|sala|lote|quadra|qd|lt)\b/i.test(p));
  const v = [limpo, partes.join(', ')];
  if (partes.length >= 3) v.push([partes[0], partes[1], partes[partes.length - 1]].join(', '));
  if (partes.length >= 2) v.push([partes[0], partes[partes.length - 1]].join(', '));
  return [...new Set(v)];
}
async function nominatim(q) {
  const j = await buscarJSON(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=br&accept-language=pt-BR&q=${encodeURIComponent(q)}`);
  return j[0] ? { lat: +j[0].lat, lon: +j[0].lon, label: j[0].display_name, tipo: j[0].addresstype || j[0].type } : null;
}
async function tomtomGeo(q, key) {
  const j = await buscarJSON(`https://api.tomtom.com/search/2/geocode/${encodeURIComponent(q)}.json?key=${encodeURIComponent(key)}&countrySet=BR&limit=1&language=pt-BR`);
  const r = j.results?.[0];
  return r ? { lat: r.position.lat, lon: r.position.lon, label: r.address?.freeformAddress, tipo: r.type } : null;
}
const ehAproximado = tipo => /^(city|town|village|municipality|state|county|Geography|suburb|neighbourhood|quarter)$/i.test(tipo || '');

export async function geocodificar(endereco, cfg) {
  if (!endereco || !endereco.trim()) throw new Error('Preencha o endereço do cliente');
  if (cfg.tomtomKey) {
    try {
      const r = await tomtomGeo(endereco.replace(/\n/g, ', '), cfg.tomtomKey);
      if (r) return { ...r, aproximado: ehAproximado(r.tipo) };
    } catch { /* tenta OpenStreetMap */ }
  }
  const vs = variantesEndereco(endereco);
  for (let i = 0; i < vs.length; i++) {
    if (i) await dormir(1100); // regra de uso do Nominatim: 1 consulta por segundo
    const r = await nominatim(vs[i]);
    if (r) return { ...r, aproximado: i >= 2 || ehAproximado(r.tipo) };
  }
  throw new Error('Endereço não encontrado no mapa. Confira rua e cidade, ou marque o local no mapa.');
}

// ---------- Rota ----------
function reduzir(pontos, max = 400) {
  if (pontos.length <= max) return pontos;
  const passo = Math.ceil(pontos.length / max);
  const r = pontos.filter((_, i) => i % passo === 0);
  r.push(pontos[pontos.length - 1]);
  return r.map(([a, b]) => [+a.toFixed(5), +b.toFixed(5)]);
}

async function rotaOSRM(o, d) {
  const base = `https://router.project-osrm.org/route/v1/driving/${o.lon},${o.lat};${d.lon},${d.lat}?overview=full&geometries=geojson&steps=true`;
  const conv = r => ({
    km: r.distance / 1000, min: r.duration / 60, atrasoMin: null,
    pedagio: r.legs.some(l => l.steps.some(s => (s.intersections || []).some(i => (i.classes || []).includes('toll')))),
    pontos: reduzir(r.geometry.coordinates.map(([lon, lat]) => [lat, lon])),
  });
  const j = await buscarJSON(base + '&alternatives=true');
  if (j.code !== 'Ok' || !j.routes?.length) throw new Error('Não achei rota até esse endereço');
  const rotas = j.routes.map(conv);
  let semPedagio = null;
  if (rotas.every(r => r.pedagio)) {
    try {
      const j2 = await buscarJSON(base + '&exclude=toll');
      if (j2.code === 'Ok' && j2.routes?.[0]) semPedagio = conv(j2.routes[0]);
    } catch { /* servidor pode não aceitar exclude */ }
  }
  return { fonte: 'OpenStreetMap (sem trânsito em tempo real)', rotas, semPedagio };
}

async function rotaTomTom(o, d, key) {
  const base = `https://api.tomtom.com/routing/1/calculateRoute/${o.lat},${o.lon}:${d.lat},${d.lon}/json?key=${encodeURIComponent(key)}` +
    '&traffic=true&travelMode=car&routeType=fastest&sectionType=tollRoad&sectionType=traffic&language=pt-BR';
  const conv = r => ({
    km: r.summary.lengthInMeters / 1000,
    min: r.summary.travelTimeInSeconds / 60,
    atrasoMin: (r.summary.trafficDelayInSeconds || 0) / 60,
    lentidoes: (r.sections || []).filter(s => s.sectionType === 'TRAFFIC').length,
    pedagio: (r.sections || []).some(s => s.sectionType === 'TOLL_ROAD'),
    pontos: reduzir(r.legs.flatMap(l => l.points.map(p => [p.latitude, p.longitude]))),
  });
  const j = await buscarJSON(base + '&maxAlternatives=2');
  if (!j.routes?.length) throw new Error('Não achei rota até esse endereço');
  const rotas = j.routes.map(conv);
  let semPedagio = null;
  if (rotas.every(r => r.pedagio)) {
    try { const j2 = await buscarJSON(base + '&avoid=tollRoads'); if (j2.routes?.[0]) semPedagio = conv(j2.routes[0]); } catch { /* ignora */ }
  }
  return { fonte: 'TomTom (com trânsito em tempo real)', rotas, semPedagio };
}

export async function calcularRota(origem, destino, cfg) {
  let r;
  if (cfg.tomtomKey) {
    try { r = await rotaTomTom(origem, destino, cfg.tomtomKey); } catch (e) { console.warn('TomTom falhou', e); }
  }
  if (!r) r = await rotaOSRM(origem, destino);
  r.rotas.sort((a, b) => a.min - b.min); // melhor rota = mais rápida
  return r;
}

// ---------- Combustível ----------
export function combustivel(km, cfg) {
  const consumo = +cfg.consumoKmL || 10, preco = +cfg.precoCombustivel || 0;
  const litros = km / consumo;
  return { litros, custo: litros * preco, consumo, preco };
}
// custo de combustível da OS: usa km rodados de verdade (GPS) se houver, senão a estimativa
export function custoCombustivelOS(os, cfg) {
  const r = os.rota || {};
  const base = { consumoKmL: r.consumo || cfg.consumoKmL, precoCombustivel: r.preco || cfg.precoCombustivel };
  if (os.kmReal > 0) return { ...combustivel(os.kmReal, base), km: os.kmReal, real: true };
  if (r.kmTotal > 0) return { ...combustivel(r.kmTotal, base), km: r.kmTotal, real: false };
  return { litros: 0, custo: 0, km: 0, real: false };
}

// ---------- Abrir navegação externa ----------
export function linkGoogleMaps(dest, endereco) {
  const d = dest ? `${dest.lat},${dest.lon}` : encodeURIComponent(endereco || '');
  return `https://www.google.com/maps/dir/?api=1&destination=${d}&travelmode=driving`;
}
export function linkWaze(dest, endereco) {
  return dest ? `https://waze.com/ul?ll=${dest.lat},${dest.lon}&navigate=yes` : `https://waze.com/ul?q=${encodeURIComponent(endereco || '')}&navigate=yes`;
}

export const fmtMin = m => {
  if (m == null) return '';
  m = Math.round(m);
  return m >= 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}` : `${m} min`;
};
export const fmtKm = k => `${(+k || 0).toLocaleString('pt-BR', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} km`;
