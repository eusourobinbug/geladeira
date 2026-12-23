// Sincronização entre celulares pelo Supabase (nuvem grátis).
// Cada registro (OS, configuração, peça do estoque) vira uma linha na tabela "registros".
// Fotos, assinaturas e logo vão para o Storage (pasta "fotos"); na tabela fica só o caminho.
// Funciona sem internet: o que mudou fica na fila e sobe quando a internet voltar.
import { createClient } from '@supabase/supabase-js';

let ctx = null; // funções do app: lerLocal, gravarLocal, apagarLocal, aplicarRemoto, listarLocais, lerKV, gravarKV, aoMudar
let sb = null, usuario = null, canal = null;
let tAgenda = null, rodando = false, deNovo = false, intervalo = null;
const estado = { status: 'desligado', msg: '', ultima: null, pendentes: 0, email: '' };
const ouvintes = [];

export function iniciarSync(c) { ctx = c; }
export const estadoSync = () => ({ ...estado });
export const syncLigado = () => !!(sb && usuario);
export function aoMudarEstado(f) { ouvintes.push(f); }
function setEstado(p) { Object.assign(estado, p); ouvintes.forEach(f => { try { f(estadoSync()); } catch { /* ignora */ } }); }

const chave = (tipo, id) => `${tipo}|${id}`;
const opcoesCliente = { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'os-geladeira-auth' } };

function traduzir(m = '') {
  if (/Invalid login credentials/i.test(m)) return 'E-mail ou senha errados.';
  if (/Email not confirmed/i.test(m)) return 'E-mail não confirmado. No Supabase, crie o usuário marcando "Auto Confirm User".';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Sem internet ou endereço do projeto errado.';
  if (/Invalid API key|No API key/i.test(m)) return 'Chave (anon key) errada.';
  if (/JWT expired|refresh token/i.test(m)) return 'Sessão expirou. Entre de novo em Configurações → Nuvem.';
  return m;
}

async function pendentes() { return (await ctx.lerKV('syncPendente')) || {}; }
async function setPendentes(p) { await ctx.gravarKV('syncPendente', p); setEstado({ pendentes: Object.keys(p).length }); }

// chamado pelo app sempre que algo é salvo/apagado neste celular
export async function marcarAlterado(tipo, id) {
  const s = await ctx.lerKV('sync');
  if (!s?.url) return; // nuvem não configurada
  const p = await pendentes();
  p[chave(tipo, id)] = Date.now();
  await setPendentes(p);
  agendar(1500);
}

export async function conectar({ url, key, email, senha }) {
  url = String(url || '').trim().replace(/\/+$/, '');
  key = String(key || '').trim();
  email = String(email || '').trim();
  if (!/^https:\/\/[^ ]+$/.test(url)) throw new Error('Endereço do projeto (Project URL) inválido. Ex.: https://abcd.supabase.co');
  if (!key) throw new Error('Cole a chave (anon key ou publishable key)');
  if (!email || !senha) throw new Error('Preencha e-mail e senha');
  const cli = createClient(url, key, opcoesCliente);
  const { data, error } = await cli.auth.signInWithPassword({ email, password: senha });
  if (error) throw new Error(traduzir(error.message));
  const t = await cli.from('registros').select('id', { head: true, count: 'exact' }).limit(1);
  if (t.error) {
    const semTabela = /does not exist|schema cache|PGRST205|42P01/i.test(`${t.error.message} ${t.error.code}`);
    throw new Error(semTabela ? 'A tabela não existe. Rode o arquivo setup.sql no SQL Editor do Supabase.' : traduzir(t.error.message));
  }
  await ctx.gravarKV('sync', { url, key, email, cursor: null });
  sb = cli; usuario = data.user;
  setEstado({ email });
  // primeira vez neste celular: manda tudo o que já existe aqui (sem apagar o que está na nuvem).
  // Configurações: se a nuvem já tem (nome da empresa, logo...), este aparelho recebe as de lá em vez de mandar as dele.
  const { data: cfgNuvem } = await cli.from('registros').select('id').eq('tipo', 'config').eq('apagado', false).limit(1);
  const nuvemTemConfig = !!cfgNuvem?.length;
  const p = await pendentes();
  for (const { tipo, id } of await ctx.listarLocais()) {
    if (tipo === 'config' && nuvemTemConfig) continue;
    p[chave(tipo, id)] = Date.now();
  }
  await setPendentes(p);
  ligarTempoReal();
  await sincronizar();
}

// ao abrir o app: volta a conectar com a sessão salva
export async function retomar() {
  const s = await ctx.lerKV('sync');
  if (!s?.url) { setEstado({ status: 'desligado' }); return; }
  setEstado({ email: s.email, pendentes: Object.keys(await pendentes()).length });
  try {
    const cli = createClient(s.url, s.key, opcoesCliente);
    const { data } = await cli.auth.getSession();
    if (!data.session) { setEstado({ status: 'erro', msg: 'Sessão expirou. Entre de novo em Configurações → Nuvem.' }); return; }
    sb = cli; usuario = data.session.user;
    ligarTempoReal();
    await sincronizar();
  } catch (e) { setEstado({ status: 'erro', msg: traduzir(e.message) }); }
}

export async function desconectar() {
  try { if (canal) sb.removeChannel(canal); } catch { /* ignora */ }
  try { await sb?.auth.signOut(); } catch { /* ignora */ }
  clearInterval(intervalo); clearTimeout(tAgenda);
  sb = null; usuario = null; canal = null;
  await ctx.gravarKV('sync', null);
  await ctx.gravarKV('syncPendente', {});
  setEstado({ status: 'desligado', msg: '', pendentes: 0, email: '', ultima: null });
}

function ligarTempoReal() {
  try { if (canal) sb.removeChannel(canal); } catch { /* ignora */ }
  canal = sb.channel('registros-' + usuario.id)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'registros', filter: `conta=eq.${usuario.id}` }, () => agendar(700))
    .subscribe();
  clearInterval(intervalo);
  intervalo = setInterval(() => agendar(0), 60000); // garante uma conferida por minuto
}

export function agendar(ms = 0) {
  if (!sb) return;
  clearTimeout(tAgenda);
  tAgenda = setTimeout(sincronizar, ms);
}

export async function sincronizar() {
  if (!sb) return;
  if (rodando) { deNovo = true; return; }
  rodando = true;
  setEstado({ status: 'sincronizando' });
  try {
    if (navigator.onLine === false) throw new Error('Sem internet. As mudanças sobem quando a internet voltar.');
    await enviar();
    const mudou = await receber();
    setEstado({ status: 'ok', msg: '', ultima: new Date().toISOString() });
    if (mudou) ctx.aoMudar(mudou);
  } catch (e) {
    setEstado({ status: 'erro', msg: traduzir(e.message || String(e)) });
  } finally {
    rodando = false;
    if (deNovo) { deNovo = false; agendar(500); }
  }
}

// diagnóstico passo a passo para descobrir por que não sincroniza
export async function testarNuvem() {
  const r = [];
  const ok = (t, d = '') => r.push({ ok: true, t, d });
  const falha = (t, d = '') => r.push({ ok: false, t, d });
  const s = await ctx.lerKV('sync');
  if (!s?.url) { falha('Este celular não está conectado', 'Configurações → Nuvem → e-mail, senha e Conectar'); return r; }
  ok('Configurado', s.url.replace('https://', ''));
  if (navigator.onLine === false) { falha('Sem internet'); return r; }
  ok('Internet');
  if (!sb) { falha('Não conectado agora', estado.msg || 'toque em Desconectar e conecte de novo'); return r; }
  const { data: u, error: eu } = await sb.auth.getUser();
  if (eu || !u?.user) { falha('Login', traduzir(eu?.message || 'sessão inválida') + ' — desconecte e conecte de novo'); return r; }
  ok('Login', u.user.email);
  const { data: linhas, error: el } = await sb.from('registros').select('tipo,apagado');
  if (el) { falha('Tabela na nuvem', traduzir(el.message) + (/permission|42501/i.test(el.message + el.code) ? ' — rode o setup.sql de novo' : '')); return r; }
  const conta = {};
  linhas.filter(x => !x.apagado).forEach(x => { conta[x.tipo] = (conta[x.tipo] || 0) + 1; });
  ok('Na nuvem', `${conta.os || 0} atendimentos · ${conta.peca || 0} peças · ${conta.despesa || 0} despesas${conta.config ? ' · configurações' : ''}`);
  const teste = { conta: u.user.id, tipo: 'teste', id: 'teste', dados: { em: new Date().toISOString() }, apagado: true };
  const { error: eg } = await sb.from('registros').upsert(teste, { onConflict: 'conta,tipo,id' });
  if (eg) falha('Gravar na nuvem', traduzir(eg.message)); else ok('Gravar na nuvem');
  const pend = Object.keys(await pendentes()).length;
  if (pend) falha('Esperando para enviar', `${pend} item(ns)${estado.msg ? ' — ' + estado.msg : ''}`); else ok('Nada pendente para enviar');
  if (estado.status === 'erro') falha('Último erro', estado.msg);
  r.push({ ok: true, t: 'Última conferida', d: estado.ultima ? new Date(estado.ultima).toLocaleString('pt-BR') : 'nunca' });
  return r;
}

// número de OS sem repetir entre os celulares (contador na nuvem)
export async function numeroNaNuvem(minimo) {
  if (!sb || navigator.onLine === false) return minimo;
  try {
    const { data, error } = await sb.rpc('proximo_numero', { minimo });
    if (error || !Number.isFinite(+data)) return minimo;
    return Math.max(+data, minimo);
  } catch { return minimo; }
}

// ---------- imagens ----------
function imagens(tipo, d) {
  if (!d) return [];
  if (tipo === 'os') return [...(d.fotos || []), d.assinatura].filter(Boolean);
  if (tipo === 'config') return [d.logo].filter(Boolean);
  return [];
}
function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36) + s.length.toString(36);
}
const blobParaDataURL = b => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => rej(fr.error); fr.readAsDataURL(b); });

async function prepararEnvio(tipo, id, local) {
  const d = structuredClone(local);
  const locs = imagens(tipo, local), envs = imagens(tipo, d);
  let gravarCaminhos = false;
  for (let i = 0; i < envs.length; i++) {
    const img = envs[i];
    if (!img.src || !String(img.src).startsWith('data:')) { delete img.src; continue; }
    if (!img.path) {
      const ext = img.src.startsWith('data:image/png') ? 'png' : 'jpg';
      const path = `${usuario.id}/${tipo}-${String(id).replace(/[^\w-]/g, '')}/${hash(img.src)}.${ext}`;
      const blob = await (await fetch(img.src)).blob();
      const { error } = await sb.storage.from('fotos').upload(path, blob, { upsert: true, contentType: blob.type });
      if (error) throw new Error('Erro ao enviar foto: ' + error.message);
      img.path = path; locs[i].path = path; gravarCaminhos = true;
    }
    delete img.src;
  }
  if (gravarCaminhos) await ctx.gravarLocal(tipo, id, local); // guarda o caminho para não reenviar
  if (tipo === 'config') delete d.tema; // tema é de cada celular
  return d;
}

async function completarRecebido(tipo, d, local) {
  const locs = imagens(tipo, local);
  for (const img of imagens(tipo, d)) {
    if (img.src || !img.path) continue;
    const igual = locs.find(x => x.path === img.path && x.src);
    if (igual) { img.src = igual.src; continue; }
    const { data, error } = await sb.storage.from('fotos').download(img.path);
    if (error) { console.warn('foto não baixou', img.path, error.message); continue; }
    img.src = await blobParaDataURL(data);
  }
  if (tipo === 'config' && local) d.tema = local.tema;
  return d;
}

// ---------- envio e recebimento ----------
async function enviar() {
  const p = await pendentes();
  for (const k of Object.keys(p)) {
    const i = k.indexOf('|');
    const tipo = k.slice(0, i), id = k.slice(i + 1);
    const local = await ctx.lerLocal(tipo, id);
    const linha = local == null
      ? { conta: usuario.id, tipo, id, dados: null, apagado: true }
      : { conta: usuario.id, tipo, id, dados: await prepararEnvio(tipo, id, local), apagado: false };
    const { error } = await sb.from('registros').upsert(linha, { onConflict: 'conta,tipo,id' });
    if (error) throw new Error(traduzir(error.message));
    const p2 = await pendentes();
    if (p2[k] === p[k]) { delete p2[k]; await setPendentes(p2); } // se mudou de novo no meio, fica para a próxima
  }
}

async function receber() {
  const s = await ctx.lerKV('sync');
  let cursor = s?.cursor || null;
  const pend = await pendentes();
  let mudou = 0, primeira = true;
  for (;;) {
    let q = sb.from('registros').select('tipo,id,dados,apagado,atualizado_em').order('atualizado_em', { ascending: true }).limit(200);
    if (cursor) {
      // na primeira página volta 1 minuto para não perder nada gravado ao mesmo tempo (reaplicar é inofensivo)
      const desde = primeira ? new Date(new Date(cursor).getTime() - 60000).toISOString() : cursor;
      q = q.gt('atualizado_em', desde);
    }
    primeira = false;
    const { data, error } = await q;
    if (error) throw new Error(traduzir(error.message));
    for (const r of data) {
      if (!pend[chave(r.tipo, r.id)]) {
        if (r.apagado) { if (await ctx.apagarLocal(r.tipo, r.id)) mudou++; }
        else {
          const local = await ctx.lerLocal(r.tipo, r.id);
          const d = await completarRecebido(r.tipo, r.dados, local);
          if (await ctx.aplicarRemoto(r.tipo, r.id, d)) mudou++;
        }
      }
      if (!cursor || r.atualizado_em > cursor) cursor = r.atualizado_em;
    }
    await ctx.gravarKV('sync', { ...(await ctx.lerKV('sync')), cursor });
    if (data.length < 200) break;
  }
  return mudou;
}
