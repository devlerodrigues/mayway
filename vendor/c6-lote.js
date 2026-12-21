// Planilha de pagamento em lote do C6 Bank ("Pagar salários via PIX").
// Preenche o modelo original do banco (vendor/c6-pix-lote.xlsx) sem mudar nada da estrutura:
// aba "PIX chave ou código" (A nome, B chave, C valor, D data, E descrição) e
// aba "PIX por agência e conta" (A nome, B CPF/CNPJ, C ISPB, D tipo de conta, E agência, F conta, G valor, H data, I descrição).
// Sem bibliotecas: lê e grava o .xlsx (zip) com DecompressionStream e CRC32.
(function (G) {
  const MODELO = 'vendor/c6-pix-lote.xlsx?v=2';
  const POR_ABA = 100; // o modelo aceita pagamentos da linha 3 à 102

  // Código do banco (COMPE) → ISPB. Lista do próprio modelo do C6 + bancos comuns.
  const ISPB = {
    '001': '00000000', '004': '07237373', '021': '28127603', '033': '90400888', '037': '04913711', '041': '92702067',
    '047': '13009717', '070': '00000208', '077': '00416968', '085': '05463212', '102': '02332886', '104': '00360305',
    '133': '10398952', '136': '00315557', '197': '16501555', '208': '30306294', '212': '92894922', '237': '60746948',
    '260': '18236120', '280': '23862762', '290': '08561701', '318': '61186680', '323': '10573521', '336': '31872495',
    '341': '60701190', '364': '09089356', '380': '22896431', '389': '17184037', '403': '37880206', '422': '58160789',
    '461': '19540550', '536': '20855875', '623': '59285411', '655': '59588111', '748': '01181521', '756': '02038232'
  };
  const NOMES = [ // nome (sem acento, minúsculo) → código
    [/banco do brasil|\bbb\b/, '001'], [/santander/, '033'], [/caixa|\bcef\b/, '104'], [/bradesco|next/, '237'],
    [/itau|\biti\b/, '341'], [/nubank|nu pagamentos|\bnu\b/, '260'], [/inter/, '077'], [/\bc6\b/, '336'],
    [/pagbank|pagseguro/, '290'], [/mercado ?pago/, '323'], [/picpay/, '380'], [/sicoob/, '756'], [/sicredi/, '748'],
    [/original/, '212'], [/bmg/, '318'], [/\bbrb\b/, '070'], [/banrisul/, '041'], [/safra/, '422'], [/\bbv\b|votorantim/, '655'],
    [/btg/, '208'], [/stone/, '197'], [/cora\b/, '403'], [/\befi\b|gerencianet/, '364'], [/neon/, '536'], [/\bpan\b/, '623'],
    [/banestes/, '021'], [/nordeste|\bbnb\b/, '004'], [/banpara/, '037'], [/banese/, '047'], [/ailos/, '085'],
    [/unicred/, '136'], [/cresol/, '133'], [/mercantil/, '389'], [/asaas/, '461'], [/\bwill\b/, '280'], [/\bxp\b/, '102']
  ];
  const semAcento = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  function ispbDe(banco) {
    const b = String(banco || '').trim(), d = b.replace(/\D/g, '');
    if (d.length === 8 && /^\d{8}$/.test(b.replace(/[\s.\-]/g, ''))) return d;           // já veio o ISPB
    const cod = (b.match(/^\s*(\d{1,3})\b/) || [])[1];                                     // "260 - Nubank", "0260"
    if (cod && ISPB[cod.padStart(3, '0')]) return ISPB[cod.padStart(3, '0')];
    if (d.length === 4 && ISPB[d.slice(1)] && d[0] === '0') return ISPB[d.slice(1)];
    const n = semAcento(b).toLowerCase();
    for (const [re, c] of NOMES) if (re.test(n)) return ISPB[c];
    return null;
  }
  // O banco só aceita caracteres especiais no campo da chave: nome e descrição ficam só com letras, números e espaços.
  const limpo = (s, max) => String(s || '').replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max || 140);
  // Descrição: o validador do C6 aceita só letras sem acento, números e espaços, até 40 caracteres (testado em 21/12/2026).
  const DESC_MAX = 40;
  const descLimpa = s => semAcento(s).replace(/[^A-Za-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  function cortaPalavra(s, max) { if (s.length <= max) return s; const c = s.slice(0, max + 1); const i = c.lastIndexOf(' '); return (i > max * 0.6 ? c.slice(0, i) : s.slice(0, max)).trim(); }
  // "Ord 33 conta e ordem PATRIA COZINHA DO" — ordem + "conta e ordem" + o máximo do nome do cliente que couber.
  function descricaoC6(numero, cliente) { return cortaPalavra(descLimpa(`Ord ${numero} conta e ordem ${cliente || ''}`), DESC_MAX); }

  function chavePix(tipo, chave) {
    tipo = String(tipo || '').toLowerCase(); chave = String(chave || '').trim();
    const d = chave.replace(/\D/g, '');
    if (tipo === 'cpf' || tipo === 'cnpj') return d;
    if (tipo === 'email') return chave.toLowerCase();
    if (tipo === 'telefone' || tipo === 'celular') {
      if (chave.startsWith('+')) return '+' + d;
      if ((d.length === 12 || d.length === 13) && d.startsWith('55')) return '+' + d;
      return '+55' + d.replace(/^0+/, '');
    }
    return chave; // aleatória ou código PIX (copia e cola)
  }

  // itens: prem_ordem_itens da ordem; favs: prem_favorecidos (para os dados de conta); desc: texto do repasse; data: 'aaaa-mm-dd'
  function montarLinhas(itens, favs, desc, data) {
    const dt = data.split('-').reverse().join('/');
    const d = cortaPalavra(descLimpa(desc), DESC_MAX), pix = [], conta = [], erros = [];
    for (const i of itens) {
      const f = (favs || []).find(x => x.id === i.favorecido_id) || {};
      const nome = limpo(i.nome || f.nome, 100), valor = Math.round(Number(i.valor) * 100) / 100;
      if (i.forma_pagamento === 'pix') {
        const m = String(i.dados_pagamento || '').match(/^PIX\s*\(([^)]*)\)\s*:\s*([\s\S]+)$/);
        const tipo = m ? m[1] : f.pix_tipo, ch = chavePix(tipo, m ? m[2] : f.pix_chave);
        if (!ch) { erros.push(`${i.nome}: sem chave PIX`); continue; }
        pix.push([nome, ch, valor, dt, d]);
      } else {
        const isp = ispbDe(f.banco);
        if (!isp) { erros.push(`${i.nome}: banco "${f.banco || '—'}" não reconhecido (cadastre com o código do banco, ex.: 260 - Nubank)`); continue; }
        const ag = String(f.agencia || '').replace(/\D/g, ''), ct = String(f.conta || '').replace(/[^0-9xX]/g, '').toUpperCase();
        if (!ag || !ct) { erros.push(`${i.nome}: agência ou conta em branco`); continue; }
        const tipo = f.tipo_conta === 'poupanca' ? 'Conta Poupança' : f.tipo_conta === 'pagamento' ? 'Conta Pagamento' : 'Conta Corrente';
        conta.push([nome, String(i.cpf || f.cpf || '').replace(/\D/g, ''), isp, tipo, ag, ct, valor, dt, d]);
      }
    }
    return { pix, conta, erros };
  }

  // ---------- zip ----------
  async function zipLer(buf) {
    const dv = new DataView(buf), u8 = new Uint8Array(buf), td = new TextDecoder();
    let e = u8.length - 22; while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('Modelo do C6 inválido.');
    const n = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true); const arqs = [];
    for (let k = 0; k < n; k++) {
      const met = dv.getUint16(p + 10, true), cs = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true),
        xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
      const nome = td.decode(u8.subarray(p + 46, p + 46 + nl));
      const ini = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
      arqs.push({ nome, met, dado: u8.slice(ini, ini + cs) }); p += 46 + nl + xl + cl;
    }
    for (const a of arqs) a.bytes = a.met === 0 ? a.dado
      : new Uint8Array(await new Response(new Blob([a.dado]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    return arqs;
  }
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  function zipGravar(arqs) {
    const enc = new TextEncoder(), partes = [], cen = []; let off = 0;
    for (const a of arqs) {
      const nm = enc.encode(a.nome), b = a.bytes, crc = crc32(b);
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(12, 0x21, true);
      h.setUint32(14, crc, true); h.setUint32(18, b.length, true); h.setUint32(22, b.length, true); h.setUint16(26, nm.length, true);
      partes.push(new Uint8Array(h.buffer), nm, b);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(14, 0x21, true);
      c.setUint32(16, crc, true); c.setUint32(20, b.length, true); c.setUint32(24, b.length, true); c.setUint16(28, nm.length, true); c.setUint32(42, off, true);
      cen.push(new Uint8Array(c.buffer), nm); off += 30 + nm.length + b.length;
    }
    const cs = cen.reduce((s, x) => s + x.length, 0), e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, arqs.length, true); e.setUint16(10, arqs.length, true); e.setUint32(12, cs, true); e.setUint32(16, off, true);
    return new Blob([...partes, ...cen, new Uint8Array(e.buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  // ---------- planilha ----------
  const xesc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function preencher(xml, linhas, colTotal) {
    linhas.forEach((vals, ix) => vals.forEach((v, ci) => {
      if (v === '' || v == null) return;
      const ref = String.fromCharCode(65 + ci) + (3 + ix), re = new RegExp(`<c r="${ref}"( s="\\d+")?\\s*/>`);
      if (!re.test(xml)) throw new Error(`O modelo do C6 mudou (célula ${ref}). Atualize o arquivo ${MODELO}.`);
      xml = xml.replace(re, (_, s) => typeof v === 'number'
        ? `<c r="${ref}"${s || ''}><v>${v.toFixed(2)}</v></c>`
        : `<c r="${ref}"${s || ''} t="inlineStr"><is><t xml:space="preserve">${xesc(v)}</t></is></c>`);
    }));
    const vi = colTotal.charCodeAt(0) - 65, tot = linhas.reduce((s, l) => s + l[vi], 0);
    return xml.replace(new RegExp(`(<c r="${colTotal}103"[^>]*><f>[^<]*</f><v>)[^<]*(</v>)`), (_, a, b) => a + tot.toFixed(2) + b);
  }
  let _modelo = null;
  // Devolve uma lista de Blobs .xlsx (um arquivo a cada 100 pagamentos por aba).
  async function gerar({ pix, conta }) {
    if (!pix.length && !conta.length) throw new Error('Nenhum pagamento para a planilha.');
    _modelo = _modelo || fetch(MODELO, { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error('Modelo do C6 não encontrado.'); return r.arrayBuffer(); });
    const buf = await _modelo, enc = new TextEncoder(), td = new TextDecoder();
    const nArq = Math.max(Math.ceil(pix.length / POR_ABA), Math.ceil(conta.length / POR_ABA)), saida = [];
    for (let k = 0; k < nArq; k++) {
      const arqs = await zipLer(buf.slice(0));
      const lp = pix.slice(k * POR_ABA, (k + 1) * POR_ABA), lc = conta.slice(k * POR_ABA, (k + 1) * POR_ABA);
      for (const a of arqs) {
        if (a.nome === 'xl/worksheets/sheet2.xml') a.bytes = enc.encode(preencher(td.decode(a.bytes), lp, 'C'));
        else if (a.nome === 'xl/worksheets/sheet3.xml') a.bytes = enc.encode(preencher(td.decode(a.bytes), lc, 'G'));
        else if (a.nome === 'xl/workbook.xml') a.bytes = enc.encode(td.decode(a.bytes).replace(/<calcPr calcId="(\d+)"\/>/, '<calcPr calcId="$1" fullCalcOnLoad="1"/>'));
      }
      saida.push(zipGravar(arqs.map(a => ({ nome: a.nome, bytes: a.bytes }))));
    }
    return saida;
  }
  G.maywayC6 = { versao: 2, montarLinhas, descricaoC6, gerar, ispbDe, chavePix, _zipLer: zipLer, _preencher: preencher };
})(typeof window !== 'undefined' ? window : globalThis);
