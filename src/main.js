// OS Geladeira - app de ordem de serviço para técnico de geladeira
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { App } from '@capacitor/app';
import { gerarPDF } from './pdf.js';
import { telaMapa } from './mapa.js';
import {
  geocodificar, calcularRota, combustivel, custoCombustivelOS, posicaoAtual, buscarCEP,
  linkGoogleMaps, linkWaze, fmtKm, fmtMin,
} from './rota.js';
import {
  TIPOS_OS, TIPO_INFO, tipoDe, statusDoTipo, FINALIZADOS, statusCor, esc, brl, dataBR, hoje, pad,
  parseMoney, fmtIn, totais, descAparelho, soDigitos, validadeGarantia, diasEntre, migrarStatusCompra,
  CHECKLIST, resumoChecklist, somarDias,
} from './util.js';
import {
  iniciarSync, marcarAlterado, conectar, retomar, desconectar, sincronizar, agendar, numeroNaNuvem,
  estadoSync, aoMudarEstado, testarNuvem,
} from './sync.js';

// ---------------- Banco de dados (IndexedDB, só no aparelho) ----------------
let dbp;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open('os-geladeira', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('os', { keyPath: 'id' });
      r.result.createObjectStore('kv');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => res(req && req.result);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}
function normalizar(o) {
  o.tipo = tipoDe(o);
  if (o.tipo === 'Compra') o.status = migrarStatusCompra(o.status);
  o.cliente = { nome: '', telefone: '', endereco: '', documento: '', email: '', cep: '', ...(o.cliente || {}) };
  o.aparelho = { tipo: '', marca: '', modelo: '', serie: '', voltagem: '', cor: '', ...(o.aparelho || {}) };
  o.pecas = o.pecas || [];
  o.fotos = o.fotos || [];
  o.viagens = o.viagens || [];
  return o;
}
const listarOS = async () => (await tx('os', 'readonly', s => s.getAll())).map(normalizar);
const lerOS = async id => { const o = await tx('os', 'readonly', s => s.get(id)); return o ? normalizar(o) : o; };
const lerKV = k => tx('kv', 'readonly', s => s.get(k));
const gravarKV = (k, v) => tx('kv', 'readwrite', s => s.put(v, k));
// gravação "crua" (usada também quando chega mudança da nuvem) e gravação normal (avisa a nuvem)
const gravarOSLocal = o => tx('os', 'readwrite', s => s.put(o));
const apagarOSLocal = id => tx('os', 'readwrite', s => s.delete(id));
async function gravarOS(o) {
  await gravarOSLocal(o);
  if (!o.exemplo) marcarAlterado('os', o.id); // exemplos ficam só no celular
}
async function apagarOS(id) {
  const o = await tx('os', 'readonly', s => s.get(id));
  await apagarOSLocal(id);
  if (o && !o.exemplo) marcarAlterado('os', id);
}

const CFG_PADRAO = {
  nome: '', telefone: '', documento: '', endereco: '', email: '', tecnico: '', logo: null,
  garantiaDias: 90,
  termos: 'Garantia válida para o serviço executado e as peças substituídas, a contar da data de entrega. ' +
    'A garantia não cobre mau uso, quedas, oscilação de energia ou aparelho aberto por terceiros. ' +
    'Aparelhos não retirados em até 90 dias após o aviso de conclusão poderão ter cobrança de armazenagem.',
  proximoNumero: 1,
  // deslocamento
  saida: { endereco: '', lat: null, lon: null },
  combustivelTipo: 'Gasolina',
  precoCombustivel: 6.29,
  consumoKmL: 10,
  idaVolta: true,
  tomtomKey: '',
  tema: 'Automático', // Automático (segue o celular), Claro ou Escuro
};
async function lerCfg() {
  const c = { ...CFG_PADRAO, ...((await lerKV('config')) || {}) };
  c.saida = { ...CFG_PADRAO.saida, ...(c.saida || {}) };
  return c;
}
// próximo número de atendimento (não repete entre celulares quando a nuvem está ligada; exemplos não contam)
async function novoNumero() {
  const c2 = await lerCfg();
  const maior = (await listarOS()).filter(o => !o.exemplo).reduce((m, o) => Math.max(m, o.numero || 0), 0);
  const n = await numeroNaNuvem(Math.max(c2.proximoNumero || 1, maior + 1));
  c2.proximoNumero = n + 1;
  await gravarCfg(c2);
  return n;
}
async function gravarCfg(c) {
  await gravarKV('config', c);
  marcarAlterado('config', 'config');
}

// ---------------- Utilidades de tela ----------------
const $view = document.getElementById('view');
const $titulo = document.getElementById('titulo');
const $acoes = document.getElementById('acoesTopo');
const $voltar = document.getElementById('btnVoltar');
let toastT;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 3200);
}
function topo(titulo, voltar, acoesHtml = '') {
  $titulo.textContent = titulo;
  $voltar.hidden = !voltar;
  // nas telas principais, botão para trocar entre tema claro e escuro
  if (!voltar) acoesHtml = '<button class="ico" id="bNuvem" aria-label="Nuvem" hidden>&#9729;</button>' +
    '<button class="ico" id="bTema" aria-label="Tema claro ou escuro">&#9681;</button>' + acoesHtml;
  $acoes.innerHTML = acoesHtml;
  const bt = document.getElementById('bTema');
  if (bt) bt.onclick = async () => {
    const cfg = await lerCfg();
    cfg.tema = document.documentElement.dataset.tema === 'escuro' ? 'Claro' : 'Escuro';
    await gravarCfg(cfg); aplicarTema(cfg.tema);
    toast(`Tema ${cfg.tema.toLowerCase()}`);
  };
  const bn = document.getElementById('bNuvem');
  if (bn) bn.onclick = () => {
    const e = estadoSync();
    toast(e.status === 'erro' ? e.msg : e.status === 'ok' ? `Nuvem em dia${e.pendentes ? ` (${e.pendentes} para enviar)` : ''}. Conferindo...` : 'Sincronizando...');
    sincronizar();
  };
  pintarNuvem();
}
// ícone da nuvem no topo: verde = em dia, azul piscando = sincronizando, laranja = problema
function pintarNuvem(e = estadoSync()) {
  const bn = document.getElementById('bNuvem'); if (!bn) return;
  bn.hidden = e.status === 'desligado';
  bn.className = `ico nuvem n-${e.status}${e.pendentes ? ' n-pend' : ''}`;
  bn.title = e.status === 'erro' ? e.msg : '';
}

// ---------------- Tema claro / escuro ----------------
const mqEscuro = window.matchMedia('(prefers-color-scheme: dark)');
let temaAtual = 'Automático';
function aplicarTema(tema = temaAtual) {
  temaAtual = tema || 'Automático';
  const escuro = temaAtual === 'Escuro' || (temaAtual === 'Automático' && mqEscuro.matches);
  document.documentElement.dataset.tema = escuro ? 'escuro' : 'claro';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', escuro ? '#0e131e' : '#0a0e18');
}
mqEscuro.addEventListener?.('change', () => aplicarTema());
const get = (o, p) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o) ?? '';
function set(o, p, v) {
  const ks = p.split('.'); let a = o;
  ks.slice(0, -1).forEach(k => { if (a[k] == null) a[k] = {}; a = a[k]; });
  a[ks[ks.length - 1]] = v;
}
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
function abrirUrl(url) {
  if (Capacitor.isNativePlatform()) window.location.href = url; else window.open(url, '_blank');
}

function lerImagem(file, max = 1280, tipo = 'image/jpeg', q = 0.72) {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => {
      const img = new Image();
      img.onload = () => {
        let w = img.naturalWidth, h = img.naturalHeight;
        const k = Math.min(1, max / Math.max(w, h));
        w = Math.round(w * k); h = Math.round(h * k);
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const x = c.getContext('2d');
        if (tipo === 'image/jpeg') { x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); }
        x.drawImage(img, 0, 0, w, h);
        res({ src: c.toDataURL(tipo, q), w, h });
      };
      img.onerror = () => rej(new Error('Imagem inválida'));
      img.src = fr.result;
    };
    fr.onerror = () => rej(fr.error);
    fr.readAsDataURL(file);
  });
}
function escolherArquivo(accept, { capture = false, multiple = false } = {}) {
  return new Promise(res => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept; i.multiple = multiple;
    if (capture) i.setAttribute('capture', 'environment');
    i.onchange = () => res([...i.files]);
    i.click();
  });
}

// ---------------- Navegação ----------------
const pilha = [];
let modalAberto = null;
let sujo = false;
let limparTela = null; // limpeza da tela atual (ex.: parar GPS do mapa)
function ir(tela, arg, substituir = false) {
  if (substituir) pilha.pop();
  pilha.push({ tela, arg });
  render();
}
async function voltar() {
  if (modalAberto) { modalAberto(); return; }
  if (pilha.length <= 1) { App.exitApp?.(); return; }
  if (sujo && !confirm('Sair sem salvar as alterações?')) return;
  sujo = false;
  pilha.pop();
  render();
}
$voltar.onclick = voltar;
if (Capacitor.isNativePlatform()) App.addListener('backButton', voltar);

async function render(manterScroll = false) {
  const y = window.scrollY;
  if (limparTela) { const f = limparTela; limparTela = null; try { await f(); } catch (e) { console.error(e); } }
  window.scrollTo(0, 0);
  $view.oninput = $view.onchange = $view.onclick = null;
  document.body.classList.remove('tela-mapa');
  const { tela, arg } = pilha[pilha.length - 1];
  const telas = {
    lista: telaLista, form: telaForm, ver: telaVer, config: telaConfig, mapa: telaMapaOS, estoque: telaEstoque,
    peca: telaPeca, geladeira: telaGeladeiraRapida, caixa: telaCaixa, despesa: telaDespesa,
  };
  telas[tela](arg)
    .then(() => { if (manterScroll) window.scrollTo(0, y); })
    .catch(e => { console.error(e); toast('Erro: ' + e.message); });
}

// ---------------- Deslocamento: rota, km e combustível ----------------
// modo: 'padrao' (endereço de saída das Configurações), 'gps' (posição atual), 'manter' (mesma saída do último cálculo)
async function calcularRotaOS(os, modo = 'padrao') {
  const cfg = await lerCfg();
  let origem;
  if (modo === 'manter' && os.rota?.origem) origem = os.rota.origem;
  else if (modo === 'gps') {
    const p = await posicaoAtual();
    origem = { lat: p.lat, lon: p.lon, label: 'Minha posição (GPS)' };
  } else {
    if (cfg.saida.lat == null && cfg.saida.endereco) {
      const g = await geocodificar(cfg.saida.endereco, cfg);
      cfg.saida = { ...cfg.saida, lat: g.lat, lon: g.lon };
      await gravarCfg(cfg);
    }
    if (cfg.saida.lat != null) origem = { lat: cfg.saida.lat, lon: cfg.saida.lon, label: cfg.saida.endereco || 'Saída' };
    else {
      toast('Sem endereço de saída nas Configurações: usando o GPS');
      const p = await posicaoAtual();
      origem = { lat: p.lat, lon: p.lon, label: 'Minha posição (GPS)' };
    }
  }
  const end = (os.cliente.endereco || '').trim();
  let dest = os.cliente.geo;
  if (!dest || (dest.end || '') !== end) {
    const g = await geocodificar(end, cfg);
    dest = { lat: g.lat, lon: g.lon, label: g.label, aproximado: g.aproximado, end };
    os.cliente.geo = dest;
  }
  const r = await calcularRota(origem, dest, cfg);
  const b = r.rotas[0];
  const kmTotal = b.km * (cfg.idaVolta ? 2 : 1);
  const c = combustivel(kmTotal, cfg);
  os.rota = {
    origem, km: b.km, min: b.min, atrasoMin: b.atrasoMin, lentidoes: b.lentidoes || 0, pedagio: b.pedagio,
    alternativas: r.rotas.slice(1).map(x => ({ km: x.km, min: x.min, pedagio: x.pedagio, atrasoMin: x.atrasoMin })),
    semPedagio: r.semPedagio ? { km: r.semPedagio.km, min: r.semPedagio.min } : null,
    pontos: b.pontos, idaVolta: !!cfg.idaVolta, kmTotal, litros: c.litros, custo: c.custo, preco: c.preco, consumo: c.consumo,
    combustivelTipo: cfg.combustivelTipo, fonte: r.fonte, calculadoEm: new Date().toISOString(),
  };
  return os.rota;
}

function rotaHtml(os, cfg) {
  const r = os.rota;
  const comb = custoCombustivelOS(os, cfg);
  if (!r && !(os.kmReal > 0)) {
    return `<p class="ajuda">Saída: ${esc(cfg.saida.endereco || 'não cadastrada nas Configurações (usa o GPS)')}.<br>
      Preencha o endereço e toque em <b>Calcular km e combustível</b>.</p>`;
  }
  let h = '<dl class="kv">';
  if (r) {
    const transito = r.atrasoMin == null ? 'Sem dados em tempo real (veja no Google Maps/Waze)'
      : r.atrasoMin < 2 ? 'Livre'
        : `<span class="aviso">+${fmtMin(r.atrasoMin)} de atraso</span>${r.lentidoes ? ` (${r.lentidoes} trecho${r.lentidoes > 1 ? 's' : ''} lento${r.lentidoes > 1 ? 's' : ''})` : ''}`;
    h += `<dt>Distância</dt><dd><b>${fmtKm(r.km)}</b> (ida)</dd>
      <dt>Tempo</dt><dd>${fmtMin(r.min)}</dd>
      <dt>Trânsito</dt><dd>${transito}</dd>
      <dt>Pedágio</dt><dd>${r.pedagio ? '<span class="aviso">Sim</span>' + (r.semPedagio ? `<br>Sem pedágio: ${fmtKm(r.semPedagio.km)} · ${fmtMin(r.semPedagio.min)}` : '') : 'Não'}</dd>`;
    if (r.alternativas?.length) h += `<dt>Outras rotas</dt><dd>${r.alternativas.map(a => `${fmtKm(a.km)} · ${fmtMin(a.min)}${a.pedagio ? ' · pedágio' : ''}`).join('<br>')}</dd>`;
    h += `<dt>${r.idaVolta ? 'Ida e volta' : 'Total'}</dt><dd>${fmtKm(r.kmTotal)}</dd>
      <dt>Combustível</dt><dd>${r.litros.toFixed(1).replace('.', ',')} L de ${esc((r.combustivelTipo || 'combustível').toLowerCase())} ≈ <b>${brl(r.custo)}</b>
      <br><span class="ajuda">${brl(r.preco)}/L · ${String(r.consumo).replace('.', ',')} km/L</span></dd>`;
  }
  if (os.kmReal > 0) h += `<dt>Rodado (GPS)</dt><dd><b>${fmtKm(os.kmReal)}</b> ≈ ${brl(comb.custo)}</dd>`;
  h += '</dl>';
  if (r) {
    h += `<p class="ajuda">Melhor rota (a mais rápida) · calculada ${new Date(r.calculadoEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })} · ${esc(r.fonte)}
      ${os.cliente.geo?.aproximado ? '<br><span class="aviso">Endereço achado só de forma aproximada: abra o mapa e use "Ajustar destino".</span>' : ''}</p>`;
  }
  return h;
}

// ---------------- Custos e lucro ----------------
// tudo o que foi gasto com uma geladeira do estoque (mesmo sucata)
function custoCompra(compra, cfg) {
  const t = totais(compra);
  const comb = custoCombustivelOS(compra, cfg).custo;
  const total = t.valor + t.pecas + comb;
  const recuperado = compra.status === 'Sucata' ? (+compra.valorRecuperado || 0) : 0;
  return { valor: t.valor, reforma: t.pecas, comb, total, recuperado, liquido: total - recuperado };
}
function lucroVenda(venda, compra, cfg) {
  const receita = totais(venda).total;
  const cc = compra ? custoCompra(compra, cfg) : { valor: 0, reforma: 0, comb: 0, total: 0 };
  const combVenda = custoCombustivelOS(venda, cfg).custo;
  return { receita, ...cc, combVenda, lucro: receita - cc.total - combVenda };
}
function lucroHtml(l, temCompra) {
  return `<div class="totais lucro">
    <div><span>Venda</span><span>${brl(l.receita)}</span></div>
    ${temCompra ? `<div><span>Pago na compra</span><span>- ${brl(l.valor)}</span></div>
    ${l.reforma ? `<div><span>Peças e gastos</span><span>- ${brl(l.reforma)}</span></div>` : ''}
    ${l.comb ? `<div><span>Combustível (compra)</span><span>- ${brl(l.comb)}</span></div>` : ''}` : '<div><span class="ajuda">Escolha a geladeira do estoque para ver o custo</span><span></span></div>'}
    ${l.combVenda ? `<div><span>Combustível (venda)</span><span>- ${brl(l.combVenda)}</span></div>` : ''}
    <div class="tot ${l.lucro < 0 ? 'neg' : ''}"><span>Lucro</span><span>${brl(l.lucro)}</span></div></div>`;
}
// liga/desliga a geladeira do estoque conforme a venda
async function vincularCompra(venda, compraAntigaId) {
  if (compraAntigaId && compraAntigaId !== venda.compraId) {
    const c = await lerOS(compraAntigaId);
    if (c && c.vendaId === venda.id) { c.status = 'Pronta p/ venda'; c.vendaId = null; await gravarOS(c); }
  }
  if (venda.compraId) {
    const c = await lerOS(venda.compraId);
    if (!c) return;
    if (venda.tipo !== 'Venda' || venda.status === 'Cancelada') {
      if (c.vendaId === venda.id) { c.status = 'Pronta p/ venda'; c.vendaId = null; }
    } else { c.status = 'Vendida'; c.vendaId = venda.id; }
    await gravarOS(c);
  }
}
function infoGarantia(orig) {
  if (!orig) return '';
  const ate = validadeGarantia(orig);
  if (!ate) return `<p class="ajuda">A OS ${pad(orig.numero)} não tem prazo de garantia cadastrado.</p>`;
  const falta = diasEntre(hoje(), ate);
  return falta >= 0
    ? `<p class="ok-txt">Dentro da garantia até ${dataBR(ate)} (faltam ${falta} dia${falta === 1 ? '' : 's'}).</p>`
    : `<p class="aviso">Fora da garantia: venceu em ${dataBR(ate)}.</p>`;
}

// ---------------- Tela: lista ----------------
let filtro = { q: '', status: 'Ativas', tipo: 'Todos' };
async function telaLista() {
  sujo = false;
  topo('Atendimentos', false,
    '<button class="ico" id="bCfg" aria-label="Configurações">&#9881;</button>');
  document.getElementById('bCfg').onclick = () => ir('config');
  const todas = (await listarOS()).sort((a, b) => (!!a.exemplo - !!b.exemplo) || b.numero - a.numero); // exemplos por último
  const chips = (lista, chave) => lista.map(f => `<button class="chip ${filtro[chave] === f ? 'on' : ''}" data-ch="${chave}" data-v="${esc(f)}">${TIPO_INFO[f] ? TIPO_INFO[f].icone + ' ' : ''}${esc(f)}</button>`).join('');
  $view.innerHTML = `
    ${abasHtml('lista')}
    ${avisoExemplos(todas.some(o => o.exemplo))}
    <input class="busca" id="q" type="search" placeholder="Buscar cliente, telefone, nº, marca..." value="${esc(filtro.q)}">
    <div class="chips">${chips(['Ativas', 'Finalizadas', 'Todas'], 'status')}</div>
    <div class="chips">${chips(['Todos', ...TIPOS_OS], 'tipo')}</div>
    <div id="itens"></div>
    <button class="fab" id="nova">+ Novo</button>`;
  const desenhar = () => {
    const q = filtro.q.trim().toLowerCase();
    const qd = soDigitos(q);
    const lst = todas.filter(o => {
      const fim = FINALIZADOS.includes(o.status);
      if (filtro.status === 'Ativas' && fim) return false;
      if (filtro.status === 'Finalizadas' && !fim) return false;
      if (filtro.tipo !== 'Todos' && o.tipo !== filtro.tipo) return false;
      if (!q) return true;
      const alvo = [pad(o.numero), o.cliente?.nome, o.cliente?.endereco, o.aparelho?.marca, o.aparelho?.modelo, o.defeito].join(' ').toLowerCase();
      return alvo.includes(q) || (qd.length >= 3 && soDigitos(o.cliente?.telefone).includes(qd));
    });
    document.getElementById('itens').innerHTML = lst.length ? lst.map(o => {
      const c = statusCor(o.status);
      const ti = TIPO_INFO[o.tipo];
      return `<button class="card os-item" data-id="${o.id}">
        <div class="l1"><span class="num">${ti.icone} ${esc(o.tipo)} ${pad(o.numero)}</span><span class="badge" style="background:${c.bg};color:${c.fg}">${esc(o.status)}</span></div>
        <div class="nome">${esc(o.cliente?.nome || (o.tipo === 'Compra' ? '(vendedor)' : '(sem nome)'))}</div>
        <div class="l3"><span>${esc(descAparelho(o) || '-')}</span><span>${brl(totais(o).total)}</span></div>
        <div class="l3"><span>${dataBR(o.dataEntrada)}</span><span>${o.rota ? fmtKm(o.rota.kmTotal) + ' · ' : ''}${esc(o.cliente?.telefone || '')}</span></div>
      </button>`;
    }).join('') : `<div class="vazio"><b>&#10052;</b>${todas.length ? 'Nada encontrado.' : 'Nenhum atendimento ainda.<br>Toque em <b style="display:inline;font-size:inherit">+ Novo</b> para começar.'}</div>`;
  };
  desenhar();
  document.getElementById('q').oninput = e => { filtro.q = e.target.value; desenhar(); };
  $view.querySelectorAll('.chip').forEach(b => b.onclick = () => {
    filtro[b.dataset.ch] = b.dataset.v;
    $view.querySelectorAll(`.chip[data-ch="${b.dataset.ch}"]`).forEach(x => x.classList.toggle('on', x === b));
    desenhar();
  });
  document.getElementById('itens').onclick = e => {
    const b = e.target.closest('.os-item'); if (b) ir('ver', b.dataset.id);
  };
  document.getElementById('nova').onclick = () => ir('form', null);
  $view.querySelector('.abas').onclick = e => { const a = e.target.closest('[data-aba]'); if (a && a.dataset.aba !== 'lista') irAba(a.dataset.aba); };
}

// ---------------- Tela: formulário ----------------
const TIPOS_APARELHO = ['Geladeira 1 porta', 'Duplex', 'Frost Free', 'Inverse', 'Side by Side', 'French Door', 'Freezer vertical',
  'Freezer horizontal', 'Frigobar', 'Expositor / comercial', 'Outro'];
const MARCAS = ['Brastemp', 'Consul', 'Electrolux', 'Continental', 'Panasonic', 'Samsung', 'LG', 'Midea', 'Philco',
  'Esmaltec', 'Bosch', 'GE', 'Mueller', 'Gelopar', 'Metalfrio', 'Fricon'];
const PAGTO = ['', 'Dinheiro', 'Pix', 'Cartão de débito', 'Cartão de crédito', 'Boleto', 'Transferência', 'Troca'];

async function novaOS(tipo = 'Conserto') {
  const cfg = await lerCfg();
  return normalizar({
    id: uid(), numero: null, tipo, status: statusDoTipo(tipo)[0], criadaEm: new Date().toISOString(),
    cliente: {}, aparelho: { tipo: 'Frost Free', voltagem: '127V' },
    dataEntrada: hoje(), previsao: '', dataEntrega: '', tecnico: cfg.tecnico || '',
    local: 'Domicílio', defeito: '', diagnostico: '', servico: '',
    pecas: [], maoDeObra: 0, deslocamento: 0, desconto: 0, orcamento: 0, valorCompra: 0, valorVenda: 0,
    formaPagamento: '', pago: false, coberto: true, osOrigem: null, compraId: null,
    garantiaDias: tipo === 'Compra' ? 0 : cfg.garantiaDias, observacoes: '', fotos: [], assinatura: null, nomeAssinante: '',
  });
}

async function telaForm(arg) {
  const orig = arg && typeof arg === 'object' ? arg : arg ? await lerOS(arg) : await novaOS();
  if (!orig) { toast('Atendimento não encontrado'); voltar(); return; }
  const cur = structuredClone(orig);
  const cfg = await lerCfg();
  const todas = await listarOS();
  const porId = new Map(todas.map(o => [o.id, o]));
  const clientes = new Map();
  todas.forEach(o => { if (o.cliente?.nome && !clientes.has(o.cliente.nome)) clientes.set(o.cliente.nome, o.cliente); });

  const F = (label, path, o = {}) => {
    const v = get(cur, path);
    let campo;
    if (o.area) campo = `<textarea data-f="${path}" rows="${o.rows || 3}" placeholder="${o.ph || ''}">${esc(v)}</textarea>`;
    else if (o.opcoes) campo = `<select data-f="${path}">${o.opcoes.map(x => `<option ${v === x ? 'selected' : ''} value="${esc(x)}">${esc(x || '—')}</option>`).join('')}</select>`;
    else campo = `<input data-f="${path}" ${o.money ? 'data-money' : ''} ${o.num ? 'data-num' : ''} type="${o.type || 'text'}"
      ${o.im ? `inputmode="${o.im}"` : ''} ${o.list ? `list="${o.list}"` : ''} ${o.ac ? `autocomplete="${o.ac}"` : ''}
      value="${esc(o.money ? fmtIn(v) : v)}" placeholder="${o.ph || ''}">`;
    return `<label class="fld ${o.full ? 'full' : ''}"><span>${label}</span>${campo}</label>`;
  };
  const chk = (id, label, v) => `<label class="check"><input type="checkbox" id="${id}" ${v ? 'checked' : ''}> ${label}</label>`;

  const pecasHtml = () => cur.pecas.map((p, i) => `
    <div class="peca">
      ${F('Peça / material', `pecas.${i}.desc`, { ph: 'Ex.: termostato' })}
      ${F('Qtd', `pecas.${i}.qtd`, { im: 'decimal', num: true })}
      ${F('Valor un.', `pecas.${i}.valor`, { im: 'decimal', money: true, ph: '0,00' })}
      <button class="rm" data-acao="rmPeca" data-i="${i}" aria-label="Remover peça">&#10005;</button>
    </div>`).join('') || '<p class="ajuda">Nenhuma peça adicionada.</p>';

  const totaisHtml = () => {
    const t = totais(cur), tipo = cur.tipo;
    const linha = (k, v, menos) => `<div><span>${k}</span><span>${menos ? '- ' : ''}${brl(v)}</span></div>`;
    if (tipo === 'Compra') {
      const c = custoCompra(cur, cfg);
      return linha('Valor pago', c.valor) + (c.reforma ? linha('Peças e gastos', c.reforma) : '') + (c.comb ? linha('Combustível', c.comb) : '') +
        `<div class="tot"><span>Gasto total</span><span>${brl(c.total)}</span></div>` +
        (cur.status === 'Sucata' ? linha('Recuperado com sucata/peças', c.recuperado, true) +
          `<div class="tot neg"><span>Prejuízo final</span><span>${brl(c.liquido)}</span></div>` : '');
    }
    if (tipo === 'Venda') {
      return linha('Geladeira', t.valor) + (t.deslocamento ? linha('Entrega / deslocamento', t.deslocamento) : '') +
        (t.desconto ? linha('Desconto', t.desconto, true) : '') + `<div class="tot"><span>Total${t.coberto ? ' (coberto pela garantia)' : ''}</span><span>${brl(t.total)}</span></div>`;
    }
    let h = '';
    if (tipo !== 'Diagnóstico') h += linha('Peças', t.pecas);
    h += linha(tipo === 'Diagnóstico' ? 'Taxa de diagnóstico' : 'Mão de obra', t.maoDeObra);
    if (t.deslocamento) h += linha('Visita / deslocamento', t.deslocamento);
    if (t.desconto) h += linha('Desconto', t.desconto, true);
    h += `<div class="tot"><span>Total${t.coberto ? ' (coberto pela garantia)' : ''}</span><span>${brl(t.total)}</span></div>`;
    if (tipo === 'Diagnóstico' && +cur.orcamento) h += linha('Orçamento do conserto', cur.orcamento);
    const comb = custoCombustivelOS(cur, cfg).custo;
    if (comb) h += `<div class="sub"><span>Seu gasto com combustível</span><span>${brl(comb)}</span></div>`;
    return h;
  };
  const lucroBox = () => cur.tipo === 'Venda' ? lucroHtml(lucroVenda(cur, porId.get(cur.compraId), cfg), !!porId.get(cur.compraId)) : '';
  const fotosHtml = () => cur.fotos.map((f, i) => `<div class="foto"><img src="${f.src}" alt=""><button data-acao="rmFoto" data-i="${i}" aria-label="Remover foto">&#10005;</button></div>`).join('');
  const assHtml = () => cur.assinatura ? `<img src="${cur.assinatura.src}" alt="Assinatura">` : '<span class="ajuda">Sem assinatura</span>';

  const secaoTipo = () => {
    const tipo = cur.tipo;
    if (tipo === 'Garantia') {
      const origens = todas.filter(o => ['Conserto', 'Venda'].includes(o.tipo) && o.numero && o.id !== cur.id)
        .sort((a, b) => ((b.cliente.nome === cur.cliente.nome) - (a.cliente.nome === cur.cliente.nome)) || b.numero - a.numero);
      return `<section class="sec"><h2>Garantia de qual atendimento?</h2>
        <label class="fld"><span>Conserto ou venda original</span><select id="selOrigem"><option value="">— escolha —</option>
        ${origens.map(o => `<option value="${o.id}" ${o.id === cur.osOrigem ? 'selected' : ''}>${esc(`${o.tipo} ${pad(o.numero)} · ${o.cliente.nome} · ${descAparelho(o)} (${dataBR(o.dataEntrega || o.dataEntrada)})`)}</option>`).join('')}
        </select></label>
        <div id="infoGar">${infoGarantia(porId.get(cur.osOrigem))}</div>
        ${chk('coberto', 'Coberto pela garantia (sem cobrança)', cur.coberto)}
      </section>`;
    }
    if (tipo === 'Venda') {
      const estoque = todas.filter(o => o.tipo === 'Compra' && (!FINALIZADOS.includes(o.status) || o.id === cur.compraId));
      return `<section class="sec"><h2>Geladeira vendida</h2>
        <label class="fld"><span>Do estoque</span><select id="selCompra"><option value="">— não veio do estoque —</option>
        ${estoque.map(o => `<option value="${o.id}" ${o.id === cur.compraId ? 'selected' : ''}>${esc(`${pad(o.numero)} · ${descAparelho(o) || 'geladeira'} · custo ${brl(custoCompra(o, cfg).total)}`)}</option>`).join('')}
        </select></label>
        ${estoque.length ? '' : '<p class="ajuda">Nenhuma geladeira no estoque. Cadastre as compras com o tipo "Compra".</p>'}
      </section>`;
    }
    return '';
  };
  // ---- diagnóstico rápido: grupos fechados, só abre o que precisar; só o que foi marcado é salvo ----
  const abertos = new Set();
  const checklistHtml = () => {
    const c = cur.checklist || {};
    const r = resumoChecklist(cur);
    const grupos = CHECKLIST.map(g => {
      const nDef = g.itens.filter(i => c[i] === 'def').length, nOk = g.itens.filter(i => c[i] === 'ok').length;
      const aberto = abertos.has(g.grupo);
      return `<button class="chk-grupo ${aberto ? 'on' : ''}" data-acao="chkGrupo" data-g="${g.grupo}">${g.icone} ${g.grupo}
          ${nDef ? `<span class="chk-n def">${nDef}</span>` : ''}${nOk ? `<span class="chk-n ok">${nOk}</span>` : ''}</button>
        ${aberto ? `<div class="chk-itens">${g.itens.map(i => `<button class="chk ${c[i] || ''}" data-acao="chk" data-i="${esc(i)}">${c[i] === 'def' ? '✗ ' : c[i] === 'ok' ? '✓ ' : ''}${esc(i)}</button>`).join('')}</div>` : ''}`;
    }).join('');
    return `<div class="chk-box"><div class="chk-tit">Diagnóstico rápido <small>toque 1× = defeito · 2× = OK · 3× = limpa</small></div>
      <div class="chk-grupos">${grupos}</div>
      ${r.def.length || r.ok.length ? `<div class="chk-resumo">${r.def.length ? `<span class="def">✗ ${esc(r.def.join(', '))}</span>` : ''}${r.ok.length ? `<span class="ok">✓ ${esc(r.ok.join(', '))}</span>` : ''}</div>` : ''}
      ${r.def.length ? `<div class="btns"><button class="btn" data-acao="chkPecas">+ Defeitos nas peças</button><button class="btn" data-acao="chkTexto">Escrever no ${cur.tipo === 'Compra' ? 'estado' : 'diagnóstico'}</button></div>` : ''}</div>`;
  };
  const secaoProblema = () => {
    const tipo = cur.tipo;
    if (tipo === 'Venda') return '';
    if (tipo === 'Compra') {
      return `<section class="sec"><h2>Estado e reforma</h2>
        ${F('Estado da geladeira / defeitos', 'defeito', { area: true, ph: 'Ex.: não gela, borracha rasgada, amassado na porta...' })}
        <div id="chkBox">${checklistHtml()}</div>
        ${F('Reforma feita', 'servico', { area: true })}
        ${cur.status === 'Sucata' ? F('Peças que dá para aproveitar', 'pecasAproveitaveis', { area: true, ph: 'Ex.: compressor bom, motor do ventilador, prateleiras...' }) : ''}</section>`;
    }
    const lab = {
      'Conserto': ['Defeito relatado pelo cliente', 'Diagnóstico técnico', 'Serviço executado'],
      'Diagnóstico': ['Defeito relatado pelo cliente', 'Diagnóstico / o que precisa fazer', null],
      'Garantia': ['Problema relatado na garantia', 'Diagnóstico técnico', 'Serviço executado'],
    }[tipo];
    return `<section class="sec"><h2>Problema e serviço</h2>
      ${F(lab[0], 'defeito', { area: true, ph: 'Ex.: não gela embaixo, faz barulho...' })}
      <div id="chkBox">${checklistHtml()}</div>
      ${F(lab[1], 'diagnostico', { area: true })}
      ${lab[2] ? F(lab[2], 'servico', { area: true }) : ''}</section>`;
  };
  const secaoValores = () => {
    const tipo = cur.tipo;
    let campos;
    if (tipo === 'Compra') {
      campos = `${F('Valor pago (R$)', 'valorCompra', { im: 'decimal', money: true, ph: '0,00' })}
        ${F('Forma de pagamento', 'formaPagamento', { opcoes: PAGTO })}
        ${chk('pago', 'Já paguei o vendedor', cur.pago)}
        ${cur.status === 'Sucata' ? F('Recuperado vendendo sucata/peças (R$)', 'valorRecuperado', { im: 'decimal', money: true, ph: '0,00', full: true }) : ''}`;
    } else if (tipo === 'Venda') {
      campos = `${F('Valor da geladeira (R$)', 'valorVenda', { im: 'decimal', money: true, ph: '0,00' })}
        ${F('Entrega / desloc. (R$)', 'deslocamento', { im: 'decimal', money: true, ph: '0,00' })}
        ${F('Desconto (R$)', 'desconto', { im: 'decimal', money: true, ph: '0,00' })}
        ${F('Forma de pagamento', 'formaPagamento', { opcoes: PAGTO })}
        ${F('Garantia (dias)', 'garantiaDias', { im: 'numeric', num: true })}
        ${chk('pago', 'Pago', cur.pago)}`;
    } else {
      campos = `${F(tipo === 'Diagnóstico' ? 'Taxa de diagnóstico (R$)' : 'Mão de obra (R$)', 'maoDeObra', { im: 'decimal', money: true, ph: '0,00' })}
        ${F('Visita / desloc. (R$)', 'deslocamento', { im: 'decimal', money: true, ph: '0,00' })}
        ${F('Desconto (R$)', 'desconto', { im: 'decimal', money: true, ph: '0,00' })}
        ${tipo === 'Diagnóstico' ? F('Orçamento do conserto (R$)', 'orcamento', { im: 'decimal', money: true, ph: '0,00' }) : F('Garantia (dias)', 'garantiaDias', { im: 'numeric', num: true })}
        ${tipo === 'Diagnóstico' ? '' : F('Você pagou nas peças avulsas (R$)', 'custoPecas', { im: 'decimal', money: true, ph: '0,00', full: true })}
        ${F('Forma de pagamento', 'formaPagamento', { opcoes: PAGTO })}
        ${chk('pago', 'Pago', cur.pago)}`;
    }
    return `<section class="sec"><h2>Valores</h2><div class="grid">${campos}</div>
      <div class="totais" id="totais">${totaisHtml()}</div><div id="lucro">${lucroBox()}</div></section>`;
  };

  const desenhar = () => {
    const tipo = cur.tipo, ti = TIPO_INFO[tipo];
    topo(cur.numero ? `Editar ${tipo} ${pad(cur.numero)}` : `Novo: ${tipo}`, true);
    const st = statusDoTipo(tipo);
    $view.innerHTML = `
      <datalist id="dlMarcas">${MARCAS.map(m => `<option value="${m}">`).join('')}</datalist>
      <datalist id="dlClientes">${[...clientes.keys()].map(n => `<option value="${esc(n)}">`).join('')}</datalist>
      <section class="sec"><h2>Tipo de atendimento</h2>
        <div class="tipos">${TIPOS_OS.map(t => `<button class="tipo ${t === tipo ? 'on' : ''}" data-acao="tipo" data-v="${t}"><b>${TIPO_INFO[t].icone}</b>${t}</button>`).join('')}</div>
        <p class="ajuda">${ti.desc}</p>
      </section>
      ${secaoTipo()}
      <section class="sec"><h2>${ti.pessoa}</h2><div class="grid">
        ${F('Nome', 'cliente.nome', { full: true, list: 'dlClientes', ac: 'off' })}
        ${F('Telefone / WhatsApp', 'cliente.telefone', { type: 'tel', im: 'tel', ph: '(11) 91234-5678' })}
        ${F('CPF / CNPJ', 'cliente.documento', { im: 'numeric' })}
        ${F('CEP', 'cliente.cep', { im: 'numeric', ph: '00000-000' })}
        <div></div>
        ${F('Endereço', 'cliente.endereco', { full: true, area: true, rows: 2, ph: 'Rua, nº, bairro, cidade' })}
      </div></section>

      <section class="sec"><h2>Deslocamento</h2>
        <div id="rotaBox">${rotaHtml(cur, cfg)}</div>
        ${chk('saidaGps', 'Sair da minha posição atual (GPS)', false)}
        <div class="btns"><button class="btn pri" data-acao="calcRota">&#128205; Calcular km e combustível</button>
        <button class="btn" data-acao="mapa">&#128506; Mapa / GPS</button></div>
        <div class="btns"><button class="btn" data-acao="google">Google Maps</button><button class="btn" data-acao="waze">Waze</button></div>
        ${tipo !== 'Compra' ? '<button class="btn blk" data-acao="cobrarDesl">Cobrar o combustível como deslocamento</button>' : ''}
      </section>

      <section class="sec"><h2>Aparelho</h2><div class="grid">
        ${F('Tipo', 'aparelho.tipo', { opcoes: ['', ...TIPOS_APARELHO] })}
        ${F('Marca', 'aparelho.marca', { list: 'dlMarcas' })}
        ${F('Modelo', 'aparelho.modelo', { ph: 'Ex.: BRM44HK' })}
        ${F('Nº de série', 'aparelho.serie')}
        ${F('Voltagem', 'aparelho.voltagem', { opcoes: ['', '127V', '220V', 'Bivolt'] })}
        ${F('Cor', 'aparelho.cor')}
      </div></section>

      <section class="sec"><h2>Atendimento</h2><div class="grid">
        ${F(tipo === 'Compra' ? 'Situação' : 'Status', 'status', { opcoes: st.includes(cur.status) ? st : [cur.status, ...st] })}
        ${F('Local', 'local', { opcoes: ['Domicílio', 'Oficina'] })}
        ${F('Data', 'dataEntrada', { type: 'date' })}
        ${['Compra', 'Venda'].includes(tipo) ? '' : F('Previsão', 'previsao', { type: 'date' })}
        ${F(tipo === 'Compra' ? 'Data de retirada' : 'Data de entrega', 'dataEntrega', { type: 'date' })}
        ${F('Técnico', 'tecnico')}
      </div></section>

      ${secaoProblema()}

      ${['Conserto', 'Garantia', 'Compra'].includes(tipo) ? `<section class="sec"><h2>${tipo === 'Compra' ? 'Gastos com a geladeira (peças, gás, frete, mão de obra paga...)' : 'Peças'}</h2>
        <div id="pecas">${pecasHtml()}</div>
        <div class="btns"><button class="btn" data-acao="addPeca">+ Peça avulsa</button><button class="btn" data-acao="addPecaEst">&#128230; Do estoque</button></div></section>` : ''}

      ${secaoValores()}

      <section class="sec"><h2>Observações</h2>
        ${F('Observações', 'observacoes', { area: true, ph: 'Acessórios, estado do aparelho, combinados...' })}
      </section>

      <section class="sec"><h2>Fotos</h2>
        <div class="btns"><button class="btn" data-acao="fotoCam">&#128247; Tirar foto</button><button class="btn" data-acao="fotoGal">&#128444; Galeria</button></div>
        <div class="fotos" id="fotos">${fotosHtml()}</div>
      </section>

      <section class="sec"><h2>Assinatura ${tipo === 'Compra' ? 'do vendedor' : 'do cliente'}</h2>
        ${F('Nome de quem assina', 'nomeAssinante', { ph: 'Se vazio, usa o nome acima' })}
        <div class="ass-box" id="assBox">${assHtml()}</div>
        <div class="btns"><button class="btn" data-acao="assinar">&#9997; Coletar assinatura</button><button class="btn perigo" data-acao="limparAss">Apagar</button></div>
      </section>

      <div class="salvar"><button class="btn" data-acao="cancelar">Cancelar</button><button class="btn pri" data-acao="salvar">Salvar</button></div>`;
  };

  const atualizarTotais = () => {
    const t = document.getElementById('totais'); if (t) t.innerHTML = totaisHtml();
    const l = document.getElementById('lucro'); if (l) l.innerHTML = lucroBox();
  };
  const atualizarRota = () => { document.getElementById('rotaBox').innerHTML = rotaHtml(cur, cfg); atualizarTotais(); };

  $view.oninput = async e => {
    const el = e.target; const p = el.dataset.f; if (!p) return;
    sujo = true;
    set(cur, p, el.hasAttribute('data-money') ? parseMoney(el.value) : el.hasAttribute('data-num') ? (parseMoney(el.value) || 0) : el.value);
    if (el.hasAttribute('data-money') || el.hasAttribute('data-num')) atualizarTotais();
    if (p === 'cliente.cep' && soDigitos(el.value).length === 8) {
      try {
        const c = await buscarCEP(el.value);
        if (!c) { toast('CEP não encontrado'); return; }
        const end = [c.logradouro, c.bairro, c.localidade && `${c.localidade} - ${c.uf}`].filter(Boolean).join(', ');
        if (!cur.cliente.endereco.trim()) {
          cur.cliente.endereco = end;
          $view.querySelector('[data-f="cliente.endereco"]').value = end;
          toast('Endereço preenchido pelo CEP. Coloque o número da casa.');
        } else toast(`CEP: ${end}`);
      } catch (err) { toast(err.message); }
    }
  };
  $view.onchange = e => {
    const el = e.target;
    if (el.dataset.f === 'cliente.nome') {
      const c = clientes.get(el.value);
      if (c) {
        ['telefone', 'endereco', 'documento', 'cep'].forEach(k => {
          if (!cur.cliente[k] && c[k]) {
            cur.cliente[k] = c[k];
            const x = $view.querySelector(`[data-f="cliente.${k}"]`); if (x) x.value = c[k];
          }
        });
        if (!cur.cliente.geo && c.geo && c.geo.end === cur.cliente.endereco) cur.cliente.geo = c.geo;
      }
    }
    if (el.id === 'pago') { cur.pago = el.checked; sujo = true; }
    if (el.dataset.f === 'status' && cur.tipo === 'Compra') desenhar(); // mostra/esconde campos de sucata
    if (el.id === 'coberto') {
      cur.coberto = el.checked; sujo = true; atualizarTotais();
    }
    if (el.id === 'selOrigem') {
      cur.osOrigem = el.value || null; sujo = true;
      const o = porId.get(cur.osOrigem);
      if (o) {
        if (!cur.cliente.nome) cur.cliente = { ...o.cliente };
        if (!cur.aparelho.marca && !cur.aparelho.modelo) cur.aparelho = { ...o.aparelho };
      }
      desenhar();
    }
    if (el.id === 'selCompra') {
      cur.compraId = el.value || null; sujo = true;
      const o = porId.get(cur.compraId);
      if (o) cur.aparelho = { ...o.aparelho };
      desenhar();
    }
  };

  const addFotos = async files => {
    for (const f of files) {
      try { cur.fotos.push(await lerImagem(f)); sujo = true; } catch (err) { toast(err.message); }
    }
    document.getElementById('fotos').innerHTML = fotosHtml();
  };

  $view.onclick = async e => {
    const b = e.target.closest('[data-acao]'); if (!b) return;
    const a = b.dataset.acao;
    try {
      if (a === 'tipo') {
        const novo = b.dataset.v; if (novo === cur.tipo) return;
        if (cur.tipo === 'Venda' && cur.compraId && !confirm('Esta venda está ligada a uma geladeira do estoque. Mudar o tipo?')) return;
        cur.tipo = novo; sujo = true;
        if (!statusDoTipo(novo).includes(cur.status)) cur.status = statusDoTipo(novo)[0];
        if (novo === 'Garantia') { cur.coberto = cur.coberto ?? true; }
        if (novo === 'Compra') cur.garantiaDias = 0;
        else if (!cur.garantiaDias) cur.garantiaDias = cfg.garantiaDias;
        desenhar();
      }
      if (a === 'calcRota') {
        b.disabled = true; b.textContent = 'Calculando...';
        try {
          await calcularRotaOS(cur, document.getElementById('saidaGps').checked ? 'gps' : 'padrao');
          sujo = true; atualizarRota();
        } finally { b.disabled = false; b.innerHTML = '&#128205; Calcular km e combustível'; }
      }
      if (a === 'mapa') {
        if (!cur.numero) { toast('Salve o atendimento primeiro para abrir o mapa'); return; }
        if (sujo) { await gravarOS(cur); await baixarEstoque(orig, cur); orig.pecas = structuredClone(cur.pecas); sujo = false; }
        ir('mapa', cur.id);
      }
      if (a === 'google') abrirUrl(linkGoogleMaps(cur.cliente.geo, cur.cliente.endereco));
      if (a === 'waze') abrirUrl(linkWaze(cur.cliente.geo, cur.cliente.endereco));
      if (a === 'cobrarDesl') {
        const c = custoCombustivelOS(cur, cfg).custo;
        if (!c) { toast('Calcule a rota primeiro'); return; }
        cur.deslocamento = Math.ceil(c);
        const x = $view.querySelector('[data-f="deslocamento"]'); if (x) x.value = fmtIn(cur.deslocamento);
        sujo = true; atualizarTotais(); toast(`Deslocamento: ${brl(cur.deslocamento)}`);
      }
      if (a === 'chkGrupo') {
        const g = b.dataset.g; if (abertos.has(g)) abertos.delete(g); else abertos.add(g);
        document.getElementById('chkBox').innerHTML = checklistHtml();
      }
      if (a === 'chk') {
        const i = b.dataset.i; cur.checklist = cur.checklist || {};
        const prox = { undefined: 'def', def: 'ok', ok: undefined }[cur.checklist[i]];
        if (prox) cur.checklist[i] = prox; else delete cur.checklist[i];
        sujo = true; document.getElementById('chkBox').innerHTML = checklistHtml();
      }
      if (a === 'chkPecas') {
        // cada peça com defeito vira uma linha de peça (sem repetir); o valor você completa
        const ja = new Set(cur.pecas.map(p => p.desc.trim().toLowerCase()));
        const novas = resumoChecklist(cur).def.filter(n => !ja.has(n.toLowerCase()));
        if (!novas.length) { toast('Essas peças já estão na lista'); return; }
        novas.forEach(n => cur.pecas.push({ desc: n, qtd: 1, valor: 0 }));
        sujo = true;
        const box = document.getElementById('pecas');
        if (box) { box.innerHTML = pecasHtml(); atualizarTotais(); toast(`${novas.length} peça(s) adicionada(s). Coloque os valores.`); box.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
        else toast('Este tipo de atendimento não tem lista de peças');
      }
      if (a === 'chkTexto') {
        const campo = cur.tipo === 'Compra' ? 'defeito' : 'diagnostico';
        const linha = 'Com defeito: ' + resumoChecklist(cur).def.join(', ') + '.';
        if ((cur[campo] || '').includes(linha)) { toast('Já está escrito'); return; }
        cur[campo] = [cur[campo], linha].filter(Boolean).join('\n');
        const el = $view.querySelector(`[data-f="${campo}"]`); if (el) el.value = cur[campo];
        sujo = true; toast('Escrito');
      }
      if (a === 'addPecaEst') {
        const p = await escolherPecaEstoque();
        if (!p) return;
        // na compra/reforma a peça entra pelo custo; no conserto, pelo preço de venda
        cur.pecas.push({ desc: p.nome, qtd: 1, valor: cur.tipo === 'Compra' ? +p.custo || 0 : (+p.precoVenda || +p.custo || 0), estoqueId: p.id });
        sujo = true; document.getElementById('pecas').innerHTML = pecasHtml(); atualizarTotais();
        toast(`${p.nome} adicionada (baixa no estoque ao salvar)`);
      }
      if (a === 'addPeca') {
        cur.pecas.push({ desc: '', qtd: 1, valor: 0 }); sujo = true;
        document.getElementById('pecas').innerHTML = pecasHtml(); atualizarTotais();
        const ins = document.querySelectorAll('#pecas .peca input'); ins[ins.length - 3]?.focus();
      }
      if (a === 'rmPeca') { cur.pecas.splice(+b.dataset.i, 1); sujo = true; document.getElementById('pecas').innerHTML = pecasHtml(); atualizarTotais(); }
      if (a === 'fotoCam') addFotos(await escolherArquivo('image/*', { capture: true }));
      if (a === 'fotoGal') addFotos(await escolherArquivo('image/*', { multiple: true }));
      if (a === 'rmFoto') {
        if (!confirm('Remover esta foto?')) return;
        cur.fotos.splice(+b.dataset.i, 1); sujo = true; document.getElementById('fotos').innerHTML = fotosHtml();
      }
      if (a === 'assinar') {
        const s = await coletarAssinatura();
        if (s) { cur.assinatura = s; sujo = true; document.getElementById('assBox').innerHTML = assHtml(); }
      }
      if (a === 'limparAss') {
        if (!cur.assinatura || !confirm('Apagar a assinatura?')) return;
        cur.assinatura = null; sujo = true; document.getElementById('assBox').innerHTML = assHtml();
      }
      if (a === 'cancelar') voltar();
      if (a === 'salvar') await salvar();
    } catch (err) { console.error(err); toast(err.message); }
  };

  async function salvar() {
    if (!cur.cliente.nome.trim() && cur.tipo !== 'Compra') {
      toast(`Informe o nome do ${TIPO_INFO[cur.tipo].pessoa.toLowerCase()}`);
      $view.querySelector('[data-f="cliente.nome"]').focus(); return;
    }
    cur.pecas = cur.pecas.filter(p => p.desc.trim() || p.valor);
    if (['Entregue', 'Vendida'].includes(cur.status) && !cur.dataEntrega) cur.dataEntrega = hoje();
    if (cur.tipo !== 'Venda') cur.compraId = null;
    const nova = !cur.numero;
    if (nova) {
      cur.numero = await novoNumero();
      delete cur.exemplo; // uma cópia de exemplo salva como nova vira registro de verdade
    }
    cur.atualizadaEm = new Date().toISOString();
    await gravarOS(cur);
    await baixarEstoque(orig, cur);
    if (cur.tipo === 'Venda' || orig.compraId) await vincularCompra(cur, orig.compraId);
    sujo = false;
    toast(`${cur.tipo} ${pad(cur.numero)} salvo`);
    if (nova) ir('ver', cur.id, true); else voltar();
  }

  desenhar();
}

function coletarAssinatura() {
  return new Promise(res => {
    const m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = `<div class="box"><h3>Assinatura</h3><canvas></canvas>
      <p class="ajuda">Assine com o dedo dentro do quadro. Dica: deite o celular para ter mais espaço.</p>
      <div class="btns" style="grid-template-columns:1fr 1fr 1fr"><button class="btn" data-a="limpar">Limpar</button>
      <button class="btn" data-a="cancelar">Cancelar</button><button class="btn pri" data-a="ok">Confirmar</button></div></div>`;
    document.body.appendChild(m);
    const cv = m.querySelector('canvas');
    const ctx = cv.getContext('2d');
    let desenhou = false, ativo = false, ult = null;
    const ajustar = () => {
      const r = cv.getBoundingClientRect(), d = window.devicePixelRatio || 1;
      cv.width = Math.round(r.width * d); cv.height = Math.round(r.height * d);
      ctx.setTransform(d, 0, 0, d, 0, 0);
      ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#0d1b3e'; ctx.fillStyle = '#0d1b3e';
      desenhou = false;
    };
    ajustar();
    const pos = e => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    cv.onpointerdown = e => { ativo = true; ult = pos(e); cv.setPointerCapture(e.pointerId); ctx.beginPath(); ctx.arc(ult.x, ult.y, 1.1, 0, 7); ctx.fill(); };
    cv.onpointermove = e => {
      if (!ativo) return;
      const p = pos(e); ctx.beginPath(); ctx.moveTo(ult.x, ult.y); ctx.lineTo(p.x, p.y); ctx.stroke(); ult = p; desenhou = true;
    };
    cv.onpointerup = cv.onpointercancel = () => { ativo = false; };
    const fechar = v => { modalAberto = null; window.removeEventListener('resize', ajustar); m.remove(); res(v); };
    window.addEventListener('resize', ajustar);
    modalAberto = () => fechar(null);
    m.onclick = e => {
      const a = e.target.dataset.a;
      if (a === 'limpar') { ctx.clearRect(0, 0, cv.width, cv.height); desenhou = false; }
      if (a === 'cancelar') fechar(null);
      if (a === 'ok') {
        if (!desenhou) { toast('Assine antes de confirmar'); return; }
        fechar({ src: cv.toDataURL('image/png'), w: cv.width, h: cv.height });
      }
    };
  });
}

// ---------------- Tela: visualizar ----------------
async function telaVer(id) {
  const os = await lerOS(id);
  if (!os) { pilha.pop(); render(); return; }
  const cfg = await lerCfg();
  const t = totais(os);
  const c = statusCor(os.status);
  const ti = TIPO_INFO[os.tipo];
  const origem = os.osOrigem ? await lerOS(os.osOrigem) : null;
  const compra = os.compraId ? await lerOS(os.compraId) : null;
  const venda = os.vendaId ? await lerOS(os.vendaId) : null;
  topo(`${os.tipo} ${pad(os.numero)}`, true, '<button class="ico" id="bEdit" aria-label="Editar">&#9998;</button>');
  document.getElementById('bEdit').onclick = () => ir('form', os.id);
  const kv = pares => `<dl class="kv">${pares.filter(([, v]) => v).map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
  const bloco = (titulo, txt) => txt ? `<h2>${titulo}</h2><div class="txt">${esc(txt)}</div>` : '';
  const comb = custoCombustivelOS(os, cfg).custo;
  const rc = resumoChecklist(os);
  const chkVer = rc.def.length || rc.ok.length ? `<h2>Diagnóstico rápido</h2><div class="chk-resumo">${rc.def.length ? `<span class="def">✗ ${esc(rc.def.join(', '))}</span>` : ''}${rc.ok.length ? `<span class="ok">✓ ${esc(rc.ok.join(', '))}</span>` : ''}</div>` : '';

  let valores = '';
  if (os.tipo === 'Compra') {
    const cc = custoCompra(os, cfg);
    valores = `<div class="totais"><div><span>Valor pago</span><span>${brl(cc.valor)}</span></div>
      ${cc.reforma ? `<div><span>Peças e gastos</span><span>${brl(cc.reforma)}</span></div>` : ''}
      ${cc.comb ? `<div><span>Combustível</span><span>${brl(cc.comb)}</span></div>` : ''}
      <div class="tot"><span>Gasto total</span><span>${brl(cc.total)}</span></div>
      ${os.status === 'Sucata' ? `<div><span>Recuperado com sucata/peças</span><span>- ${brl(cc.recuperado)}</span></div>
      <div class="tot neg"><span>Prejuízo final</span><span>${brl(cc.liquido)}</span></div>` : ''}</div>
      ${venda ? `<p>Vendida na <a href="#" data-ir="${venda.id}">Venda ${pad(venda.numero)}</a> por ${brl(totais(venda).total)} — lucro <b>${brl(lucroVenda(venda, os, cfg).lucro)}</b></p>` : `<p class="ajuda">No estoque há ${diasEntre(os.dataEntrada || hoje(), hoje())} dia(s).</p>`}`;
  } else if (os.tipo === 'Venda') {
    valores = `<div class="totais"><div><span>Geladeira</span><span>${brl(t.valor)}</span></div>
      ${t.deslocamento ? `<div><span>Entrega / deslocamento</span><span>${brl(t.deslocamento)}</span></div>` : ''}
      ${t.desconto ? `<div><span>Desconto</span><span>- ${brl(t.desconto)}</span></div>` : ''}
      <div class="tot"><span>Total${t.coberto ? ' (coberto pela garantia)' : ''}</span><span>${brl(t.total)}</span></div></div>
      <h2>Lucro</h2>${lucroHtml(lucroVenda(os, compra, cfg), !!compra)}`;
  } else {
    valores = `${os.pecas.length ? `<table class="tab-pecas"><tr><th>Peça</th><th class="r">Qtd</th><th class="r">Total</th></tr>
      ${os.pecas.map(p => `<tr><td>${esc(p.desc)}</td><td class="r">${p.qtd}</td><td class="r">${brl((+p.qtd || 0) * (+p.valor || 0))}</td></tr>`).join('')}</table>` : ''}
      <div class="totais">${os.tipo !== 'Diagnóstico' ? `<div><span>Peças</span><span>${brl(t.pecas)}</span></div>` : ''}
      <div><span>${os.tipo === 'Diagnóstico' ? 'Taxa de diagnóstico' : 'Mão de obra'}</span><span>${brl(t.maoDeObra)}</span></div>
      ${t.deslocamento ? `<div><span>Visita / deslocamento</span><span>${brl(t.deslocamento)}</span></div>` : ''}
      ${t.desconto ? `<div><span>Desconto</span><span>- ${brl(t.desconto)}</span></div>` : ''}
      <div class="tot"><span>Total${t.coberto ? ' (coberto pela garantia)' : ''}</span><span>${brl(t.total)}</span></div>
      ${os.tipo === 'Diagnóstico' && +os.orcamento ? `<div><span>Orçamento do conserto</span><span>${brl(os.orcamento)}</span></div>` : ''}
      ${comb ? `<div class="sub"><span>Seu gasto com combustível</span><span>${brl(comb)}</span></div>
      <div class="sub"><span>Sobra (total − combustível)</span><span>${brl(t.total - comb)}</span></div>` : ''}</div>`;
  }

  const acoesTipo = [];
  if (['Conserto', 'Venda'].includes(os.tipo)) acoesTipo.push('<button class="btn blk" data-acao="garantia">&#128737; Abrir atendimento de garantia</button>');
  if (os.tipo === 'Diagnóstico') acoesTipo.push('<button class="btn blk pri" data-acao="aprovou">Cliente aprovou: abrir conserto</button>');
  if (os.tipo === 'Compra' && os.status === 'Sucata') acoesTipo.push('<button class="btn blk" data-acao="pecaSucata">&#128297; Guardar peça desta sucata no estoque</button>');
  if (os.tipo === 'Compra' && !venda && os.status !== 'Sucata') acoesTipo.push('<button class="btn blk pri" data-acao="vender">&#128176; Vender esta geladeira</button>');

  $view.innerHTML = `
    <div class="card">
      <div class="os-item"><div class="l1"><span class="num">${ti.icone} ${esc(os.tipo)} ${pad(os.numero)}</span>
      <span class="badge" style="background:${c.bg};color:${c.fg}">${esc(os.status)}</span></div>
      <div class="nome">${esc(os.cliente.nome || '')}</div>
      <div class="l3"><span>${esc(descAparelho(os))}</span><span><b>${brl(t.total)}</b></span></div></div>
      <label class="fld"><span>Alterar status</span><select class="status-sel" id="st">${statusDoTipo(os.tipo).map(s => `<option ${s === os.status ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
      <div class="btns">
        <button class="btn pri" data-acao="pdf">&#128196; Enviar PDF</button>
        <button class="btn zap" data-acao="zap">WhatsApp (texto)</button>
      </div>
      <button class="btn blk" data-acao="salvarPdf">Abrir / salvar PDF</button>
      ${acoesTipo.join('')}
    </div>
    ${origem ? `<section class="sec"><h2>Garantia de</h2><p><a href="#" data-ir="${origem.id}">${esc(origem.tipo)} ${pad(origem.numero)}</a> de ${dataBR(origem.dataEntrega || origem.dataEntrada)}</p>${infoGarantia(origem)}
      <p>${os.coberto ? 'Coberto pela garantia.' : '<span class="aviso">Não coberto pela garantia (cobrado).</span>'}</p></section>` : ''}
    ${compra ? `<section class="sec"><h2>Do estoque</h2><p><a href="#" data-ir="${compra.id}">Compra ${pad(compra.numero)}</a> de ${dataBR(compra.dataEntrada)} · custo ${brl(custoCompra(compra, cfg).total)}</p></section>` : ''}
    <section class="sec"><h2>${ti.pessoa}</h2>${kv([['Nome', os.cliente.nome], ['Telefone', os.cliente.telefone], ['CPF/CNPJ', os.cliente.documento], ['Endereço', os.cliente.endereco]])}</section>
    <section class="sec"><h2>Deslocamento</h2><div id="rotaBox">${rotaHtml(os, cfg)}</div>
      <div class="btns"><button class="btn pri" data-acao="calcRota">&#128205; ${os.rota ? 'Atualizar rota' : 'Calcular km'}</button><button class="btn" data-acao="mapa">&#128506; Mapa / GPS</button></div>
      <div class="btns"><button class="btn" data-acao="google">Google Maps</button><button class="btn" data-acao="waze">Waze</button></div>
    </section>
    <section class="sec"><h2>Aparelho</h2>${kv([['Tipo', os.aparelho.tipo], ['Marca', os.aparelho.marca], ['Modelo', os.aparelho.modelo], ['Nº série', os.aparelho.serie], ['Voltagem', os.aparelho.voltagem], ['Cor', os.aparelho.cor]])}</section>
    <section class="sec"><h2>Atendimento</h2>${kv([['Local', os.local], ['Data', dataBR(os.dataEntrada)], ['Previsão', dataBR(os.previsao)], [os.tipo === 'Compra' ? 'Retirada' : 'Entrega', dataBR(os.dataEntrega)], ['Técnico', os.tecnico], ['Garantia', +os.garantiaDias ? `${os.garantiaDias} dias${validadeGarantia(os) ? ` (até ${dataBR(validadeGarantia(os))})` : ''}` : '']])}</section>
    ${(os.defeito || os.diagnostico || os.servico || chkVer) ? `<section class="sec">${bloco(os.tipo === 'Compra' ? 'Estado / defeitos' : 'Defeito relatado', os.defeito)}${chkVer}${bloco('Diagnóstico', os.diagnostico)}${bloco(os.tipo === 'Compra' ? 'Reforma feita' : 'Serviço executado', os.servico)}</section>` : ''}
    <section class="sec"><h2>Valores</h2>${valores}
      ${kv([['Pagamento', os.formaPagamento], ['Situação', os.pago ? 'Pago' : 'Pendente']])}
    </section>
    ${os.observacoes ? `<section class="sec">${bloco('Observações', os.observacoes)}</section>` : ''}
    ${os.fotos.length ? `<section class="sec"><h2>Fotos</h2><div class="fotos">${os.fotos.map(f => `<div class="foto"><img src="${f.src}" alt=""></div>`).join('')}</div></section>` : ''}
    ${os.assinatura ? `<section class="sec"><h2>Assinatura</h2><div class="ass-box"><img src="${os.assinatura.src}" alt=""></div></section>` : ''}
    <button class="btn blk" data-acao="duplicar">Novo atendimento para este cliente</button>
    <button class="btn blk perigo" data-acao="excluir">Excluir</button>`;

  document.getElementById('st').onchange = async e => {
    os.status = e.target.value;
    if (['Entregue', 'Vendida'].includes(os.status) && !os.dataEntrega) os.dataEntrega = hoje();
    os.atualizadaEm = new Date().toISOString();
    await gravarOS(os);
    if (os.tipo === 'Venda') await vincularCompra(os, os.compraId);
    toast('Status alterado'); render();
  };
  $view.onclick = async e => {
    const link = e.target.closest('[data-ir]');
    if (link) { e.preventDefault(); ir('ver', link.dataset.ir); return; }
    const b = e.target.closest('[data-acao]'); if (!b) return;
    const a = b.dataset.acao;
    try {
      if (a === 'pdf') await enviarPDF(os, cfg, false, origem);
      if (a === 'salvarPdf') await enviarPDF(os, cfg, true, origem);
      if (a === 'zap') enviarWhats(os, cfg, origem);
      if (a === 'calcRota') {
        b.disabled = true; b.textContent = 'Calculando...';
        await calcularRotaOS(os); await gravarOS(os); render();
      }
      if (a === 'mapa') ir('mapa', os.id);
      if (a === 'google') abrirUrl(linkGoogleMaps(os.cliente.geo, os.cliente.endereco));
      if (a === 'waze') abrirUrl(linkWaze(os.cliente.geo, os.cliente.endereco));
      if (a === 'garantia') {
        const n = await novaOS('Garantia');
        Object.assign(n, { osOrigem: os.id, cliente: { ...os.cliente }, aparelho: { ...os.aparelho }, coberto: true });
        ir('form', n);
      }
      if (a === 'aprovou') {
        const n = await novaOS('Conserto');
        Object.assign(n, {
          cliente: { ...os.cliente }, aparelho: { ...os.aparelho }, defeito: os.defeito, diagnostico: os.diagnostico,
          observacoes: `Aprovado no diagnóstico ${pad(os.numero)}${+os.orcamento ? ` (orçamento ${brl(os.orcamento)})` : ''}.`,
          rota: os.rota, status: 'Em conserto',
        });
        ir('form', n);
      }
      if (a === 'pecaSucata') { ir('peca', { sucataId: os.id }); return; }
      if (a === 'vender') {
        const n = await novaOS('Venda');
        Object.assign(n, { compraId: os.id, aparelho: { ...os.aparelho } });
        ir('form', n);
      }
      if (a === 'duplicar') {
        const n = await novaOS(os.tipo === 'Compra' || os.tipo === 'Venda' ? 'Conserto' : os.tipo);
        n.cliente = { ...os.cliente };
        if (os.tipo !== 'Venda' && os.tipo !== 'Compra') n.aparelho = { ...os.aparelho };
        ir('form', n);
      }
      if (a === 'excluir') {
        if (os.tipo === 'Compra' && venda && !confirm(`Esta geladeira já foi vendida (Venda ${pad(venda.numero)}). Excluir mesmo assim?`)) return;
        if (!confirm(`Excluir ${os.tipo} ${pad(os.numero)}${os.cliente.nome ? ' de ' + os.cliente.nome : ''}? Isso não pode ser desfeito.`)) return;
        if (os.tipo === 'Venda' && os.compraId) { os.status = 'Cancelada'; await vincularCompra(os, null); }
        await apagarOS(os.id);
        await baixarEstoque(os, { pecas: [] }); // devolve ao estoque as peças usadas
        toast('Excluído'); pilha.pop(); render();
      }
    } catch (err) { console.error(err); toast(err.message); b.disabled = false; }
  };
}

// ---------------- Tela: mapa / GPS ----------------
async function telaMapaOS(id) {
  const os = await lerOS(id);
  if (!os) { pilha.pop(); render(); return; }
  const cfg = await lerCfg();
  topo(`Rota · ${os.tipo} ${pad(os.numero)}`, true);
  document.body.classList.add('tela-mapa');
  limparTela = telaMapa(os, {
    $view, cfg, toast, abrirUrl,
    salvar: o => gravarOS(o),
    calcular: async (o, gps) => { await calcularRotaOS(o, gps ? 'gps' : 'manter'); await gravarOS(o); },
    combustivel: km => combustivel(km, { consumoKmL: os.rota?.consumo || cfg.consumoKmL, precoCombustivel: os.rota?.preco || cfg.precoCombustivel }),
  });
  if (!os.rota && os.cliente.endereco) {
    toast('Calculando rota...');
    try { await calcularRotaOS(os); await gravarOS(os); render(); } catch (e) { toast(e.message); }
  }
}

// ---------------- Tela: estoque ----------------
const abasHtml = ativa => `<div class="abas">
  <button class="aba ${ativa === 'lista' ? 'on' : ''}" data-aba="lista">&#128203; Atendimentos</button>
  <button class="aba ${ativa === 'estoque' ? 'on' : ''}" data-aba="estoque">&#128230; Estoque</button>
  <button class="aba ${ativa === 'caixa' ? 'on' : ''}" data-aba="caixa">&#128176; Caixa</button></div>`;
// troca de aba principal (cada aba é uma tela raiz)
function irAba(nome) { pilha.length = 0; ir(nome); }

const GRUPOS_ESTOQUE = [
  { nome: 'Pronta p/ venda', rot: 'Prontas para venda', f: o => o.status === 'Pronta p/ venda' },
  { nome: 'Com defeito', rot: 'Com defeito / em reforma', f: o => ['Com defeito', 'Em reforma'].includes(o.status) },
  { nome: 'Sucata', rot: 'Sucata (só peças)', f: o => o.status === 'Sucata' },
  { nome: 'Vendida', rot: 'Vendidas', f: o => o.status === 'Vendida' },
];
let filtroEst = { sit: 'Todas', q: '', aba: 'geladeiras', qPeca: '' };
const subAbasHtml = ativa => `<div class="subabas">
  <button class="subaba ${ativa === 'geladeiras' ? 'on' : ''}" data-subaba="geladeiras">&#10052; Geladeiras</button>
  <button class="subaba ${ativa === 'pecas' ? 'on' : ''}" data-subaba="pecas">&#128297; Peças</button></div>`;

async function telaEstoque() {
  if (filtroEst.aba === 'pecas') return telaEstoquePecas();
  const cfg = await lerCfg();
  topo('Estoque de geladeiras', false, '<button class="ico" id="bCfg" aria-label="Configurações">&#9881;</button>');
  document.getElementById('bCfg').onclick = () => ir('config');
  const todas = await listarOS();
  const porId = new Map(todas.map(o => [o.id, o]));
  const compras = todas.filter(o => o.tipo === 'Compra').sort((a, b) => b.numero - a.numero);
  const vendas = todas.filter(o => o.tipo === 'Venda' && o.status !== 'Cancelada');
  const custo = new Map(compras.map(o => [o.id, custoCompra(o, cfg)]));
  const vendaDe = o => (o.vendaId ? porId.get(o.vendaId) : null);

  // ---- totais: tudo que foi gasto, inclusive sucata e o que ainda está parado ----
  const soma = (lista, f) => lista.reduce((s, o) => s + f(o), 0);
  const gastoCompra = soma(compras, o => custo.get(o.id).valor);
  const gastoPecas = soma(compras, o => custo.get(o.id).reforma);
  const gastoComb = soma(compras, o => custo.get(o.id).comb);
  const gastoTotal = gastoCompra + gastoPecas + gastoComb;
  const recuperado = soma(compras, o => custo.get(o.id).recuperado);
  const receitaVendas = soma(vendas, v => totais(v).total);
  const combVendas = soma(vendas, v => custoCombustivelOS(v, cfg).custo);
  const resultado = receitaVendas + recuperado - gastoTotal - combVendas;
  const resumoGrupo = g => {
    const l = compras.filter(g.f);
    return { n: l.length, gasto: soma(l, o => custo.get(o.id).liquido) };
  };
  const vendidas = compras.filter(o => o.status === 'Vendida');
  const lucroVendidas = soma(vendidas, o => { const v = vendaDe(o); return v ? lucroVenda(v, o, cfg).lucro : -custo.get(o.id).total; });

  $view.innerHTML = `
    ${abasHtml('estoque')}
    ${subAbasHtml('geladeiras')}
    ${avisoExemplos(compras.some(o => o.exemplo))}
    <div class="grupos">${GRUPOS_ESTOQUE.map(g => {
      const r = resumoGrupo(g), c = statusCor(g.nome);
      const extra = g.nome === 'Vendida' ? `lucro ${brl(lucroVendidas)}` : g.nome === 'Sucata' ? `prejuízo ${brl(r.gasto)}` : `gasto ${brl(r.gasto)}`;
      return `<button class="grupo ${filtroEst.sit === g.nome ? 'on' : ''}" data-sit="${g.nome}" style="border-left-color:${c.fg}">
        <b>${r.n}</b><span>${g.rot}</span><small>${extra}</small></button>`;
    }).join('')}</div>
    <section class="sec contas"><h2>Conta geral do estoque</h2>
      <div class="totais">
        <div><span>Pago nas compras (${compras.length})</span><span>${brl(gastoCompra)}</span></div>
        <div><span>Peças e gastos</span><span>${brl(gastoPecas)}</span></div>
        <div><span>Combustível (buscar)</span><span>${brl(gastoComb)}</span></div>
        <div class="tot neg"><span>Gasto total</span><span>${brl(gastoTotal)}</span></div>
        <div><span>Vendas (${vendas.length})</span><span>${brl(receitaVendas)}</span></div>
        ${combVendas ? `<div><span>Combustível (entregar)</span><span>- ${brl(combVendas)}</span></div>` : ''}
        ${recuperado ? `<div><span>Recuperado com sucata</span><span>${brl(recuperado)}</span></div>` : ''}
        <div class="tot ${resultado < 0 ? 'neg' : 'pos'}"><span>Resultado</span><span>${brl(resultado)}</span></div>
      </div>
      <p class="ajuda">Conta tudo que foi gasto: geladeiras vendidas, paradas, com defeito e sucatas. O resultado só fica positivo quando as vendas cobrem todo o gasto.</p>
    </section>
    <input class="busca" id="qEst" type="search" placeholder="Buscar nº de série, marca, modelo..." value="${esc(filtroEst.q)}">
    <div class="chips">${['Todas', ...GRUPOS_ESTOQUE.map(g => g.nome)].map(s => `<button class="chip ${filtroEst.sit === s ? 'on' : ''}" data-sit="${s}">${s}</button>`).join('')}</div>
    <div id="itensEst"></div>
    <button class="fab" id="novaCompra">+ Geladeira</button>`;

  const desenhar = () => {
    const q = filtroEst.q.trim().toLowerCase();
    const g = GRUPOS_ESTOQUE.find(x => x.nome === filtroEst.sit);
    const lst = compras.filter(o => (!g || g.f(o)) &&
      (!q || [o.aparelho.serie, o.aparelho.marca, o.aparelho.modelo, o.aparelho.tipo, pad(o.numero), o.cliente.nome].join(' ').toLowerCase().includes(q)));
    document.getElementById('itensEst').innerHTML = lst.length ? lst.map(o => {
      const c = statusCor(o.status), k = custo.get(o.id), v = vendaDe(o);
      let rodape;
      if (v) {
        const l = lucroVenda(v, o, cfg);
        rodape = `<div class="l3"><span>Vendida ${dataBR(v.dataEntrega || v.dataEntrada)} por ${brl(l.receita)}</span><span class="${l.lucro < 0 ? 'neg' : 'ok-txt'}"><b>lucro ${brl(l.lucro)}</b></span></div>`;
      } else if (o.status === 'Sucata') {
        rodape = `<div class="l3"><span>Recuperado ${brl(k.recuperado)}</span><span class="neg"><b>prejuízo ${brl(k.liquido)}</b></span></div>`;
      } else {
        rodape = `<div class="l3"><span>Parada há ${diasEntre(o.dataEntrada || hoje(), hoje())} dias</span><span></span></div>`;
      }
      return `<button class="card os-item" data-id="${o.id}">
        <div class="l1"><span class="num">${esc(descAparelho(o) || 'Geladeira')}</span><span class="badge" style="background:${c.bg};color:${c.fg}">${esc(o.status)}</span></div>
        <div class="l3"><span>Série: <b>${esc(o.aparelho.serie || '—')}</b></span><span>Nº ${pad(o.numero)}</span></div>
        <div class="l3"><span>Compra ${brl(k.valor)} + gastos ${brl(k.reforma + k.comb)}</span><span><b>${brl(k.total)}</b></span></div>
        ${rodape}
      </button>`;
    }).join('') : `<div class="vazio"><b>&#128230;</b>${compras.length ? 'Nenhuma geladeira nessa situação.' : 'Nenhuma geladeira no estoque.<br>Toque em <b style="display:inline;font-size:inherit">+ Geladeira</b> para cadastrar uma compra.'}</div>`;
  };
  desenhar();
  document.getElementById('qEst').oninput = e => { filtroEst.q = e.target.value; desenhar(); };
  $view.onclick = async e => {
    const aba = e.target.closest('[data-aba]');
    if (aba) { if (aba.dataset.aba !== 'estoque') irAba(aba.dataset.aba); return; }
    const sub = e.target.closest('[data-subaba]');
    if (sub) { filtroEst.aba = sub.dataset.subaba; render(); return; }
    const s = e.target.closest('[data-sit]');
    if (s) {
      filtroEst.sit = filtroEst.sit === s.dataset.sit && s.classList.contains('grupo') ? 'Todas' : s.dataset.sit;
      $view.querySelectorAll('[data-sit]').forEach(x => x.classList.toggle('on', x.dataset.sit === filtroEst.sit));
      desenhar();
      if (s.classList.contains('grupo')) document.getElementById('qEst').scrollIntoView({ behavior: 'smooth' });
      return;
    }
    const b = e.target.closest('.os-item'); if (b) ir('ver', b.dataset.id);
  };
  document.getElementById('novaCompra').onclick = () => ir('geladeira', null);
}

// ---------------- Estoque de peças ----------------
// cada peça: { id, nome, aplicacao, qtd, custo (unit.), precoVenda (unit.), origem, sucataId, investido, usadas, obs }
const STATUS_COMPRA_LISTA = statusDoTipo('Compra').filter(s => s !== 'Vendida');
const ORIGENS_PECA = ['Comprada', 'Tirada de sucata', 'Outra'];
async function listarPecas() { return (await lerKV('pecasEstoque')) || []; }
async function gravarPecas(l) {
  const antes = await listarPecas();
  await gravarKV('pecasEstoque', l);
  // avisa a nuvem só das peças que mudaram (ou foram apagadas)
  const mapaAntes = new Map(antes.map(p => [p.id, JSON.stringify(p)]));
  const ids = new Set(l.map(p => p.id));
  l.forEach(p => { if (!p.exemplo && mapaAntes.get(p.id) !== JSON.stringify(p)) marcarAlterado('peca', p.id); });
  antes.forEach(p => { if (!p.exemplo && !ids.has(p.id)) marcarAlterado('peca', p.id); });
}

// dá baixa (ou devolve) no estoque conforme as peças "do estoque" usadas numa OS
function usoPecas(os) {
  const m = {};
  (os?.pecas || []).forEach(p => { if (p.estoqueId) m[p.estoqueId] = (m[p.estoqueId] || 0) + (+p.qtd || 0); });
  return m;
}
async function baixarEstoque(antes, depois) {
  const a = usoPecas(antes), d = usoPecas(depois);
  const ids = new Set([...Object.keys(a), ...Object.keys(d)]);
  if (!ids.size) return;
  const lista = await listarPecas();
  let mudou = false;
  ids.forEach(id => {
    const delta = (d[id] || 0) - (a[id] || 0);
    const p = lista.find(x => x.id === id);
    if (p && delta) { p.qtd = Math.max(0, (+p.qtd || 0) - delta); p.usadas = Math.max(0, (p.usadas || 0) + delta); mudou = true; }
  });
  if (mudou) await gravarPecas(lista);
}

function escolherPecaEstoque() {
  return new Promise(async res => {
    const lista = (await listarPecas()).filter(p => +p.qtd > 0).sort((a, b) => a.nome.localeCompare(b.nome));
    const m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = `<div class="box"><h3>Peça do estoque</h3>
      <input class="busca" id="qPecaM" type="search" placeholder="Buscar peça...">
      <div class="lista-modal" id="listaM"></div>
      <button class="btn blk" data-a="cancelar">Cancelar</button></div>`;
    document.body.appendChild(m);
    const desenhar = q => {
      q = (q || '').toLowerCase();
      const l = lista.filter(p => !q || `${p.nome} ${p.aplicacao || ''}`.toLowerCase().includes(q));
      m.querySelector('#listaM').innerHTML = l.length ? l.map(p => `<button class="item-peca" data-id="${p.id}">
        <span><b>${esc(p.nome)}</b><small>${esc(p.aplicacao || '')}</small></span>
        <span class="r">${p.qtd} un.<small>${brl(p.precoVenda || p.custo)}</small></span></button>`).join('')
        : `<p class="ajuda">${lista.length ? 'Nada encontrado.' : 'Nenhuma peça com quantidade no estoque. Cadastre em Estoque → Peças.'}</p>`;
    };
    desenhar('');
    const fechar = v => { modalAberto = null; m.remove(); res(v); };
    modalAberto = () => fechar(null);
    m.querySelector('#qPecaM').oninput = e => desenhar(e.target.value);
    m.onclick = e => {
      if (e.target.dataset.a === 'cancelar' || e.target === m) { fechar(null); return; }
      const b = e.target.closest('.item-peca'); if (b) fechar(lista.find(p => p.id === b.dataset.id));
    };
  });
}

async function telaEstoquePecas() {
  topo('Estoque de peças', false, '<button class="ico" id="bCfg" aria-label="Configurações">&#9881;</button>');
  document.getElementById('bCfg').onclick = () => ir('config');
  const pecas = (await listarPecas()).sort((a, b) => a.nome.localeCompare(b.nome));
  const soma = f => pecas.reduce((s, p) => s + f(p), 0);
  const qtdTotal = soma(p => +p.qtd || 0);
  const valorCusto = soma(p => (+p.qtd || 0) * (+p.custo || 0));
  const valorVenda = soma(p => (+p.qtd || 0) * (+p.precoVenda || 0));
  const investido = soma(p => +p.investido || 0);
  $view.innerHTML = `
    ${abasHtml('estoque')}
    ${subAbasHtml('pecas')}
    ${avisoExemplos(pecas.some(p => p.exemplo))}
    <div class="grupos">
      <div class="grupo" style="border-left-color:#d3112b"><b>${pecas.length}</b><span>tipos de peça</span><small>${qtdTotal} unidades</small></div>
      <div class="grupo" style="border-left-color:#e65100"><b>${brl(valorCusto)}</b><span>parado em peças</span><small>pelo custo</small></div>
      <div class="grupo" style="border-left-color:#1b5e20"><b>${brl(valorVenda)}</b><span>se vender tudo</span><small>pelo preço de venda</small></div>
      <div class="grupo" style="border-left-color:#4e342e"><b>${brl(investido)}</b><span>já gasto em peças</span><small>compras para o estoque</small></div>
    </div>
    <input class="busca" id="qPeca" type="search" placeholder="Buscar peça ou aplicação..." value="${esc(filtroEst.qPeca)}" style="margin-top:10px">
    <div id="itensPeca"></div>
    <button class="fab" id="novaPeca">+ Peça</button>`;
  const desenhar = () => {
    const q = filtroEst.qPeca.trim().toLowerCase();
    const l = pecas.filter(p => !q || `${p.nome} ${p.aplicacao || ''} ${p.obs || ''}`.toLowerCase().includes(q));
    document.getElementById('itensPeca').innerHTML = l.length ? l.map(p => `
      <div class="card peca-card" data-id="${p.id}">
        <div class="l1"><span class="nome">${esc(p.nome)}</span><span class="badge ${+p.qtd ? '' : 'zerada'}">${+p.qtd ? p.qtd + ' un.' : 'sem estoque'}</span></div>
        ${p.aplicacao ? `<div class="l3"><span>${esc(p.aplicacao)}</span><span></span></div>` : ''}
        <div class="l3"><span>Custo ${brl(p.custo)} · venda ${brl(p.precoVenda)}</span><span>${esc(p.origem || '')}</span></div>
        <div class="l3"><span>Total parado: <b>${brl((+p.qtd || 0) * (+p.custo || 0))}</b>${p.usadas ? ` · usadas ${p.usadas}` : ''}</span>
          <span class="qtd-btns"><button data-q="-1" aria-label="Tirar uma">&minus;</button><button data-q="1" aria-label="Pôr mais uma">+</button></span></div>
      </div>`).join('')
      : `<div class="vazio"><b>&#128297;</b>${pecas.length ? 'Nenhuma peça encontrada.' : 'Nenhuma peça no estoque.<br>Toque em <b style="display:inline;font-size:inherit">+ Peça</b> para cadastrar.'}</div>`;
  };
  desenhar();
  document.getElementById('qPeca').oninput = e => { filtroEst.qPeca = e.target.value; desenhar(); };
  $view.onclick = async e => {
    const aba = e.target.closest('[data-aba]');
    if (aba) { if (aba.dataset.aba !== 'estoque') irAba(aba.dataset.aba); return; }
    const sub = e.target.closest('[data-subaba]');
    if (sub) { filtroEst.aba = sub.dataset.subaba; render(); return; }
    const card = e.target.closest('.peca-card'); if (!card) return;
    const qb = e.target.closest('[data-q]');
    if (qb) {
      const lista = await listarPecas();
      const p = lista.find(x => x.id === card.dataset.id); if (!p) return;
      const d = +qb.dataset.q;
      if (d < 0 && !(+p.qtd > 0)) return;
      p.qtd = (+p.qtd || 0) + d;
      if (d > 0 && p.origem === 'Comprada') { // comprou mais uma
        p.investido = (+p.investido || 0) + (+p.custo || 0);
        (p.entradas = p.entradas || []).push({ data: hoje(), qtd: 1, valor: +p.custo || 0 });
      }
      await gravarPecas(lista);
      const i = pecas.findIndex(x => x.id === p.id); pecas[i] = p;
      desenhar();
      return;
    }
    ir('peca', card.dataset.id);
  };
  document.getElementById('novaPeca').onclick = () => ir('peca', null);
}

// arg: id da peça, null (nova) ou { sucataId } (peça tirada de uma sucata)
async function telaPeca(arg) {
  const lista = await listarPecas();
  const existente = typeof arg === 'string' ? lista.find(p => p.id === arg) : null;
  const p = existente ? { ...existente } : {
    id: uid(), nome: '', aplicacao: '', qtd: 1, custo: 0, precoVenda: 0, origem: 'Comprada', sucataId: null, investido: 0, usadas: 0, obs: '',
    criadaEm: new Date().toISOString(),
  };
  if (arg && typeof arg === 'object' && arg.sucataId) { p.origem = 'Tirada de sucata'; p.sucataId = arg.sucataId; }
  const qtdAntes = existente ? +existente.qtd || 0 : 0;
  const sucatas = (await listarOS()).filter(o => o.tipo === 'Compra' && o.status === 'Sucata');
  topo(existente ? 'Editar peça' : 'Nova peça', true);
  const F = (label, k, o = {}) => `<label class="fld ${o.full ? 'full' : ''}"><span>${label}</span>${o.opcoes
    ? `<select data-p="${k}">${o.opcoes.map(([v, t]) => `<option value="${esc(v)}" ${String(p[k] ?? '') === String(v) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`
    : o.area ? `<textarea data-p="${k}" rows="2" placeholder="${o.ph || ''}">${esc(p[k])}</textarea>`
      : `<input data-p="${k}" ${o.money ? 'data-money' : ''} ${o.im ? `inputmode="${o.im}"` : ''} value="${esc(o.money ? fmtIn(p[k]) : p[k])}" placeholder="${o.ph || ''}">`}</label>`;
  const desenhar = () => {
    $view.innerHTML = `
      <section class="sec"><h2>Peça</h2><div class="grid">
        ${F('Nome da peça', 'nome', { full: true, ph: 'Ex.: Termostato RC 13' })}
        ${F('Serve em (marcas/modelos)', 'aplicacao', { full: true, ph: 'Ex.: Brastemp/Consul frost free' })}
        ${F('Quantidade', 'qtd', { im: 'numeric' })}
        ${F('Origem', 'origem', { opcoes: ORIGENS_PECA.map(o => [o, o]) })}
        ${F('Custo por unidade (R$)', 'custo', { money: true, im: 'decimal', ph: '0,00' })}
        ${F('Preço de venda (R$)', 'precoVenda', { money: true, im: 'decimal', ph: '0,00' })}
        ${p.origem === 'Tirada de sucata' ? F('De qual sucata', 'sucataId', { full: true, opcoes: [['', '— escolha —'], ...sucatas.map(o => [o.id, `${pad(o.numero)} · ${descAparelho(o) || 'geladeira'}${o.aparelho.serie ? ' · série ' + o.aparelho.serie : ''}`])] }) : ''}
        ${F('Observações / onde está guardada', 'obs', { full: true, area: true })}
      </div>
      <div class="totais"><div><span>Total parado nesta peça</span><span id="totPeca">${brl((+p.qtd || 0) * (+p.custo || 0))}</span></div>
      ${existente ? `<div class="sub"><span>Já gasto comprando</span><span>${brl(p.investido)}</span></div><div class="sub"><span>Usadas em atendimentos</span><span>${p.usadas || 0}</span></div>` : ''}</div>
      ${p.origem === 'Tirada de sucata' ? '<p class="ajuda">Peça de sucata não conta como gasto novo (o gasto já está na geladeira). Coloque um custo se quiser saber quanto ela vale.</p>' : ''}
      </section>
      ${existente ? '<button class="btn blk perigo" id="excluirPeca">Excluir peça</button>' : ''}
      <div class="salvar"><button class="btn" id="cancPeca">Cancelar</button><button class="btn pri" id="salvarPeca">Salvar</button></div>`;
  };
  desenhar();
  $view.oninput = e => {
    const k = e.target.dataset.p; if (!k) return;
    p[k] = e.target.hasAttribute('data-money') ? parseMoney(e.target.value) : e.target.value; sujo = true;
    const t = document.getElementById('totPeca'); if (t) t.textContent = brl((parseMoney(p.qtd) || 0) * (+p.custo || 0));
  };
  $view.onchange = e => { if (e.target.dataset.p === 'origem') desenhar(); };
  $view.onclick = async e => {
    if (e.target.id === 'cancPeca') voltar();
    if (e.target.id === 'excluirPeca') {
      if (!confirm(`Excluir a peça "${p.nome}" do estoque?`)) return;
      await gravarPecas(lista.filter(x => x.id !== p.id)); sujo = false; toast('Peça excluída'); voltar();
    }
    if (e.target.id === 'salvarPeca') {
      if (!String(p.nome).trim()) { toast('Informe o nome da peça'); return; }
      p.qtd = Math.max(0, Math.round(parseMoney(p.qtd)));
      // compra de mais unidades entra como gasto
      if (p.origem === 'Comprada' && p.qtd > qtdAntes) {
        const valor = (p.qtd - qtdAntes) * (+p.custo || 0);
        p.investido = (+p.investido || 0) + valor;
        (p.entradas = p.entradas || []).push({ data: hoje(), qtd: p.qtd - qtdAntes, valor });
      }
      const nova = lista.filter(x => x.id !== p.id); nova.push(p);
      await gravarPecas(nova); sujo = false; toast('Peça salva'); voltar();
    }
  };
}

// ---------------- Cadastro rápido de geladeira no estoque ----------------
async function telaGeladeiraRapida() {
  const g = await novaOS('Compra');
  g.local = 'Oficina';
  topo('Nova geladeira no estoque', true);
  const F = (label, path, o = {}) => {
    const v = get(g, path);
    return `<label class="fld ${o.full ? 'full' : ''}"><span>${label}</span>${o.opcoes
      ? `<select data-f="${path}">${o.opcoes.map(x => `<option ${x === v ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>`
      : o.area ? `<textarea data-f="${path}" rows="2" placeholder="${o.ph || ''}">${esc(v)}</textarea>`
        : `<input data-f="${path}" ${o.money ? 'data-money' : ''} type="${o.type || 'text'}" ${o.im ? `inputmode="${o.im}"` : ''} value="${esc(o.money ? fmtIn(v) : v)}" placeholder="${o.ph || ''}" ${o.list ? `list="${o.list}"` : ''}>`}</label>`;
  };
  const gastosHtml = () => g.pecas.map((p, i) => `<div class="gasto">
      <input data-f="pecas.${i}.desc" value="${esc(p.desc)}" placeholder="Ex.: gás, filtro, frete">
      <input data-f="pecas.${i}.valor" data-money inputmode="decimal" value="${esc(fmtIn(p.valor))}" placeholder="0,00">
      <button class="rm" data-rm="${i}" aria-label="Remover">&#10005;</button></div>`).join('') || '<p class="ajuda">Nenhum gasto ainda.</p>';
  const totalHtml = () => {
    const t = totais(g);
    return `<div><span>Valor pago</span><span>${brl(t.valor)}</span></div><div><span>Gastos</span><span>${brl(t.pecas)}</span></div>
      <div class="tot"><span>Custo da geladeira</span><span>${brl(t.valor + t.pecas)}</span></div>`;
  };
  $view.innerHTML = `
    <datalist id="dlMarcas2">${MARCAS.map(m => `<option value="${m}">`).join('')}</datalist>
    <section class="sec"><h2>Geladeira</h2><div class="grid">
      ${F('Tipo', 'aparelho.tipo', { opcoes: TIPOS_APARELHO })}
      ${F('Marca', 'aparelho.marca', { list: 'dlMarcas2' })}
      ${F('Modelo', 'aparelho.modelo')}
      ${F('Nº de série', 'aparelho.serie')}
      ${F('Voltagem', 'aparelho.voltagem', { opcoes: ['127V', '220V', 'Bivolt', ''] })}
      ${F('Cor', 'aparelho.cor')}
      ${F('Situação', 'status', { opcoes: STATUS_COMPRA_LISTA })}
      ${F('Data da compra', 'dataEntrada', { type: 'date' })}
      ${F('Valor pago (R$)', 'valorCompra', { money: true, im: 'decimal', ph: '0,00' })}
      ${F('Comprei de (opcional)', 'cliente.nome')}
      ${F('Estado / defeitos', 'defeito', { full: true, area: true, ph: 'Ex.: não gela, borracha rasgada...' })}
    </div></section>
    <section class="sec"><h2>Gastos com ela</h2>
      <div id="gastos">${gastosHtml()}</div>
      <div class="btns"><button class="btn" id="addGasto">+ Gasto</button><button class="btn" id="addGastoEst">&#128230; Peça do estoque</button></div>
      <div class="totais" id="totG">${totalHtml()}</div>
    </section>
    <section class="sec"><h2>Foto</h2>
      <div class="btns"><button class="btn" id="fotoG">&#128247; Tirar foto</button><span></span></div>
      <div class="fotos" id="fotosG"></div></section>
    <button class="btn blk" id="completa">Abrir ficha completa (endereço, rota, assinatura...)</button>
    <div class="salvar"><button class="btn" id="cancG">Cancelar</button><button class="btn pri" id="salvarG">Salvar no estoque</button></div>`;
  const atualizar = () => { document.getElementById('totG').innerHTML = totalHtml(); };
  $view.oninput = e => {
    const p = e.target.dataset.f; if (!p) return;
    set(g, p, e.target.hasAttribute('data-money') ? parseMoney(e.target.value) : e.target.value); sujo = true;
    if (e.target.hasAttribute('data-money')) atualizar();
  };
  $view.onchange = $view.oninput;
  $view.onclick = async e => {
    const id = e.target.closest('button')?.id;
    const rm = e.target.closest('[data-rm]');
    if (rm) { g.pecas.splice(+rm.dataset.rm, 1); document.getElementById('gastos').innerHTML = gastosHtml(); atualizar(); return; }
    if (id === 'addGasto') { g.pecas.push({ desc: '', qtd: 1, valor: 0 }); document.getElementById('gastos').innerHTML = gastosHtml(); }
    if (id === 'addGastoEst') {
      const p = await escolherPecaEstoque(); if (!p) return;
      g.pecas.push({ desc: p.nome, qtd: 1, valor: +p.custo || 0, estoqueId: p.id });
      document.getElementById('gastos').innerHTML = gastosHtml(); atualizar(); sujo = true;
    }
    if (id === 'fotoG') {
      const [f] = await escolherArquivo('image/*', { capture: true }); if (!f) return;
      g.fotos.push(await lerImagem(f));
      document.getElementById('fotosG').innerHTML = g.fotos.map(x => `<div class="foto"><img src="${x.src}" alt=""></div>`).join('');
    }
    if (id === 'completa') { sujo = false; ir('form', g, true); }
    if (id === 'cancG') voltar();
    if (id === 'salvarG') {
      g.pecas = g.pecas.filter(p => p.desc.trim() || p.valor);
      g.numero = await novoNumero();
      g.atualizadaEm = new Date().toISOString();
      await gravarOS(g);
      await baixarEstoque({ pecas: [] }, g);
      sujo = false; toast(`Geladeira ${pad(g.numero)} no estoque`); voltar();
    }
  };
}

// ---------------- Caixa / contabilidade ----------------
// Tudo vira "lançamento": entrada (bruto) ou gasto, com data e categoria.
// Líquido = bruto − gastos. Peças do estoque contam como gasto no dia em que foram compradas (não de novo quando usadas).
const CATEGORIAS_DESPESA = ['Ferramentas', 'Material', 'Alimentação', 'Aluguel / contas', 'Celular / internet', 'Manutenção do carro', 'Impostos / taxas', 'Outros'];
async function listarDespesas() { return (await lerKV('despesas')) || []; }
async function gravarDespesas(l) {
  const antes = await listarDespesas();
  await gravarKV('despesas', l);
  const mapaAntes = new Map(antes.map(x => [x.id, JSON.stringify(x)]));
  const ids = new Set(l.map(x => x.id));
  l.forEach(x => { if (!x.exemplo && mapaAntes.get(x.id) !== JSON.stringify(x)) marcarAlterado('despesa', x.id); });
  antes.forEach(x => { if (!x.exemplo && !ids.has(x.id)) marcarAlterado('despesa', x.id); });
}
// compras de peça para o estoque, com data (as antigas, sem data, entram no dia do cadastro da peça)
function entradasPeca(p) {
  const ents = (p.entradas || []).slice();
  const resto = (+p.investido || 0) - ents.reduce((s, e) => s + (+e.valor || 0), 0);
  if (resto > 0.004) ents.unshift({ data: String(p.criadaEm || new Date().toISOString()).slice(0, 10), valor: resto });
  return ents;
}

const CAT_ENTRADA = ['Consertos', 'Diagnósticos', 'Vendas de geladeiras', 'Sucata / peças vendidas'];
const CAT_GASTO = ['Compras de geladeiras', 'Reforma de geladeiras', 'Peças para o estoque', 'Peças avulsas (consertos)', 'Combustível', 'Outras despesas'];
const ICONE_CAT = {
  'Consertos': '🔧', 'Diagnósticos': '🔍', 'Vendas de geladeiras': '💰', 'Sucata / peças vendidas': '♻',
  'Compras de geladeiras': '📥', 'Reforma de geladeiras': '🛠', 'Peças para o estoque': '🔩', 'Peças avulsas (consertos)': '🔩',
  'Combustível': '⛽', 'Outras despesas': '🧾',
};

async function montarLancamentos(cfg, incluirEx) {
  const L = [];
  const add = (data, tipo, cat, desc, valor, extra = {}) => { if (+valor) L.push({ data, tipo, cat, desc, valor: +valor, ...extra }); };
  for (const o of await listarOS()) {
    if (o.exemplo && !incluirEx) continue;
    if (o.status === 'Cancelada') continue;
    const d = o.dataEntrega || o.dataEntrada || String(o.criadaEm || '').slice(0, 10);
    const t = totais(o);
    const nome = `${o.tipo} ${pad(o.numero)}${o.cliente?.nome ? ' · ' + o.cliente.nome : ''}`;
    const ex = { id: o.id, pago: !!o.pago };
    if (o.tipo === 'Conserto' || o.tipo === 'Garantia') {
      add(d, 'e', 'Consertos', nome, t.total, ex);
      add(d, 'g', 'Peças avulsas (consertos)', nome, o.custoPecas, { id: o.id });
    }
    if (o.tipo === 'Diagnóstico') add(d, 'e', 'Diagnósticos', nome, t.total, ex);
    if (o.tipo === 'Venda') add(d, 'e', 'Vendas de geladeiras', `${nome} · ${descAparelho(o) || 'geladeira'}`, t.total, ex);
    if (o.tipo === 'Compra') {
      const dc = o.dataEntrada || d;
      const gel = `${o.tipo} ${pad(o.numero)} · ${descAparelho(o) || 'geladeira'}${o.aparelho?.serie ? ' · série ' + o.aparelho.serie : ''}`;
      add(dc, 'g', 'Compras de geladeiras', gel, o.valorCompra, { id: o.id });
      // peças vindas do estoque já foram contadas quando foram compradas
      const reforma = o.pecas.filter(p => !p.estoqueId).reduce((s, p) => s + (+p.qtd || 0) * (+p.valor || 0), 0);
      add(dc, 'g', 'Reforma de geladeiras', gel, reforma, { id: o.id });
      if (o.status === 'Sucata') add(dc, 'e', 'Sucata / peças vendidas', gel, o.valorRecuperado, { id: o.id, pago: true });
    }
    const c = custoCombustivelOS(o, cfg);
    add(d, 'g', 'Combustível', `${nome} · ${fmtKm(c.km)}${c.real ? ' (GPS)' : ''}`, c.custo, { id: o.id });
  }
  for (const p of await listarPecas()) {
    if (p.exemplo && !incluirEx) continue;
    entradasPeca(p).forEach(e => add(e.data, 'g', 'Peças para o estoque', `${p.nome}${e.qtd ? ` (${e.qtd} un.)` : ''}`, e.valor, { peca: p.id }));
  }
  for (const x of await listarDespesas()) {
    if (x.exemplo && !incluirEx) continue;
    add(x.data, 'g', 'Outras despesas', `${x.categoria}${x.desc ? ' · ' + x.desc : ''}`, x.valor, { despesa: x.id });
  }
  return L;
}

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const DIAS_SEM = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
const isoDe = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
function periodo(per, ref) {
  const [y, m] = ref.split('-').map(Number);
  if (per === 'Dia') return { a: ref, b: ref, label: dataBR(ref) + (ref === hoje() ? ' (hoje)' : '') };
  if (per === 'Semana') {
    const dow = (new Date(ref + 'T12:00:00').getDay() + 6) % 7; // segunda = 0
    const a = somarDias(ref, -dow), b = somarDias(a, 6);
    return { a, b, label: `${dataBR(a).slice(0, 5)} a ${dataBR(b)}` };
  }
  if (per === 'Mês') return { a: isoDe(y, m, 1), b: isoDe(y, m, new Date(y, m, 0).getDate()), label: `${MESES[m - 1]} de ${y}` };
  return { a: isoDe(y, 1, 1), b: isoDe(y, 12, 31), label: String(y) };
}
function moverPeriodo(per, ref, n) {
  const [y, m] = ref.split('-').map(Number);
  if (per === 'Dia') return somarDias(ref, n);
  if (per === 'Semana') return somarDias(ref, 7 * n);
  if (per === 'Mês') { const d = new Date(y, m - 1 + n, 1); return isoDe(d.getFullYear(), d.getMonth() + 1, 1); }
  return isoDe(y + n, 1, 1);
}
// divisões do período para o gráfico
function divisoes(per, p) {
  if (per === 'Semana') return DIAS_SEM.map((nome, i) => { const d = somarDias(p.a, i); return { nome: `${nome} ${d.slice(8)}`, a: d, b: d }; });
  if (per === 'Mês') {
    const fim = +p.b.slice(8), r = [];
    for (let i = 1; i <= fim; i += 7) r.push({ nome: `Dias ${i}–${Math.min(i + 6, fim)}`, a: p.a.slice(0, 8) + String(i).padStart(2, '0'), b: p.a.slice(0, 8) + String(Math.min(i + 6, fim)).padStart(2, '0') });
    return r;
  }
  if (per === 'Ano') { const y = p.a.slice(0, 4); return MESES.map((nome, i) => ({ nome: nome.slice(0, 3), a: `${y}-${String(i + 1).padStart(2, '0')}-01`, b: `${y}-${String(i + 1).padStart(2, '0')}-31` })); }
  return [];
}

let estCaixa = { per: 'Mês', ref: null, ex: true };
async function telaCaixa() {
  const cfg = await lerCfg();
  if (!estCaixa.ref) estCaixa.ref = hoje();
  topo('Caixa', false, '<button class="ico" id="bCfg" aria-label="Configurações">&#9881;</button>');
  document.getElementById('bCfg').onclick = () => ir('config');
  const temEx = (await listarOS()).some(o => o.exemplo);
  const todos = await montarLancamentos(cfg, temEx && estCaixa.ex);
  const p = periodo(estCaixa.per, estCaixa.ref);
  const no = (l, a, b) => l.filter(x => x.data >= a && x.data <= b);
  const L = no(todos, p.a, p.b);
  const soma = (l, tipo) => l.filter(x => x.tipo === tipo).reduce((s, x) => s + x.valor, 0);
  const bruto = soma(L, 'e'), gastos = soma(L, 'g'), liquido = bruto - gastos;
  const aReceber = L.filter(x => x.tipo === 'e' && !x.pago).reduce((s, x) => s + x.valor, 0);
  const divs = divisoes(estCaixa.per, p).map(d => { const l = no(L, d.a, d.b); return { ...d, e: soma(l, 'e'), g: soma(l, 'g') }; });
  const maxDiv = Math.max(1, ...divs.map(d => Math.max(d.e, d.g)));
  const blocoCat = (cats, tipo) => cats.map(cat => {
    const itens = L.filter(x => x.tipo === tipo && x.cat === cat).sort((a, b) => b.data.localeCompare(a.data));
    if (!itens.length) return '';
    const tot = itens.reduce((s, x) => s + x.valor, 0);
    const pct = (tipo === 'e' ? bruto : gastos) ? Math.round(tot / (tipo === 'e' ? bruto : gastos) * 100) : 0;
    return `<details class="cat"><summary><span>${ICONE_CAT[cat] || ''} ${cat} <small>${itens.length} · ${pct}%</small></span><b>${brl(tot)}</b></summary>
      ${itens.map(x => `<div class="lanc" ${x.id ? `data-id="${x.id}"` : x.despesa ? `data-desp="${x.despesa}"` : x.peca ? `data-peca="${x.peca}"` : ''}>
        <span>${dataBR(x.data).slice(0, 5)} · ${esc(x.desc)}${x.tipo === 'e' && !x.pago ? ' <em class="aviso">a receber</em>' : ''}</span><span>${brl(x.valor)}</span></div>`).join('')}
    </details>`;
  }).join('') || '<p class="ajuda">Nada neste período.</p>';

  $view.innerHTML = `
    ${abasHtml('caixa')}
    <div class="chips periodos">${['Dia', 'Semana', 'Mês', 'Ano'].map(x => `<button class="chip ${estCaixa.per === x ? 'on' : ''}" data-per="${x}">${x}</button>`).join('')}</div>
    <div class="nav-per"><button class="btn" data-mov="-1" aria-label="Anterior">&#8249;</button><b>${p.label}</b><button class="btn" data-mov="1" aria-label="Próximo">&#8250;</button></div>
    ${estCaixa.ref !== hoje() ? '<button class="btn blk" data-hoje>Voltar para hoje</button>' : ''}
    <div class="caixa-res">
      <div class="r-bruto"><span>Bruto (entrou)</span><b>${brl(bruto)}</b></div>
      <div class="r-gasto"><span>Gastos</span><b>${brl(gastos)}</b></div>
      <div class="r-liq ${liquido < 0 ? 'neg' : ''}"><span>Líquido</span><b>${brl(liquido)}</b></div>
    </div>
    ${aReceber ? `<p class="ajuda" style="text-align:center">Do bruto, <b>${brl(aReceber)}</b> ainda está <b>a receber</b> (atendimentos não marcados como pagos).</p>` : ''}
    ${divs.length ? `<section class="sec"><h2>${estCaixa.per === 'Ano' ? 'Mês a mês' : estCaixa.per === 'Mês' ? 'Semana a semana' : 'Dia a dia'}</h2>
      <div class="barras">${divs.map(d => `<div class="barra-l"><span class="bn">${d.nome}</span>
        <span class="bb"><i class="be" style="width:${(d.e / maxDiv * 100).toFixed(1)}%"></i><i class="bg" style="width:${(d.g / maxDiv * 100).toFixed(1)}%"></i></span>
        <span class="bv ${d.e - d.g < 0 ? 'neg' : ''}">${d.e || d.g ? brl(d.e - d.g) : '—'}</span></div>`).join('')}</div>
      <p class="ajuda"><i class="leg be"></i> entrou &nbsp; <i class="leg bg"></i> gastou &nbsp; · valor = líquido</p></section>` : ''}
    <section class="sec"><h2>Entradas (bruto)</h2>${blocoCat(CAT_ENTRADA, 'e')}</section>
    <section class="sec"><h2>Gastos</h2>${blocoCat(CAT_GASTO, 'g')}
      <p class="ajuda">Combustível é calculado pelas rotas e km rodados de cada atendimento. Peças do estoque contam no dia da compra.
      Lance outros gastos (ferramentas, alimentação, contas...) no botão + Despesa.</p></section>
    ${temEx ? `<label class="check"><input type="checkbox" id="cxEx" ${estCaixa.ex ? 'checked' : ''}> Incluir os exemplos na conta</label>` : ''}
    <button class="fab" id="novaDesp">+ Despesa</button>`;

  $view.onclick = e => {
    const aba = e.target.closest('[data-aba]'); if (aba) { if (aba.dataset.aba !== 'caixa') irAba(aba.dataset.aba); return; }
    const per = e.target.closest('[data-per]'); if (per) { estCaixa.per = per.dataset.per; render(); return; }
    const mov = e.target.closest('[data-mov]'); if (mov) { estCaixa.ref = moverPeriodo(estCaixa.per, estCaixa.ref, +mov.dataset.mov); render(); return; }
    if (e.target.closest('[data-hoje]')) { estCaixa.ref = hoje(); render(); return; }
    const l = e.target.closest('.lanc');
    if (l?.dataset.id) ir('ver', l.dataset.id);
    else if (l?.dataset.desp) ir('despesa', l.dataset.desp);
    else if (l?.dataset.peca) ir('peca', l.dataset.peca);
  };
  $view.onchange = e => { if (e.target.id === 'cxEx') { estCaixa.ex = e.target.checked; render(true); } };
  document.getElementById('novaDesp').onclick = () => ir('despesa', null);
}

async function telaDespesa(id) {
  const lista = await listarDespesas();
  const existente = id ? lista.find(x => x.id === id) : null;
  const x = existente ? { ...existente } : { id: uid(), data: hoje(), categoria: 'Ferramentas', desc: '', valor: 0, formaPagamento: '' };
  topo(existente ? 'Editar despesa' : 'Nova despesa', true);
  $view.innerHTML = `
    <section class="sec"><h2>Despesa</h2><div class="grid">
      <label class="fld"><span>Data</span><input type="date" data-x="data" value="${esc(x.data)}"></label>
      <label class="fld"><span>Valor (R$)</span><input data-x="valor" data-money inputmode="decimal" value="${esc(fmtIn(x.valor))}" placeholder="0,00"></label>
      <label class="fld full"><span>Categoria</span><select data-x="categoria">${CATEGORIAS_DESPESA.map(c => `<option ${c === x.categoria ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
      <label class="fld full"><span>Descrição</span><input data-x="desc" value="${esc(x.desc)}" placeholder="Ex.: jogo de chaves, almoço, conta de luz"></label>
      <label class="fld full"><span>Forma de pagamento</span><select data-x="formaPagamento">${PAGTO.map(c => `<option value="${c}" ${c === x.formaPagamento ? 'selected' : ''}>${c || '—'}</option>`).join('')}</select></label>
    </div>
    <p class="ajuda">Combustível dos atendimentos e compras de peças/geladeiras já entram sozinhos no Caixa. Use aqui só para outros gastos.</p></section>
    ${existente ? '<button class="btn blk perigo" id="excDesp">Excluir despesa</button>' : ''}
    <div class="salvar"><button class="btn" id="cancDesp">Cancelar</button><button class="btn pri" id="salvarDesp">Salvar</button></div>`;
  $view.oninput = e => {
    const k = e.target.dataset.x; if (!k) return;
    x[k] = e.target.hasAttribute('data-money') ? parseMoney(e.target.value) : e.target.value; sujo = true;
  };
  $view.onchange = $view.oninput;
  $view.onclick = async e => {
    if (e.target.id === 'cancDesp') voltar();
    if (e.target.id === 'excDesp') {
      if (!confirm('Excluir esta despesa?')) return;
      await gravarDespesas(lista.filter(y => y.id !== x.id)); sujo = false; toast('Despesa excluída'); voltar();
    }
    if (e.target.id === 'salvarDesp') {
      if (!(+x.valor > 0)) { toast('Informe o valor'); return; }
      if (!x.data) x.data = hoje();
      await gravarDespesas([...lista.filter(y => y.id !== x.id), x]); sujo = false; toast('Despesa salva'); voltar();
    }
  };
}

// ---------------- PDF / WhatsApp / compartilhar ----------------
const nomeArq = os => `${os.tipo}-${pad(os.numero)}-${(os.cliente.nome || 'cliente').normalize('NFD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').slice(0, 30)}.pdf`;

async function compartilharArquivo(nome, dados, texto, utf8 = false) {
  const r = await Filesystem.writeFile({
    path: nome, data: dados, directory: Directory.Cache, ...(utf8 ? { encoding: Encoding.UTF8 } : {}),
  });
  try {
    await Share.share({ title: nome, text: texto, files: [r.uri], dialogTitle: 'Enviar para...' });
  } catch (e) {
    if (!/cancel/i.test(e.message || '')) throw e;
  }
}

async function enviarPDF(os, cfg, soAbrir, origem) {
  toast('Gerando PDF...');
  const doc = gerarPDF(os, cfg, { origem });
  const nome = nomeArq(os);
  if (!Capacitor.isNativePlatform()) { doc.save(nome); return; }
  const b64 = doc.output('datauristring').split(',')[1];
  const msg = soAbrir ? undefined : `${TIPO_INFO[os.tipo].titulo.toLowerCase().replace(/^./, s => s.toUpperCase())} nº ${pad(os.numero)}${cfg.nome ? ' - ' + cfg.nome : ''}`;
  await compartilharArquivo(nome, b64, msg);
}

function textoWhats(os, cfg, origem) {
  const t = totais(os);
  const L = [];
  L.push(`*${TIPO_INFO[os.tipo].titulo} Nº ${pad(os.numero)}*`);
  if (cfg.nome) L.push(cfg.nome + (cfg.telefone ? ` - ${cfg.telefone}` : ''));
  L.push('');
  if (os.cliente.nome) L.push(`*${TIPO_INFO[os.tipo].pessoa}:* ${os.cliente.nome}`);
  L.push(`*Aparelho:* ${descAparelho(os)}`);
  L.push(`*Status:* ${os.status}`);
  L.push(`*Data:* ${dataBR(os.dataEntrada)}${os.previsao ? `  *Previsão:* ${dataBR(os.previsao)}` : ''}`);
  if (origem) L.push(`*Garantia da:* ${origem.tipo} ${pad(origem.numero)} (${os.coberto ? 'coberto' : 'não coberto'})`);
  if (os.defeito) L.push('', `*${os.tipo === 'Compra' ? 'Estado' : 'Defeito relatado'}:* ${os.defeito}`);
  { const rc = resumoChecklist(os); if (rc.def.length) L.push(`*Com defeito:* ${rc.def.join(', ')}`); if (rc.ok.length) L.push(`*Testado OK:* ${rc.ok.join(', ')}`); }
  if (os.diagnostico) L.push(`*Diagnóstico:* ${os.diagnostico}`);
  if (os.servico) L.push(`*${os.tipo === 'Compra' ? 'Reforma' : 'Serviço executado'}:* ${os.servico}`);
  if (os.tipo !== 'Compra' && os.pecas.length) {
    L.push('', '*Peças:*');
    os.pecas.forEach(p => L.push(`- ${p.qtd}x ${p.desc}: ${brl((+p.qtd || 0) * (+p.valor || 0))}`));
  }
  L.push('');
  if (os.tipo === 'Compra') L.push(`*Valor pago: ${brl(t.valor)}*`);
  else {
    if (os.tipo === 'Venda') L.push(`Geladeira: ${brl(t.valor)}`);
    if (t.pecas) L.push(`Peças: ${brl(t.pecas)}`);
    if (t.maoDeObra) L.push(`${os.tipo === 'Diagnóstico' ? 'Taxa de diagnóstico' : 'Mão de obra'}: ${brl(t.maoDeObra)}`);
    if (t.deslocamento) L.push(`Deslocamento: ${brl(t.deslocamento)}`);
    if (t.desconto) L.push(`Desconto: - ${brl(t.desconto)}`);
    L.push(`*Total: ${brl(t.total)}*${os.pago ? ' (pago)' : ''}`);
    if (os.tipo === 'Diagnóstico' && +os.orcamento) L.push(`*Orçamento para o conserto: ${brl(os.orcamento)}*`);
    if (+os.garantiaDias) L.push(`Garantia: ${os.garantiaDias} dias`);
  }
  return L.join('\n');
}

function enviarWhats(os, cfg, origem) {
  let tel = soDigitos(os.cliente.telefone);
  if (tel.length === 10 || tel.length === 11) tel = '55' + tel;
  const txt = encodeURIComponent(textoWhats(os, cfg, origem));
  abrirUrl(tel ? `https://wa.me/${tel}?text=${txt}` : `https://wa.me/?text=${txt}`);
}

// ---------------- Tela: configurações ----------------
async function telaConfig() {
  const cfg = await lerCfg();
  const saidaOrig = cfg.saida.endereco;
  topo('Configurações', true);
  const F = (label, k, o = {}) => {
    const v = get(cfg, k);
    return `<label class="fld ${o.full ? 'full' : ''}"><span>${label}</span>${o.area
      ? `<textarea data-k="${k}" rows="${o.rows || 3}" placeholder="${o.ph || ''}">${esc(v)}</textarea>`
      : o.opcoes ? `<select data-k="${k}">${o.opcoes.map(x => `<option ${x === v ? 'selected' : ''}>${x}</option>`).join('')}</select>`
        : `<input data-k="${k}" type="${o.type || 'text'}" ${o.im ? `inputmode="${o.im}"` : ''} value="${esc(o.money ? fmtIn(v) : v)}" placeholder="${o.ph || ''}">`}</label>`;
  };
  const logoHtml = () => cfg.logo ? `<img class="logo-prev" src="${cfg.logo.src}" alt="Logo">` : '<p class="ajuda">Sem logo.</p>';
  const saidaInfo = () => cfg.saida.lat != null ? `<p class="ok-txt">Local de saída marcado (${cfg.saida.lat.toFixed(5)}, ${cfg.saida.lon.toFixed(5)}).</p>`
    : cfg.saida.endereco ? '<p class="ajuda">O local será achado no mapa no primeiro cálculo de rota.</p>' : '<p class="ajuda">Sem saída cadastrada: o app usa o GPS.</p>';
  $view.innerHTML = `
    <section class="sec"><h2>Sua empresa (sai no PDF)</h2><div class="grid">
      ${F('Nome da empresa / técnico', 'nome', { full: true })}
      ${F('Telefone / WhatsApp', 'telefone', { type: 'tel', im: 'tel' })}
      ${F('CNPJ / CPF', 'documento')}
      ${F('E-mail', 'email', { type: 'email', full: true })}
      ${F('Endereço', 'endereco', { full: true, area: true, rows: 2 })}
      ${F('Técnico padrão', 'tecnico')}
      ${F('Garantia padrão (dias)', 'garantiaDias', { im: 'numeric' })}
    </div>
    <h2 style="margin-top:16px">Logo</h2><div id="logo">${logoHtml()}</div>
    <div class="btns"><button class="btn" id="logoSel">Escolher logo</button><button class="btn perigo" id="logoRm">Remover</button></div>
    </section>
    <section class="sec"><h2>Deslocamento e combustível</h2>
      ${F('Endereço de saída (oficina / casa)', 'saida.endereco', { area: true, rows: 2, ph: 'Rua, nº, bairro, cidade - UF' })}
      <div id="saidaInfo">${saidaInfo()}</div>
      <button class="btn blk" id="saidaGps">&#128205; Usar minha posição atual como saída</button>
      <div class="grid">
        ${F('Combustível', 'combustivelTipo', { opcoes: ['Gasolina', 'Etanol', 'Diesel', 'GNV'] })}
        ${F('Preço por litro (R$)', 'precoCombustivel', { im: 'decimal', money: true })}
        ${F('Consumo do carro (km/L)', 'consumoKmL', { im: 'decimal' })}
        <label class="check"><input type="checkbox" id="idaVolta" ${cfg.idaVolta ? 'checked' : ''}> Calcular ida e volta</label>
      </div>
      <p class="ajuda">Atualize o preço quando abastecer. Média da sua cidade: pesquisa semanal da ANP (gov.br/anp → Preços).</p>
      ${F('Chave TomTom (opcional, para trânsito em tempo real)', 'tomtomKey', { ph: 'cole aqui a chave' })}
      <p class="ajuda">Sem chave, a rota usa o OpenStreetMap (grátis, sem trânsito ao vivo; o trânsito você vê ao abrir no Google Maps/Waze).
      Com uma chave grátis do site developer.tomtom.com (2.500 consultas por dia), o app mostra o atraso por trânsito e acha endereços melhor.</p>
    </section>
    <section class="sec"><h2>Aparência</h2>
      ${F('Tema', 'tema', { opcoes: ['Automático', 'Claro', 'Escuro'] })}
      <p class="ajuda">Automático segue o tema do celular. O botão &#9681; no topo da tela inicial também troca o tema.</p></section>
    <section class="sec"><h2>Termos de garantia (rodapé do PDF)</h2>${F('Texto', 'termos', { area: true, rows: 5 })}</section>
    <section class="sec"><h2>Numeração</h2>${F('Próximo número', 'proximoNumero', { im: 'numeric' })}
      <p class="ajuda">Use para continuar a numeração do seu talão de papel.</p></section>
    <section class="sec"><h2>&#9729; Nuvem (vários celulares juntos)</h2><div id="nuvemBox"></div></section>
    <section class="sec"><h2>Exemplos</h2><p class="ajuda">5 atendimentos e 2 peças de exemplo para aprender a usar o app. Não sobem para a nuvem.</p>
      <div class="btns"><button class="btn" id="exCriar">Mostrar exemplos</button><button class="btn perigo" data-acao-ex="apagar">Apagar exemplos</button></div></section>
    <section class="sec"><h2>Backup</h2>
      <p class="ajuda">Os dados ficam só neste celular. Faça backup de vez em quando e guarde o arquivo no Google Drive ou envie para você mesmo no WhatsApp. Se o app for desinstalado, os dados são apagados.</p>
      <div class="btns"><button class="btn" id="exp">Exportar backup</button><button class="btn" id="imp">Importar backup</button></div>
    </section>
    ${rodapeRobinBug()}
    <p class="ajuda" style="text-align:center">OS Geladeira v1.6.3</p>
    <div class="salvar"><button class="btn pri" id="salvarCfg">Salvar configurações</button></div>`;

  $view.oninput = e => {
    const k = e.target.dataset.k; if (!k) return;
    set(cfg, k, e.target.value); sujo = true;
    if (k === 'tema') aplicarTema(cfg.tema);
    if (k === 'saida.endereco') { cfg.saida.lat = null; cfg.saida.lon = null; document.getElementById('saidaInfo').innerHTML = saidaInfo(); }
  };
  $view.onchange = e => { if (e.target.id === 'idaVolta') { cfg.idaVolta = e.target.checked; sujo = true; } };
  document.getElementById('saidaGps').onclick = async () => {
    try {
      toast('Pegando sua posição...');
      const p = await posicaoAtual();
      cfg.saida.lat = p.lat; cfg.saida.lon = p.lon; sujo = true;
      if (!cfg.saida.endereco) {
        cfg.saida.endereco = 'Posição marcada pelo GPS';
        $view.querySelector('[data-k="saida.endereco"]').value = cfg.saida.endereco;
      }
      document.getElementById('saidaInfo').innerHTML = saidaInfo();
      toast(`Saída marcada (precisão ${Math.round(p.acc)} m)`);
    } catch (e) { toast(e.message); }
  };
  document.getElementById('logoSel').onclick = async () => {
    const [f] = await escolherArquivo('image/*'); if (!f) return;
    cfg.logo = await lerImagem(f, 600, 'image/png'); sujo = true;
    document.getElementById('logo').innerHTML = logoHtml();
  };
  document.getElementById('logoRm').onclick = () => { cfg.logo = null; sujo = true; document.getElementById('logo').innerHTML = logoHtml(); };
  document.getElementById('salvarCfg').onclick = async () => {
    cfg.garantiaDias = parseInt(cfg.garantiaDias, 10) || 0;
    cfg.proximoNumero = Math.max(1, parseInt(cfg.proximoNumero, 10) || 1);
    cfg.precoCombustivel = parseMoney(cfg.precoCombustivel);
    cfg.consumoKmL = parseMoney(cfg.consumoKmL) || 10;
    cfg.tomtomKey = String(cfg.tomtomKey || '').trim();
    if (cfg.saida.endereco !== saidaOrig && cfg.saida.lat == null && cfg.saida.endereco) {
      try { toast('Localizando endereço de saída...'); const g = await geocodificar(cfg.saida.endereco, cfg); cfg.saida.lat = g.lat; cfg.saida.lon = g.lon; } catch (e) { toast(e.message); }
    }
    await gravarCfg(cfg); sujo = false;
    // se digitou e-mail e senha da nuvem e clicou aqui em vez de "Conectar", conecta também
    const em = document.getElementById('nEmail')?.value.trim(), se = document.getElementById('nSenha')?.value;
    if (em && se) {
      const b = document.getElementById('salvarCfg'); b.disabled = true; b.textContent = 'Conectando à nuvem...';
      try {
        await conectar({ url: document.getElementById('nUrl').value, key: document.getElementById('nKey').value, email: em, senha: se });
        toast('Configurações salvas e conectado à nuvem');
      } catch (e) {
        toast('Configurações salvas, mas a nuvem não conectou: ' + e.message);
        b.disabled = false; b.textContent = 'Salvar configurações';
        return; // fica na tela para corrigir e-mail/senha
      }
    } else toast('Configurações salvas');
    voltar();
  };
  // ---- nuvem ----
  const desenharNuvem = async () => {
    const s = await lerKV('sync');
    const box = document.getElementById('nuvemBox');
    if (s?.url) {
      box.innerHTML = `<p id="nuvemEstado">${textoEstadoNuvem()}</p>
        <div class="btns"><button class="btn pri" id="nSinc">Sincronizar agora</button><button class="btn perigo" id="nSair">Desconectar</button></div>
        <button class="btn blk" id="nTeste">&#129514; Testar nuvem</button>
        <div id="nResultado"></div>
        <p class="ajuda">Tudo que for salvo aqui aparece no outro celular conectado na mesma conta, e vice-versa.
        O outro celular atualiza sozinho em alguns segundos (ou ao abrir o app).</p>`;
      document.getElementById('nSinc').onclick = async () => { toast('Sincronizando...'); await sincronizar(); toast(textoEstadoNuvem().replace(/<[^>]+>/g, ' ')); };
      document.getElementById('nTeste').onclick = async () => {
        const out = document.getElementById('nResultado');
        out.innerHTML = '<p class="ajuda">Testando...</p>';
        try {
          await sincronizar();
          const r = await testarNuvem();
          out.innerHTML = `<ul class="teste-nuvem">${r.map(x => `<li class="${x.ok ? 'ok-txt' : 'aviso'}">${x.ok ? '✓' : '✗'} ${esc(x.t)}${x.d ? `<small>${esc(x.d)}</small>` : ''}</li>`).join('')}</ul>`;
        } catch (e) { out.innerHTML = `<p class="aviso">✗ ${esc(e.message)}</p>`; }
      };
      document.getElementById('nSair').onclick = async () => {
        if (!confirm('Desconectar este celular da nuvem? Os dados continuam neste celular, mas param de sincronizar.')) return;
        await desconectar(); toast('Desconectado'); desenharNuvem();
      };
    } else {
      box.innerHTML = `<p class="ajuda">Para a equipe ver as mesmas OS, estoque e peças em mais de um celular.
        Primeiro crie seu próprio projeto no Supabase (guia em docs/NUVEM-SUPABASE.md) e cole o Project URL e a chave em Avançado. Depois digite o e-mail e a senha da conta da sua empresa e toque em Conectar, igual nos dois celulares.</p>
        <label class="fld"><span>E-mail da conta</span><input id="nEmail" type="email" inputmode="email" autocomplete="off"></label>
        <label class="fld"><span>Senha</span><input id="nSenha" type="password" autocomplete="off"></label>
        <button class="btn blk pri" id="nConectar">Conectar</button>
        <details class="avancado"><summary>Avançado (outro projeto do Supabase)</summary>
          <label class="fld"><span>Project URL</span><input id="nUrl" inputmode="url" autocomplete="off" value="${NUVEM_PADRAO.url}"></label>
          <label class="fld"><span>Chave anon / publishable</span><input id="nKey" autocomplete="off" value="${NUVEM_PADRAO.key}"></label>
        </details>
        <p class="ajuda">Ao conectar, o que já existe neste celular sobe para a nuvem e o que está na nuvem desce para cá (nada é apagado). Os exemplos não sobem.</p>`;
      document.getElementById('nConectar').onclick = async e => {
        const b = e.target; b.disabled = true; b.textContent = 'Conectando...';
        try {
          const v = id => document.getElementById(id).value;
          await conectar({ url: v('nUrl'), key: v('nKey'), email: v('nEmail'), senha: v('nSenha') });
          toast('Conectado à nuvem'); desenharNuvem();
        } catch (err) { toast(err.message); b.disabled = false; b.textContent = 'Conectar'; }
      };
    }
  };
  desenharNuvem();
  document.getElementById('exCriar').onclick = async () => { await criarExemplos(true); toast('Exemplos criados. Veja em Atendimentos e Estoque.'); };
  document.getElementById('exp').onclick = async () => {
    const dados = { app: 'os-geladeira', versao: 2, exportadoEm: new Date().toISOString(), config: await lerCfg(), os: await listarOS() };
    const json = JSON.stringify(dados);
    const nome = `backup-os-geladeira-${hoje()}.json`;
    if (!Capacitor.isNativePlatform()) {
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' })); a.download = nome; a.click(); return;
    }
    await compartilharArquivo(nome, json, 'Backup OS Geladeira', true);
  };
  document.getElementById('imp').onclick = async () => {
    const [f] = await escolherArquivo('application/json,.json,text/plain,*/*'); if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      if (d.app !== 'os-geladeira' || !Array.isArray(d.os)) throw new Error('Arquivo não é um backup do OS Geladeira');
      if (!confirm(`Importar ${d.os.length} atendimentos? Os de mesmo código serão substituídos; os demais são mantidos.`)) return;
      for (const o of d.os) await gravarOS(o);
      if (d.config && confirm('Importar também as configurações do backup?')) await gravarCfg({ ...CFG_PADRAO, ...d.config });
      const c2 = await lerCfg();
      const maior = (await listarOS()).filter(o => !o.exemplo).reduce((m, o) => Math.max(m, o.numero || 0), 0);
      if (c2.proximoNumero <= maior) { c2.proximoNumero = maior + 1; await gravarCfg(c2); }
      sujo = false;
      toast('Backup importado'); render();
    } catch (e) { toast('Erro: ' + e.message); }
  };
}

// ---------------- Exemplos prontos (para entender o app) ----------------
// numerados 9001 a 9005 para não misturar com a numeração de verdade; não sobem para a nuvem
function montarExemplos() {
  const d = n => somarDiasISO(hoje(), n);
  const base = (numero, tipo, extra) => normalizar({
    id: 'exemplo-' + numero, numero, tipo, exemplo: true, criadaEm: new Date().toISOString(), local: 'Domicílio', tecnico: 'Técnico',
    pecas: [], fotos: [], maoDeObra: 0, deslocamento: 0, desconto: 0, orcamento: 0, valorCompra: 0, valorVenda: 0, pago: false,
    garantiaDias: 90, observacoes: '', defeito: '', diagnostico: '', servico: '', previsao: '', dataEntrega: '', ...extra,
  });
  const conserto = base(9001, 'Conserto', {
    status: 'Entregue', dataEntrada: d(-40), dataEntrega: d(-38), pago: true, formaPagamento: 'Pix',
    cliente: { nome: 'EXEMPLO (fictício) - Dona Cida', telefone: '(11) 90000-0001', endereco: 'Rua de Exemplo, 120 - Centro (endereço fictício)' },
    aparelho: { tipo: 'Frost Free', marca: 'Brastemp', modelo: 'BRM44HK', serie: 'EX-BRM44-001', voltagem: '127V', cor: 'Branca' },
    defeito: 'Não gela na parte de baixo e o freezer junta gelo no fundo.',
    diagnostico: 'Sensor de degelo queimado e resistência de degelo aberta.',
    servico: 'Troca do sensor e da resistência de degelo. Teste de 2 horas: gelando normal.',
    pecas: [{ desc: 'Sensor de degelo', qtd: 1, valor: 45.9 }, { desc: 'Resistência de degelo 127V', qtd: 1, valor: 89.5 }],
    maoDeObra: 150, deslocamento: 30,
    checklist: { 'Sensor de degelo': 'def', 'Resistência de degelo': 'def', 'Compressor': 'ok', 'Gás': 'ok', 'Motoventilador': 'ok' },
    observacoes: 'Exemplo de CONSERTO: peças, mão de obra, deslocamento, garantia de 90 dias. Toque em Enviar PDF para ver a OS pronta.',
  });
  const diag = base(9002, 'Diagnóstico', {
    status: 'Aguardando aprovação', dataEntrada: d(-1),
    cliente: { nome: 'EXEMPLO (fictício) - Seu Jorge', telefone: '(11) 90000-0002', endereco: 'Av. de Exemplo, 500 (endereço fictício)' },
    aparelho: { tipo: 'Duplex', marca: 'Consul', modelo: 'CRD37', voltagem: '220V', cor: 'Branca' },
    defeito: 'Faz barulho alto e desliga sozinha.',
    diagnostico: 'Compressor com ruído e relé falhando. Precisa trocar relé e protetor térmico; compressor ainda está bom.',
    maoDeObra: 60, orcamento: 380, garantiaDias: 0,
    observacoes: 'Exemplo de DIAGNÓSTICO: cobra só a visita e passa o orçamento. Se o cliente aprovar, o botão "Cliente aprovou: abrir conserto" cria o conserto já preenchido.',
  });
  const garantia = base(9003, 'Garantia', {
    status: 'Entregue', dataEntrada: d(-5), dataEntrega: d(-5), osOrigem: conserto.id, coberto: true,
    cliente: { ...conserto.cliente }, aparelho: { ...conserto.aparelho },
    defeito: 'Voltou a juntar um pouco de gelo no fundo do freezer.',
    diagnostico: 'Dreno parcialmente entupido (não é defeito da peça trocada).',
    servico: 'Limpeza e desentupimento do dreno, sem custo.',
    observacoes: 'Exemplo de GARANTIA: ligada ao conserto 9001, mostra até quando vale e sai sem cobrança.',
  });
  const compra = base(9004, 'Compra', {
    status: 'Vendida', dataEntrada: d(-20), dataEntrega: d(-20), local: 'Oficina', garantiaDias: 0, pago: true, formaPagamento: 'Dinheiro',
    cliente: { nome: 'EXEMPLO (fictício) - Marcos', telefone: '(11) 90000-0004' },
    aparelho: { tipo: 'Frost Free', marca: 'Electrolux', modelo: 'DF42', serie: 'EX-DF42-004', voltagem: '127V', cor: 'Inox' },
    valorCompra: 250, defeito: 'Não gelava, vedação da porta rasgada.', servico: 'Carga de gás, troca do termostato e da borracha da porta.',
    pecas: [{ desc: 'Gás R134a', qtd: 1, valor: 60 }, { desc: 'Termostato', qtd: 1, valor: 35 }, { desc: 'Borracha da porta', qtd: 1, valor: 70 }],
    vendaId: 'exemplo-9005',
    checklist: { 'Gás': 'def', 'Termostato': 'def', 'Borracha do refrigerador': 'def', 'Compressor': 'ok', 'Evaporador': 'ok' },
    observacoes: 'Exemplo de COMPRA: geladeira usada que entra no estoque. Tudo que gastar nela vai em "Gastos com a geladeira".',
  });
  const venda = base(9005, 'Venda', {
    status: 'Entregue', dataEntrada: d(-3), dataEntrega: d(-2), pago: true, formaPagamento: 'Pix', compraId: compra.id,
    cliente: { nome: 'EXEMPLO (fictício) - Ana Paula', telefone: '(11) 90000-0005', endereco: 'Rua de Exemplo, 45 (endereço fictício)' },
    aparelho: { ...compra.aparelho }, valorVenda: 900, deslocamento: 40,
    observacoes: 'Exemplo de VENDA: saiu do estoque (compra 9004). O app mostra o lucro: venda − compra − gastos − combustível.',
  });
  const pecas = [
    { id: 'exemplo-peca-1', exemplo: true, nome: 'EXEMPLO (fictício) - Termostato RC 13', aplicacao: 'Brastemp / Consul frost free', qtd: 3, custo: 35, precoVenda: 80, origem: 'Comprada', investido: 140, usadas: 1, obs: 'Exemplo de peça comprada para o estoque.' },
    { id: 'exemplo-peca-2', exemplo: true, nome: 'EXEMPLO (fictício) - Motor do ventilador', aplicacao: 'Electrolux DF/DFN', qtd: 1, custo: 0, precoVenda: 90, origem: 'Tirada de sucata', investido: 0, usadas: 0, obs: 'Exemplo de peça tirada de sucata.' },
  ];
  const despesas = [{ id: 'exemplo-desp-1', exemplo: true, data: d(-10), categoria: 'Ferramentas', desc: 'EXEMPLO (fictício) - jogo de chaves', valor: 120, formaPagamento: 'Pix' }];
  return { os: [conserto, diag, garantia, compra, venda], pecas, despesas };
}
function somarDiasISO(iso, n) { const x = new Date(iso + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); }
async function criarExemplos(forcar = false) {
  const ver = await lerKV('exemplosCriados');
  if (!forcar && ver === 3) return;
  if (!forcar && ver && !(await listarOS()).some(o => o.exemplo)) { await gravarKV('exemplosCriados', 3); return; } // a pessoa apagou: não recria
  const ex = montarExemplos();
  for (const o of ex.os) await gravarOSLocal(o);
  const lista = (await listarPecas()).filter(p => !p.exemplo);
  await gravarKV('pecasEstoque', [...lista, ...ex.pecas]);
  await gravarKV('despesas', [...(await listarDespesas()).filter(x => !x.exemplo), ...ex.despesas]);
  await gravarKV('exemplosCriados', 3);
}
async function apagarExemplos() {
  for (const o of await listarOS()) if (o.exemplo) await apagarOSLocal(o.id);
  await gravarKV('pecasEstoque', (await listarPecas()).filter(p => !p.exemplo));
  await gravarKV('despesas', (await listarDespesas()).filter(x => !x.exemplo));
}
const avisoExemplos = tem => tem ? `<div class="aviso-ex">&#128161; Os itens marcados <b>EXEMPLO</b> mostram como o app funciona. Abra cada um para ver.
  <button class="btn" data-acao-ex="apagar">Apagar exemplos</button></div>` : '';
document.addEventListener('click', async e => {
  if (!e.target.closest('[data-acao-ex="apagar"]')) return;
  if (!confirm('Apagar os 5 atendimentos e as peças de EXEMPLO? Seus dados de verdade não são mexidos.')) return;
  await apagarExemplos(); toast('Exemplos apagados'); render();
});

// ---------------- Nuvem: ligação com o app ----------------
// Versão pública genérica: nenhum projeto de nuvem vem embutido.
// Quem quiser sincronizar cria o próprio projeto no Supabase (docs/NUVEM-SUPABASE.md)
// e cola o Project URL e a chave anon/publishable em Configurações -> Nuvem -> Avançado.
const NUVEM_PADRAO = {
  url: '',
  key: '',
};
iniciarSync({
  lerKV, gravarKV,
  async lerLocal(tipo, id) {
    if (tipo === 'os') { const o = await tx('os', 'readonly', s => s.get(id)); return o && !o.exemplo ? o : null; }
    if (tipo === 'config') return (await lerKV('config')) || null;
    if (tipo === 'peca') return (await listarPecas()).find(p => p.id === id && !p.exemplo) || null;
    if (tipo === 'despesa') return (await listarDespesas()).find(x => x.id === id && !x.exemplo) || null;
    return null;
  },
  async gravarLocal(tipo, id, d) {
    if (tipo === 'os') return gravarOSLocal(d);
    if (tipo === 'config') return gravarKV('config', d);
    if (tipo === 'peca') { const l = (await listarPecas()).filter(p => p.id !== id); l.push(d); return gravarKV('pecasEstoque', l); }
    if (tipo === 'despesa') { const l = (await listarDespesas()).filter(x => x.id !== id); l.push(d); return gravarKV('despesas', l); }
  },
  async aplicarRemoto(tipo, id, d) {
    const atual = await this.lerLocal(tipo, id);
    if (atual && JSON.stringify(atual) === JSON.stringify(d)) return false;
    await this.gravarLocal(tipo, id, d);
    if (tipo === 'config') aplicarTema((await lerCfg()).tema);
    return true;
  },
  async apagarLocal(tipo, id) {
    if (tipo === 'os') { const o = await tx('os', 'readonly', s => s.get(id)); if (!o) return false; await apagarOSLocal(id); return true; }
    if (tipo === 'peca') { const l = await listarPecas(); if (!l.some(p => p.id === id)) return false; await gravarKV('pecasEstoque', l.filter(p => p.id !== id)); return true; }
    if (tipo === 'despesa') { const l = await listarDespesas(); if (!l.some(x => x.id === id)) return false; await gravarKV('despesas', l.filter(x => x.id !== id)); return true; }
    return false;
  },
  async listarLocais() {
    const r = (await listarOS()).filter(o => !o.exemplo).map(o => ({ tipo: 'os', id: o.id }));
    if (await lerKV('config')) r.push({ tipo: 'config', id: 'config' });
    (await listarPecas()).filter(p => !p.exemplo).forEach(p => r.push({ tipo: 'peca', id: p.id }));
    (await listarDespesas()).filter(x => !x.exemplo).forEach(x => r.push({ tipo: 'despesa', id: x.id }));
    return r;
  },
  aoMudar(n) {
    // atualiza a tela se a pessoa não estiver no meio de uma edição
    const tela = pilha[pilha.length - 1]?.tela;
    if (['lista', 'estoque', 'ver', 'caixa'].includes(tela) && !modalAberto && !sujo) render(true);
    toast(`${n} atualização${n > 1 ? 'ões' : ''} do outro celular`);
  },
});
aoMudarEstado(e => {
  pintarNuvem(e);
  const el = document.getElementById('nuvemEstado'); if (el) el.innerHTML = textoEstadoNuvem(e);
});
function textoEstadoNuvem(e = estadoSync()) {
  if (e.status === 'desligado') return 'Desligada: os dados ficam só neste celular.';
  const ult = e.ultima ? new Date(e.ultima).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '—';
  const st = { ok: '<span class="ok-txt">Em dia</span>', sincronizando: 'Sincronizando...', erro: `<span class="aviso">${esc(e.msg)}</span>` }[e.status] || e.status;
  return `${st}<br>Conta: ${esc(e.email || '')} · última conferida ${ult}${e.pendentes ? ` · ${e.pendentes} para enviar` : ''}`;
}
window.addEventListener('online', () => agendar(500));
if (Capacitor.isNativePlatform()) App.addListener('resume', () => agendar(300));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') agendar(300); });

// ---------------- Início ----------------
(async () => {
  try { await navigator.storage?.persist?.(); } catch { /* ignora */ }
  aplicarTema((await lerCfg()).tema);
  await criarExemplos();
  ir('lista');
  retomar();
})();

// Robin Bug — Canais (obrigatório em todo app do Robin Bug)
function rodapeRobinBug() {
  const U = 'eusourobinbug';
  const MAIN = [['YouTube', 'YT', '#ff0033', 'https://www.youtube.com/@' + U], ['Instagram', 'IG', '#d62976', 'https://www.instagram.com/' + U], ['TikTok', 'TT', '#111111', 'https://www.tiktok.com/@' + U], ['Facebook', 'FB', '#1877f2', 'https://www.facebook.com/profile.php?id=61597163637330'], ['Kwai', 'KW', '#ff7a00', 'https://www.kwai.com/@' + U], ['X', 'X', '#000000', 'https://x.com/' + U]];
  const FORUM = [['Reddit', 'RD', '#ff4500', 'https://www.reddit.com/user/' + U], ['GitHub', 'GH', '#24292f', 'https://github.com/' + U], ['TabNews', 'TN', '#0e7a4a', 'https://www.tabnews.com.br/' + U]];
  const soc = l => l.map(([n, a, c, u]) => `<a class="rb-soc" href="${u}" target="_blank" rel="noopener" aria-label="${n} @${U}"><i style="background:${c}">${a}</i><span>${n}</span></a>`).join('');
  return `<footer class="rb-brand">
    <div class="rb-banner"><img src="robin-bug.webp" alt="Robin Bug, personagem de capuz com rosto de LED sorrindo, segurando uma lupa diante do computador" loading="lazy">
      <div class="cap"><b>Robin <em>Bug</em> — @eusourobinbug! 🎭🏹</b><span>Criado por Robin Bug</span></div></div>
    <div class="rb-label">Redes</div><div class="rb-socials">${soc(MAIN)}</div>
    <div class="rb-label">Fóruns e comunidades</div><div class="rb-socials">${soc(FORUM)}</div>
    <p class="rb-sig">OS Geladeira · por Robin Bug — @eusourobinbug</p>
  </footer>`;
}
