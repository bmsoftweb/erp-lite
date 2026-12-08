import { XMLParser } from 'fast-xml-parser';
import type { ItemNfe, Nfe } from './xmlNfe.js';

/**
 * Leitura do XML da NFS-e do Padrão Nacional (NFSe/infNFSe com a DPS dentro, leiaute 1.01, XSDs em
 * erp-nfs/code/recursos/Schemas/PadraoNacional) para a entrada. Sai no mesmo formato da NF-e (um item: o serviço) mais
 * as retenções. Só lê o que a nota traz: não calcula tributo nenhum.
 *
 * Retenções (o que o tomador desconta do prestador):
 * - ISS: vISSQN da NFS-e quando tpRetISSQN = 2 (retido pelo tomador) ou 3 (pelo intermediário); 1 = não retido.
 * - PIS e COFINS: vPis/vCofins conforme tpRetPisCofins (PIS retido em 1, 3, 4, 5, 9; COFINS em 1, 3, 4, 6, 7).
 * - INSS (CP), IR e CSLL: vRetCP, vRetIRRF e vRetCSLL como vieram.
 */

export interface Retencoes {
  valor_iss_retido: number; valor_inss_retido: number; valor_ir_retido: number;
  valor_pis_retido: number; valor_cofins_retido: number; valor_csll_retido: number;
}
export interface Nfse extends Nfe {
  retencoes: Retencoes;
  /** vTotalRet e vLiq da NFS-e, para conferir com as retenções lidas */
  total_retido_nota: number | null;
  liquido_nota: number | null;
}

/** Sem a declaração de modelo na SEFAZ: 'SE' identifica a NFS-e nas entradas */
export const MODELO_NFSE = 'SE';

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', removeNSPrefix: true, parseTagValue: false, parseAttributeValue: false });
const txt = (v: unknown) => (v == null ? '' : String(typeof v === 'object' ? (v as any)['#text'] ?? '' : v).trim());
const n = (v: unknown) => Number(txt(v) || 0);
const digitos = (v: unknown) => txt(v).replace(/\D/g, '');
const dataDe = (v: unknown) => (/^\d{4}-\d{2}-\d{2}/.test(txt(v)) ? txt(v).slice(0, 10) : null);
const c2 = (v: number) => Math.round(v * 100) / 100;

const PIS_RETIDO = ['1', '3', '4', '5', '9'];
const COFINS_RETIDO = ['1', '3', '4', '6', '7'];

/** É o XML de uma NFS-e nacional? (para o importar escolher o leitor) */
export const ehNfse = (xml: string) => /<(\w+:)?infNFSe[\s>]/.test(xml);

export function lerNfse(xml: string): Nfse {
  let doc: any;
  try {
    doc = parser.parse(xml);
  } catch {
    throw new Error('O arquivo não é um XML válido.');
  }
  const inf = doc?.NFSe?.infNFSe ?? doc?.nfseProc?.NFSe?.infNFSe;
  if (!inf) throw new Error('O arquivo não é o XML de uma NFS-e do Padrão Nacional.');
  if (txt(inf.cStat) && !['100', '102', '103', '107'].includes(txt(inf.cStat))) throw new Error(`NFS-e com situação ${txt(inf.cStat)}: não é uma nota gerada.`);
  // Id = "NFS" + 50 posições (o CNPJ pode ser alfanumérico)
  const chave = txt(inf['@Id']).replace(/^NFS/, '').toUpperCase();
  if (!/^[0-9]{9}[0-9A-Z]{14}[0-9]{27}$/.test(chave)) throw new Error('Chave de acesso da NFS-e inválida no XML.');

  const dps = inf.DPS?.infDPS ?? {};
  const emit = inf.emit ?? {};
  const end = emit.enderNac ?? {};
  const serv = dps.serv?.cServ ?? {};
  const val = dps.valores ?? {};
  const trib = val.trib ?? {};
  const pc = trib.tribFed?.piscofins ?? {};
  const tpRetPC = txt(pc.tpRetPisCofins);
  const vNfse = inf.valores ?? {};

  const vServ = n(val.vServPrest?.vServ);
  const desconto = c2(n(val.vDescCondIncond?.vDescIncond) + n(val.vDescCondIncond?.vDescCond));
  const retencoes: Retencoes = {
    valor_iss_retido: ['2', '3'].includes(txt(trib.tribMun?.tpRetISSQN)) ? n(vNfse.vISSQN) : 0,
    valor_inss_retido: n(trib.tribFed?.vRetCP),
    valor_ir_retido: n(trib.tribFed?.vRetIRRF),
    valor_pis_retido: PIS_RETIDO.includes(tpRetPC) ? n(pc.vPis) : 0,
    valor_cofins_retido: COFINS_RETIDO.includes(tpRetPC) ? n(pc.vCofins) : 0,
    valor_csll_retido: n(trib.tribFed?.vRetCSLL),
  };
  const descricao = txt(serv.xDescServ).replace(/\s+/g, ' ');
  const item: ItemNfe = {
    item: 1,
    // O código do serviço faz o de-para com o produto (vínculo do fornecedor), como o cProd da NF-e
    codigo_fornecedor: (txt(serv.cTribMun) || txt(serv.cTribNac)).slice(0, 60),
    gtin: null, descricao_xml: descricao.slice(0, 120), ncm: null, cest: null, cfop: null, unidade_xml: 'UN',
    quantidade_xml: 1, preco_unitario_xml: vServ, valor_produto: vServ, valor_desconto: desconto,
    valor_frete: 0, valor_seguro: 0, valor_outras: 0, valor_ipi: 0, valor_icms_st: 0,
    tributos: trib, pedido_xml: null, item_pedido_xml: null, lote_xml: null, fabricacao_xml: null, validade_xml: null,
  };

  return {
    chave,
    modelo: MODELO_NFSE,
    numero_nf: n(inf.nNFSe),
    serie: '',
    natureza: (txt(inf.xTribNac) || descricao).slice(0, 60),
    data_emissao: dataDe(dps.dhEmi) ?? dataDe(dps.dCompet) ?? dataDe(inf.dhProc) ?? '',
    emitente: {
      doc: txt(emit.CNPJ).toUpperCase() || digitos(emit.CPF),
      nome: txt(emit.xNome),
      fantasia: txt(emit.xFant),
      ie: null,
      crt: null,
      logradouro: txt(end.xLgr), numero: txt(end.nro), complemento: txt(end.xCpl), bairro: txt(end.xBairro),
      cidade_ibge: digitos(end.cMun), cidade_nome: txt(inf.xLocEmi), uf: txt(end.UF), cep: digitos(end.CEP), fone: digitos(emit.fone),
    },
    destinatario_doc: txt(dps.toma?.CNPJ).toUpperCase() || digitos(dps.toma?.CPF),
    totais: { valor_produtos: vServ, valor_desconto: desconto, valor_frete: 0, valor_seguro: 0, valor_outras: 0, valor_ipi: 0, valor_icms_st: 0, valor_total: c2(vServ - desconto) },
    itens: [item],
    duplicatas: [],
    retencoes,
    total_retido_nota: txt(vNfse.vTotalRet) ? n(vNfse.vTotalRet) : null,
    liquido_nota: txt(vNfse.vLiq) ? n(vNfse.vLiq) : null,
  };
}
