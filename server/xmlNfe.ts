import { XMLParser } from 'fast-xml-parser';

/**
 * Leitura do XML da NF-e do fornecedor (procNFe, modelo 55) para a entrada. Só leitura: o que sai daqui vai para os
 * campos *_xml de com_entradas/com_entrada_itens, que nunca mudam depois. Sem banco, para testar com o XML na mão
 * (npx tsx server/xmlNfe.test.ts).
 */

export interface ItemNfe {
  item: number;
  codigo_fornecedor: string;
  gtin: string | null;
  descricao_xml: string;
  ncm: string | null;
  cest: string | null;
  cfop: string | null;
  unidade_xml: string;
  quantidade_xml: number;
  preco_unitario_xml: number;
  valor_produto: number;
  valor_desconto: number;
  valor_frete: number;
  valor_seguro: number;
  valor_outras: number;
  valor_ipi: number;
  valor_icms_st: number;
  /** Grupo <imposto> do item como veio */
  tributos: unknown;
  pedido_xml: string | null;
  item_pedido_xml: number | null;
  lote_xml: string | null;
  fabricacao_xml: string | null;
  validade_xml: string | null;
}

export interface Nfe {
  chave: string;
  modelo: string;
  numero_nf: number;
  serie: string;
  natureza: string;
  data_emissao: string;
  emitente: {
    doc: string; nome: string; fantasia: string; ie: string | null; crt: string | null;
    logradouro: string; numero: string; complemento: string; bairro: string; cidade_ibge: string; cidade_nome: string; uf: string; cep: string; fone: string;
  };
  destinatario_doc: string;
  totais: { valor_produtos: number; valor_desconto: number; valor_frete: number; valor_seguro: number; valor_outras: number; valor_ipi: number; valor_icms_st: number; valor_total: number };
  itens: ItemNfe[];
  duplicatas: { documento: string; vencimento: string; valor: number }[];
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  removeNSPrefix: true,
  // Tudo como texto: cProd, cEAN e CNPJ com zero à esquerda não podem virar número
  parseTagValue: false,
  parseAttributeValue: false,
  isArray: (nome) => ['det', 'dup', 'rastro'].includes(nome),
});

const txt = (v: unknown) => (v == null ? '' : String(v).trim());
const n = (v: unknown) => Number(txt(v) || 0);
const digitos = (v: unknown) => txt(v).replace(/\D/g, '');
const dataDe = (v: unknown) => (/^\d{4}-\d{2}-\d{2}/.test(txt(v)) ? txt(v).slice(0, 10) : null);

/**
 * ST do item = vICMSST + vFCPST do grupo ICMS, qualquer que seja o CST (ICMS10, ICMS30, ICMS70, ICMS90, ICMSSN201…).
 * As colunas valor_icms_st guardam a soma: as duas entram no custo.
 */
const stDe = (icms: any) => Object.values(icms ?? {}).reduce<number>((s, g: any) => s + n(g?.vICMSST) + n(g?.vFCPST), 0);

export function lerNfe(xml: string): Nfe {
  let doc: any;
  try {
    doc = parser.parse(xml);
  } catch {
    throw new Error('O arquivo não é um XML válido.');
  }
  const nfe = doc?.nfeProc?.NFe ?? doc?.NFe;
  const inf = nfe?.infNFe;
  if (!inf) throw new Error('O arquivo não é o XML de uma NF-e.');
  const prot = doc?.nfeProc?.protNFe?.infProt;
  if (!prot) throw new Error('XML sem o protocolo de autorização da SEFAZ: peça ao fornecedor o XML autorizado (procNFe).');
  if (!['100', '150'].includes(txt(prot.cStat))) throw new Error(`A nota não está autorizada na SEFAZ (situação ${txt(prot.cStat)}: ${txt(prot.xMotivo)}).`);

  const ide = inf.ide ?? {};
  const emit = inf.emit ?? {};
  const end = emit.enderEmit ?? {};
  const tot = inf.total?.ICMSTot ?? {};
  const chave = digitos(prot.chNFe) || digitos(inf['@Id']);
  if (chave.length !== 44) throw new Error('Chave de acesso da nota inválida no XML.');

  return {
    chave,
    modelo: txt(ide.mod),
    numero_nf: n(ide.nNF),
    serie: txt(ide.serie),
    natureza: txt(ide.natOp).slice(0, 60),
    data_emissao: dataDe(ide.dhEmi) ?? dataDe(ide.dEmi) ?? '',
    emitente: {
      doc: digitos(emit.CNPJ) || digitos(emit.CPF),
      nome: txt(emit.xNome),
      fantasia: txt(emit.xFant),
      ie: digitos(emit.IE) || null,
      crt: txt(emit.CRT) || null,
      logradouro: txt(end.xLgr),
      numero: txt(end.nro),
      complemento: txt(end.xCpl),
      bairro: txt(end.xBairro),
      cidade_ibge: digitos(end.cMun),
      cidade_nome: txt(end.xMun),
      uf: txt(end.UF),
      cep: digitos(end.CEP),
      fone: digitos(end.fone),
    },
    destinatario_doc: digitos(inf.dest?.CNPJ) || digitos(inf.dest?.CPF),
    totais: {
      valor_produtos: n(tot.vProd),
      valor_desconto: n(tot.vDesc),
      valor_frete: n(tot.vFrete),
      valor_seguro: n(tot.vSeg),
      valor_outras: n(tot.vOutro),
      valor_ipi: n(tot.vIPI),
      valor_icms_st: Math.round((n(tot.vST) + n(tot.vFCPST)) * 100) / 100,
      valor_total: n(tot.vNF),
    },
    itens: (inf.det ?? []).map((d: any): ItemNfe => {
      const p = d.prod ?? {};
      // ponytail: só o primeiro <rastro>; item com vários lotes na mesma linha precisa ser dividido (não tratado)
      const lote = p.rastro?.[0];
      const gtin = digitos(p.cEAN);
      return {
        item: n(d['@nItem']),
        codigo_fornecedor: txt(p.cProd).slice(0, 60),
        gtin: gtin || null,
        descricao_xml: txt(p.xProd).slice(0, 120),
        ncm: digitos(p.NCM) || null,
        cest: digitos(p.CEST) || null,
        cfop: digitos(p.CFOP) || null,
        unidade_xml: txt(p.uCom).slice(0, 6),
        quantidade_xml: n(p.qCom),
        preco_unitario_xml: n(p.vUnCom),
        valor_produto: n(p.vProd),
        valor_desconto: n(p.vDesc),
        valor_frete: n(p.vFrete),
        valor_seguro: n(p.vSeg),
        valor_outras: n(p.vOutro),
        valor_ipi: n(d.imposto?.IPI?.IPITrib?.vIPI),
        valor_icms_st: stDe(d.imposto?.ICMS),
        tributos: d.imposto ?? null,
        pedido_xml: txt(p.xPed).slice(0, 15) || null,
        item_pedido_xml: digitos(p.nItemPed) ? Number(digitos(p.nItemPed)) : null,
        lote_xml: txt(lote?.nLote).slice(0, 20) || null,
        fabricacao_xml: dataDe(lote?.dFab),
        validade_xml: dataDe(lote?.dVal),
      };
    }),
    duplicatas: (inf.cobr?.dup ?? []).map((d: any) => ({ documento: txt(d.nDup).slice(0, 60), vencimento: dataDe(d.dVenc) ?? '', valor: n(d.vDup) })),
  };
}
