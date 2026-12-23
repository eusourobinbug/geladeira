import { jsPDF } from 'jspdf';
import { brl, dataBR, pad, totais, TIPO_INFO, tipoDe, validadeGarantia, resumoChecklist } from './util.js';

const AZUL = [11, 92, 171];
const CINZA = [95, 107, 122];

// extra.origem: atendimento original (para OS de garantia)
export function gerarPDF(os, cfg, extra = {}) {
  const tipo = tipoDe(os);
  const info = TIPO_INFO[tipo];
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = 210, H = 297, M = 12, LW = W - 2 * M;
  let y = M;

  const novaPagina = () => { doc.addPage(); y = M; };
  const espaco = h => { if (y + h > H - 12) novaPagina(); };
  const fonte = (tam, estilo = 'normal', cor = [29, 39, 51]) => { doc.setFont('helvetica', estilo); doc.setFontSize(tam); doc.setTextColor(...cor); };
  const tipoImg = src => (src.startsWith('data:image/png') ? 'PNG' : 'JPEG');
  const empresa = cfg.nome || 'Assistência Técnica em Refrigeração';

  // ---- Cabeçalho ----
  let xTxt = M;
  if (cfg.logo?.src) {
    const h = 22, w = Math.min(45, h * cfg.logo.w / cfg.logo.h);
    try { doc.addImage(cfg.logo.src, tipoImg(cfg.logo.src), M, y, w, w * cfg.logo.h / cfg.logo.w); xTxt = M + w + 4; } catch { /* logo inválido */ }
  }
  const larguraEmp = W - M - 62 - xTxt;
  fonte(14, 'bold');
  doc.text(doc.splitTextToSize(empresa, larguraEmp)[0], xTxt, y + 5);
  fonte(8.5, 'normal', CINZA);
  let yE = y + 10;
  [cfg.documento && `CNPJ/CPF: ${cfg.documento}`, [cfg.telefone, cfg.email].filter(Boolean).join('  |  '), cfg.endereco]
    .filter(Boolean).forEach(l => doc.splitTextToSize(l, larguraEmp).slice(0, 2).forEach(s => { doc.text(s, xTxt, yE); yE += 3.8; }));

  // caixa do número
  doc.setFillColor(...AZUL);
  doc.roundedRect(W - M - 58, y, 58, 24, 2, 2, 'F');
  fonte(info.titulo.length > 18 ? 8 : 9, 'bold', [255, 255, 255]);
  doc.text(info.titulo, W - M - 29, y + 6, { align: 'center' });
  fonte(17, 'bold', [255, 255, 255]);
  doc.text(`Nº ${pad(os.numero)}`, W - M - 29, y + 14, { align: 'center' });
  fonte(8.5, 'normal', [255, 255, 255]);
  doc.text(`Status: ${os.status}`, W - M - 29, y + 20, { align: 'center' });
  y = Math.max(y + 27, yE + 2);
  doc.setDrawColor(...AZUL); doc.setLineWidth(0.6); doc.line(M, y, W - M, y);
  y += 4;

  // ---- Helpers de seção ----
  const titulo = t => {
    espaco(12);
    doc.setFillColor(232, 241, 251);
    doc.rect(M, y, LW, 6, 'F');
    fonte(9.5, 'bold', AZUL);
    doc.text(t.toUpperCase(), M + 2, y + 4.3);
    y += 8.2;
  };
  const pares = lista => {
    const itens = lista.filter(([, v]) => v);
    const colW = LW / 2;
    for (let i = 0; i < itens.length; i += 2) {
      const linhas = [itens[i], itens[i + 1]].filter(Boolean).map(([k, v]) => {
        fonte(9, 'bold'); const kw = doc.getTextWidth(k + ': ') + 0.5;
        fonte(9, 'normal'); const ls = doc.splitTextToSize(String(v), colW - kw - 4);
        return { k, kw, ls };
      });
      const h = Math.max(...linhas.map(l => l.ls.length)) * 4.2;
      espaco(h + 1);
      linhas.forEach((l, j) => {
        const x = M + 2 + j * colW;
        fonte(9, 'bold', CINZA); doc.text(l.k + ':', x, y + 3);
        fonte(9, 'normal'); doc.text(l.ls, x + l.kw, y + 3);
      });
      y += h + 0.8;
    }
    y += 0.6;
  };
  const texto = (rot, t, tam = 9.5, cor) => {
    if (!t) return;
    if (rot) { fonte(9, 'bold', CINZA); espaco(10); doc.text(rot, M + 2, y + 3); y += 4.8; }
    fonte(tam, 'normal', cor);
    doc.splitTextToSize(t, LW - 4).forEach(l => { espaco(5); doc.text(l, M + 2, y + 3); y += tam * 0.46; });
    y += 2;
  };

  // ---- Pessoa ----
  titulo(info.pessoa);
  pares([['Nome', os.cliente.nome], ['Telefone', os.cliente.telefone], ['CPF/CNPJ', os.cliente.documento], ['CEP', os.cliente.cep]]);
  if (os.cliente.endereco) pares([['Endereço', os.cliente.endereco.replace(/\n/g, ', ')]]);

  // ---- Garantia de qual atendimento ----
  if (tipo === 'Garantia') {
    titulo('Garantia');
    const o = extra.origem;
    const ate = o && validadeGarantia(o);
    pares([
      ['Referente a', o ? `${o.tipo} nº ${pad(o.numero)} de ${dataBR(o.dataEntrega || o.dataEntrada)}` : 'não informado'],
      ['Válida até', ate ? dataBR(ate) : ''],
      ['Situação', os.coberto !== false ? 'Coberto pela garantia (sem custo)' : 'Não coberto pela garantia'],
    ]);
  }

  // ---- Aparelho / atendimento ----
  titulo(tipo === 'Compra' || tipo === 'Venda' ? 'Geladeira' : 'Aparelho');
  pares([['Tipo', os.aparelho.tipo], ['Marca', os.aparelho.marca], ['Modelo', os.aparelho.modelo], ['Nº de série', os.aparelho.serie],
    ['Voltagem', os.aparelho.voltagem], ['Cor', os.aparelho.cor]]);
  titulo('Atendimento');
  pares([['Data', dataBR(os.dataEntrada)], ['Previsão', dataBR(os.previsao)], [tipo === 'Compra' ? 'Retirada' : 'Entrega', dataBR(os.dataEntrega)],
    ['Local', os.local], ['Técnico', os.tecnico], ['Garantia', tipo !== 'Compra' && +os.garantiaDias ? `${os.garantiaDias} dias` : '']]);

  // ---- Problema ----
  // na compra, a reforma é assunto interno: o recibo para o vendedor mostra só o estado
  const rc = resumoChecklist(os);
  // diagnóstico rápido numa linha só, para a OS não crescer
  const chkTxt = (rc.def.length || rc.ok.length) ? 'Diagnóstico rápido: ' + [rc.def.length && `com defeito `+rc.def.join(', '), rc.ok.length && `testado OK `+rc.ok.join(', ')].filter(Boolean).join(' | ') + '.' : '';
  if (chkTxt || (tipo === 'Compra' ? os.defeito : (os.defeito || os.diagnostico || os.servico))) {
    if (tipo === 'Compra') {
      titulo('Estado da geladeira');
      texto('Estado / defeitos na compra', os.defeito);
      texto('', chkTxt, 8.5, CINZA);
    } else {
      titulo('Problema e serviço');
      texto(tipo === 'Garantia' ? 'Problema relatado na garantia' : 'Defeito relatado pelo cliente', os.defeito);
      texto('', chkTxt, 8.5, CINZA);
      texto(tipo === 'Diagnóstico' ? 'Diagnóstico / o que precisa fazer' : 'Diagnóstico técnico', os.diagnostico);
      texto('Serviço executado', os.servico);
    }
  }

  // ---- Valores ----
  const t = totais(os);
  const linhaTot = (k, v, forte) => {
    espaco(6);
    fonte(forte ? 11.5 : 9.5, forte ? 'bold' : 'normal', forte ? AZUL : [29, 39, 51]);
    doc.text(k, W - M - 70, y + 4); doc.text(v, W - M - 2, y + 4, { align: 'right' });
    y += forte ? 7 : 5;
  };
  const linhaFinal = () => { doc.setDrawColor(...AZUL); doc.setLineWidth(0.4); doc.line(W - M - 72, y + 0.5, W - M, y + 0.5); y += 1; };
  const pagamento = () => {
    const pg = [os.formaPagamento && `Pagamento: ${os.formaPagamento}`, os.pago ? 'PAGO' : 'Pagamento pendente'].filter(Boolean).join('   |   ');
    fonte(9, 'normal', CINZA); doc.text(pg, W - M - 2, y + 2, { align: 'right' }); y += 6;
  };

  if (tipo === 'Compra') {
    titulo('Valor da compra');
    linhaFinal();
    linhaTot('VALOR PAGO', brl(t.valor), true);
    pagamento();
    texto('', `Declaro que vendi a ${empresa} a geladeira descrita acima, de minha propriedade, livre de dívidas ou ônus, ` +
      `pelo valor de ${brl(t.valor)}, no estado em que se encontra.`, 9.5);
  } else if (tipo === 'Venda') {
    titulo('Valores');
    linhaTot('Geladeira', brl(t.valor));
    if (t.deslocamento) linhaTot('Entrega / deslocamento', brl(t.deslocamento));
    if (t.desconto) linhaTot('Desconto', '- ' + brl(t.desconto));
    linhaFinal();
    linhaTot('TOTAL', brl(t.total), true);
    pagamento();
  } else {
    titulo(tipo === 'Diagnóstico' ? 'Valores' : 'Peças e valores');
    const cX = [M + 2, W - M - 62, W - M - 34, W - M - 2];
    if (tipo !== 'Diagnóstico' && os.pecas.length) {
      espaco(8);
      fonte(8.5, 'bold', CINZA);
      doc.text('Descrição', cX[0], y + 3); doc.text('Qtd', cX[1], y + 3, { align: 'right' });
      doc.text('Valor un.', cX[2], y + 3, { align: 'right' }); doc.text('Total', cX[3], y + 3, { align: 'right' });
      y += 5; doc.setDrawColor(210); doc.setLineWidth(0.2); doc.line(M, y, W - M, y); y += 1;
      os.pecas.forEach(p => {
        fonte(9, 'normal');
        const ls = doc.splitTextToSize(p.desc || '-', cX[1] - cX[0] - 14);
        const h = ls.length * 4.2 + 1.5;
        espaco(h);
        doc.text(ls, cX[0], y + 3.4);
        doc.text(String(p.qtd), cX[1], y + 3.4, { align: 'right' });
        doc.text(brl(p.valor), cX[2], y + 3.4, { align: 'right' });
        doc.text(brl((+p.qtd || 0) * (+p.valor || 0)), cX[3], y + 3.4, { align: 'right' });
        y += h; doc.setDrawColor(235); doc.line(M, y, W - M, y);
      });
      y += 3;
    }
    if (tipo !== 'Diagnóstico') linhaTot('Peças', brl(t.pecas));
    linhaTot(tipo === 'Diagnóstico' ? 'Taxa de diagnóstico' : 'Mão de obra', brl(t.maoDeObra));
    if (t.deslocamento) linhaTot('Visita / deslocamento', brl(t.deslocamento));
    if (t.desconto) linhaTot('Desconto', '- ' + brl(t.desconto));
    linhaFinal();
    linhaTot(t.coberto ? 'TOTAL (GARANTIA)' : 'TOTAL', brl(t.total), true);
    if (tipo === 'Diagnóstico' && +os.orcamento) linhaTot('Orçamento para o conserto', brl(os.orcamento));
    if (!t.coberto) pagamento(); else y += 2;
  }

  if (os.observacoes) { titulo('Observações'); texto('', os.observacoes); }

  // ---- Fotos ----
  if (os.fotos?.length) {
    titulo('Fotos');
    const cols = 3, gap = 4, fw = (LW - gap * (cols - 1)) / cols, fh = fw * 0.75;
    os.fotos.forEach((f, i) => {
      if (i % cols === 0) { if (i) y += fh + gap; espaco(fh + 2); }
      const x = M + (i % cols) * (fw + gap);
      const k = Math.min(fw / f.w, fh / f.h), w = f.w * k, h = f.h * k;
      try { doc.addImage(f.src, tipoImg(f.src), x + (fw - w) / 2, y + (fh - h) / 2, w, h, undefined, 'FAST'); } catch { /* foto inválida */ }
    });
    y += fh + 6;
  }

  // ---- Termos ----
  if (cfg.termos && tipo !== 'Compra') {
    titulo('Garantia e condições');
    fonte(8, 'normal', CINZA);
    doc.splitTextToSize(cfg.termos, LW - 4).forEach(l => { espaco(4); doc.text(l, M + 2, y + 3); y += 3.6; });
    y += 3;
  }

  // ---- Assinaturas ----
  espaco(27);
  y += 1;
  const aw = (LW - 16) / 2;
  const xs = [M, M + aw + 16];
  if (os.assinatura?.src) {
    const k = Math.min(aw / os.assinatura.w, 19 / os.assinatura.h);
    const w = os.assinatura.w * k, h = os.assinatura.h * k;
    try { doc.addImage(os.assinatura.src, 'PNG', xs[0] + (aw - w) / 2, y + 19 - h, w, h); } catch { /* ignora */ }
  }
  y += 20;
  doc.setDrawColor(80); doc.setLineWidth(0.3);
  xs.forEach(x => doc.line(x, y, x + aw, y));
  fonte(8.5, 'normal', CINZA);
  const pessoa = info.pessoa.toLowerCase();
  doc.text(os.nomeAssinante || os.cliente.nome || info.pessoa, xs[0] + aw / 2, y + 4, { align: 'center' });
  doc.text(`Assinatura do ${pessoa}`, xs[0] + aw / 2, y + 8, { align: 'center' });
  doc.text(tipo === 'Compra' ? empresa : (os.tecnico || empresa), xs[1] + aw / 2, y + 4, { align: 'center' });
  doc.text(tipo === 'Compra' ? 'Comprador' : tipo === 'Venda' ? 'Vendedor' : 'Assinatura do técnico', xs[1] + aw / 2, y + 8, { align: 'center' });

  // ---- Rodapé em todas as páginas ----
  const n = doc.getNumberOfPages();
  const emissao = new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    fonte(7.5, 'normal', CINZA);
    doc.text(`${tipo} ${pad(os.numero)} - emitido em ${emissao}`, M, H - 7);
    doc.text(`Página ${i} de ${n}`, W - M, H - 7, { align: 'right' });
  }
  return doc;
}
