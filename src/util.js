// Diagnóstico rápido: peças da geladeira por sistema (toque = defeito, 2 toques = testado OK)
export const CHECKLIST = [
  { grupo: 'Refrigeração', icone: '❄', itens: ['Compressor', 'Gás', 'Filtro secador', 'Capilar', 'Evaporador', 'Condensador', 'Válvula de serviço'] },
  { grupo: 'Degelo', icone: '💧', itens: ['Resistência de degelo', 'Sensor de degelo', 'Fusível térmico', 'Bimetálico', 'Calha / dreno'] },
  { grupo: 'Elétrica', icone: '⚡', itens: ['Placa principal', 'Placa do display', 'Termostato', 'Sensor de temperatura', 'Relé / protetor', 'Cabo de força', 'Chicote'] },
  { grupo: 'Ventilação', icone: '🌀', itens: ['Motoventilador', 'Hélice', 'Damper'] },
  { grupo: 'Portas', icone: '🚪', itens: ['Borracha do freezer', 'Borracha do refrigerador', 'Dobradiças', 'Puxadores', 'Interruptor da porta'] },
  { grupo: 'Interno', icone: '💡', itens: ['Lâmpada / LED', 'Soquete', 'Prateleiras', 'Gavetas', 'Prateleiras da porta', 'Bandeja coletora', 'Pés niveladores'] },
];
// resumo de uma OS: { def: [...], ok: [...] } na ordem do checklist
export function resumoChecklist(os) {
  const c = os?.checklist || {};
  const def = [], ok = [];
  CHECKLIST.forEach(g => g.itens.forEach(i => { if (c[i] === 'def') def.push(i); else if (c[i] === 'ok') ok.push(i); }));
  return { def, ok };
}

// Tipos de atendimento
export const TIPOS_OS = ['Conserto', 'Diagnóstico', 'Garantia', 'Compra', 'Venda'];
export const TIPO_INFO = {
  'Conserto': { titulo: 'ORDEM DE SERVIÇO', pessoa: 'Cliente', icone: '🔧', desc: 'Conserto de geladeira do cliente' },
  'Diagnóstico': { titulo: 'DIAGNÓSTICO TÉCNICO', pessoa: 'Cliente', icone: '🔍', desc: 'Visita rápida para avaliar e passar orçamento' },
  'Garantia': { titulo: 'ATENDIMENTO EM GARANTIA', pessoa: 'Cliente', icone: '🛡', desc: 'Retorno de conserto ou venda sua na garantia' },
  'Compra': { titulo: 'RECIBO DE COMPRA', pessoa: 'Vendedor', icone: '📥', desc: 'Você compra uma geladeira usada (vai para o estoque)' },
  'Venda': { titulo: 'RECIBO DE VENDA', pessoa: 'Comprador', icone: '💰', desc: 'Você vende uma geladeira do estoque' },
};
export const tipoDe = os => (TIPO_INFO[os?.tipo] ? os.tipo : 'Conserto');

export const STATUS = ['Aberta', 'Em diagnóstico', 'Aguardando aprovação', 'Aguardando peça', 'Em conserto', 'Pronta', 'Entregue', 'Cancelada'];
// situação da geladeira no estoque
export const STATUS_COMPRA = ['Com defeito', 'Em reforma', 'Pronta p/ venda', 'Vendida', 'Sucata'];
const STATUS_COMPRA_ANTIGO = { 'Comprada': 'Com defeito', 'À venda': 'Pronta p/ venda', 'Descartada': 'Sucata' };
export const migrarStatusCompra = s => STATUS_COMPRA_ANTIGO[s] || s;
export const STATUS_VENDA = ['Reservada', 'Entregue', 'Cancelada'];
export const statusDoTipo = t => (t === 'Compra' ? STATUS_COMPRA : t === 'Venda' ? STATUS_VENDA : STATUS);
export const FINALIZADOS = ['Entregue', 'Cancelada', 'Vendida', 'Sucata'];

const CORES = {
  'Aberta': ['#e3f2fd', '#0d47a1'],
  'Em diagnóstico': ['#ede7f6', '#4527a0'],
  'Aguardando aprovação': ['#fff3e0', '#e65100'],
  'Aguardando peça': ['#fff8e1', '#8d6e00'],
  'Em conserto': ['#e0f7fa', '#006064'],
  'Pronta': ['#e8f5e9', '#1b5e20'],
  'Entregue': ['#eceff1', '#37474f'],
  'Cancelada': ['#ffebee', '#b71c1c'],
  'Com defeito': ['#fff3e0', '#e65100'],
  'Em reforma': ['#e0f7fa', '#006064'],
  'Pronta p/ venda': ['#e8f5e9', '#1b5e20'],
  'Vendida': ['#eceff1', '#37474f'],
  'Sucata': ['#efebe9', '#4e342e'],
  'Reservada': ['#fff3e0', '#e65100'],
};
export const statusCor = s => { const c = CORES[s] || CORES['Aberta']; return { bg: c[0], fg: c[1] }; };

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtBRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const brl = n => fmtBRL.format(+n || 0).replace(/ /g, ' ');
export const dataBR = d => { if (!d) return ''; const [a, m, dd] = String(d).slice(0, 10).split('-'); return dd ? `${dd}/${m}/${a}` : d; };
const isoLocal = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const hoje = () => isoLocal(new Date());
export const somarDias = (iso, dias) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + (+dias || 0)); return isoLocal(d); };
export const diasEntre = (a, b) => Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 864e5);
export const pad = n => String(n ?? '').padStart(4, '0');
export const soDigitos = s => String(s ?? '').replace(/\D/g, '');

// "1.234,56" -> 1234.56 ; "12.5" -> 12.5 ; "" -> 0
export function parseMoney(s) {
  s = String(s ?? '').trim().replace(/[^\d,.-]/g, '');
  if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = parseFloat(s);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}
export const fmtIn = n => (n === '' || n == null || +n === 0) ? '' : String(n).replace('.', ',');

// Valores da OS conforme o tipo.
// Conserto/Garantia: peças + mão de obra + deslocamento - desconto
// Diagnóstico: taxa (mão de obra) + deslocamento - desconto (orçamento fica à parte)
// Compra: total = valor pago ao vendedor; peças = gasto com reforma (custo seu, não sai no recibo)
// Venda: valor da geladeira + frete/deslocamento - desconto
export function totais(os) {
  const tipo = tipoDe(os);
  const pecas = (os.pecas || []).reduce((s, p) => s + (+p.qtd || 0) * (+p.valor || 0), 0);
  const maoDeObra = +os.maoDeObra || 0, deslocamento = +os.deslocamento || 0, desconto = +os.desconto || 0;
  if (tipo === 'Compra') {
    const valor = +os.valorCompra || 0;
    return { pecas, maoDeObra: 0, deslocamento: 0, desconto: 0, valor, total: valor };
  }
  if (tipo === 'Venda') {
    const valor = +os.valorVenda || 0;
    return { pecas: 0, maoDeObra: 0, deslocamento, desconto, valor, total: Math.max(0, valor + deslocamento - desconto) };
  }
  if (tipo === 'Diagnóstico') {
    return { pecas: 0, maoDeObra, deslocamento, desconto, valor: 0, total: Math.max(0, maoDeObra + deslocamento - desconto) };
  }
  if (tipo === 'Garantia' && os.coberto !== false) {
    // coberto pela garantia: o cliente não paga; peças e mão de obra ficam só como registro do seu custo
    return { pecas, maoDeObra, deslocamento: 0, desconto: 0, valor: 0, total: 0, coberto: true };
  }
  return { pecas, maoDeObra, deslocamento, desconto, valor: 0, total: Math.max(0, pecas + maoDeObra + deslocamento - desconto) };
}
export const descAparelho = os => {
  const a = os.aparelho || {};
  const base = [a.marca, a.modelo].filter(Boolean).join(' ');
  return [base, a.tipo].filter(Boolean).join(' - ');
};
// data até quando vale a garantia de uma OS (conserto ou venda)
export function validadeGarantia(os) {
  const base = os?.dataEntrega || os?.dataEntrada;
  if (!base || !(+os.garantiaDias > 0)) return null;
  return somarDias(base, os.garantiaDias);
}
