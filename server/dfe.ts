import https from 'node:https';
import zlib from 'node:zlib';
import { XMLParser } from 'fast-xml-parser';

/**
 * Distribuição DF-e da SEFAZ (Ambiente Nacional, produção): NF-e e CT-e emitidos contra o CNPJ da filial, autenticado
 * pelo certificado A1 da empresa (lido em xmls.ts). Cópia do lib/sefaz.ts do
 * freteMicar, com o mesmo pedido para os dois tipos (muda só o endereço, o namespace e a versão).
 * cStat 137 = nada novo (a próxima consulta só depois de 1 h, senão 656); 138 = achou documentos.
 */

export type TipoDfe = 'nfe' | 'cte';

const SERVICO: Record<TipoDfe, { url: string; wsdl: string; ns: string; versao: string; elemento: string; dados: string }> = {
  nfe: {
    url: 'https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx',
    wsdl: 'http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe', ns: 'http://www.portalfiscal.inf.br/nfe', versao: '1.01',
    elemento: 'nfeDistDFeInteresse', dados: 'nfeDadosMsg',
  },
  cte: {
    url: 'https://www1.cte.fazenda.gov.br/CTeDistribuicaoDFe/CTeDistribuicaoDFe.asmx',
    wsdl: 'http://www.portalfiscal.inf.br/cte/wsdl/CTeDistribuicaoDFe', ns: 'http://www.portalfiscal.inf.br/cte', versao: '1.00',
    elemento: 'cteDistDFeInteresse', dados: 'cteDadosMsg',
  },
};

export const UF_CODIGO: Record<string, string> = {
  AC: '12', AL: '27', AP: '16', AM: '13', BA: '29', CE: '23', DF: '53', ES: '32', GO: '52', MA: '21', MT: '51',
  MS: '50', MG: '31', PA: '15', PB: '25', PR: '41', PE: '26', PI: '22', RJ: '33', RN: '24', RO: '11', RR: '14',
  RS: '43', SC: '42', SP: '35', SE: '28', TO: '17',
};

export interface Certificado { key: Buffer; cert: Buffer }

export interface Lote {
  cStat: string;
  xMotivo: string;
  ultNSU: string;
  maxNSU: string;
  docs: { nsu: string; schema: string; xml: string }[];
}

const parser = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true });

/** Um lote (até 50 documentos) depois de `ultNSU` */
export async function consultarLote(tipo: TipoDfe, c: Certificado, uf: string, cnpj: string, ultNSU: string): Promise<Lote> {
  const s = SERVICO[tipo];
  const envelope =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope">' +
    `<soap12:Body><${s.elemento} xmlns="${s.wsdl}">` +
    `<${s.dados}><distDFeInt versao="${s.versao}" xmlns="${s.ns}">` +
    `<tpAmb>1</tpAmb><cUFAutor>${UF_CODIGO[uf.toUpperCase()] ?? uf}</cUFAutor><CNPJ>${cnpj}</CNPJ>` +
    `<distNSU><ultNSU>${ultNSU.padStart(15, '0')}</ultNSU></distNSU>` +
    `</distDFeInt></${s.dados}></${s.elemento}></soap12:Body></soap12:Envelope>`;

  const url = new URL(s.url);
  const body: string = await new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: url.hostname, path: url.pathname, method: 'POST', key: c.key, cert: c.cert, timeout: 25_000,
        headers: { 'Content-Type': 'application/soap+xml; charset=utf-8', 'Content-Length': Buffer.byteLength(envelope) },
      },
      (res) => {
        let b = '';
        res.setEncoding('utf8');
        res.on('data', (d) => (b += d));
        res.on('end', () => resolve(b));
      },
    );
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('A SEFAZ não respondeu a tempo.'));
    });
    req.on('error', (e) => reject(new Error(`Falha ao falar com a SEFAZ: ${e.message}`)));
    req.write(envelope);
    req.end();
  });
  return interpretarResposta(tipo, body, ultNSU);
}

/** Separado da consulta para testar sem rede (dfe.test.ts) */
export function interpretarResposta(tipo: TipoDfe, body: string, ultNSUPedido: string): Lote {
  const corpo = parser.parse(body)?.Envelope?.Body;
  const ret = corpo?.[`${SERVICO[tipo].elemento}Response`]?.[`${SERVICO[tipo].elemento}Result`]?.retDistDFeInt;
  if (!ret) throw new Error(corpo?.Fault ? `SEFAZ: ${corpo.Fault.Reason?.Text?.['#text'] ?? corpo.Fault.Reason?.Text ?? 'erro no serviço'}` : 'Resposta da SEFAZ fora do padrão esperado.');
  let lote = ret.loteDistDFeInt?.docZip ?? [];
  if (!Array.isArray(lote)) lote = [lote];
  return {
    cStat: String(ret.cStat ?? ''),
    xMotivo: String(ret.xMotivo ?? ''),
    ultNSU: String(ret.ultNSU ?? ultNSUPedido).padStart(15, '0'),
    maxNSU: String(ret.maxNSU ?? '0').padStart(15, '0'),
    docs: lote.map((d: any) => ({
      nsu: String(d['@_NSU']).padStart(15, '0'),
      schema: String(d['@_schema']),
      xml: zlib.gunzipSync(Buffer.from(String(d['#text'] ?? ''), 'base64')).toString('utf8'),
    })),
  };
}

const tagDe = (xml: string, nome: string, dentro?: string) => {
  const trecho = dentro ? (xml.match(new RegExp(`<${dentro}[\\s>][\\s\\S]*?</${dentro}>`)) ?? [''])[0] : xml;
  return (trecho.match(new RegExp(`<${nome}>([^<]*)</${nome}>`)) ?? [])[1] ?? '';
};

/** Data/hora do XML (com fuso) na hora local de quem emitiu, como o MySQL grava */
const dataMysql = (v: string) => (/^\d{4}-\d{2}-\d{2}/.test(v) ? (v.length > 10 ? v.slice(0, 19).replace('T', ' ') : `${v} 00:00:00`) : null);

/** Colunas da linha de nfe_distribuicao (iguais às que o BM-NFe grava) */
export function linhaNfe(d: Lote['docs'][number]) {
  return {
    nsu: d.nsu, schema_doc: d.schema, tipo: d.schema.split('_')[0],
    chave: tagDe(d.xml, 'chNFe') || (d.xml.match(/Id="NFe(\d{44})"/) ?? [])[1] || null,
    emitente_nome: tagDe(d.xml, 'xNome').slice(0, 160) || null,
    valor: Number(tagDe(d.xml, 'vNF')) || null,
    data_documento: dataMysql(tagDe(d.xml, 'dhEmi') || tagDe(d.xml, 'dEmi') || tagDe(d.xml, 'dhEvento') || tagDe(d.xml, 'dhRecbto')),
    xml: d.xml,
  };
}

/** Colunas da linha de cte_distribuicao */
export function linhaCte(d: Lote['docs'][number]) {
  const doc = (bloco: string) => tagDe(d.xml, 'CNPJ', bloco) || tagDe(d.xml, 'CPF', bloco) || null;
  // Tomador: toma3 diz quem é (0 remetente, 1 expedidor, 2 recebedor, 3 destinatário); toma4 traz o próprio
  const toma3 = tagDe(d.xml, 'toma', 'toma3');
  const tomador = d.xml.includes('<toma4') ? doc('toma4') : doc(['rem', 'exped', 'receb', 'dest'][Number(toma3)] ?? '');
  return {
    nsu: d.nsu, schema_doc: d.schema, tipo: d.schema.split('_')[0],
    chave: tagDe(d.xml, 'chCTe') || (d.xml.match(/Id="CTe(\d{44})"/) ?? [])[1] || null,
    numero: Number(tagDe(d.xml, 'nCT')) || null,
    serie: tagDe(d.xml, 'serie', 'ide').slice(0, 3) || null,
    emitente_cnpj: doc('emit'),
    emitente_nome: tagDe(d.xml, 'xNome', 'emit').slice(0, 160) || null,
    tomador_cnpj: tomador,
    valor: Number(tagDe(d.xml, 'vTPrest')) || null,
    data_documento: dataMysql(tagDe(d.xml, 'dhEmi') || tagDe(d.xml, 'dhEvento')),
    xml: d.xml,
  };
}
