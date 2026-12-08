import https from 'node:https';
import tls from 'node:tls';
import zlib from 'node:zlib';
import type { Certificado } from './dfe.js';
import { ICP_BRASIL_V10 } from './icpBrasil.js';
import { lerNfse } from './xmlNfse.js';

/**
 * Distribuição das NFS-e do Padrão Nacional pelo ADN (Ambiente de Dados Nacional), produção, só consulta:
 * GET /contribuintes/DFe/{NSU}?lote=true&cnpjConsulta={CNPJ}, TLS mútuo com o A1 da filial. Devolve até 50 documentos
 * (NFS-e e eventos) em que o CNPJ aparece (prestador, tomador ou intermediário). O XML vem em gzip + base64.
 * 404 com StatusProcessamento = nada encontrado.
 */

const URL_ADN = 'https://adn.nfse.gov.br/contribuintes/DFe/';
const CA = [...tls.rootCertificates, ICP_BRASIL_V10];

export interface DocAdn { nsu: string; chave: string; tipo: string; tipoEvento: string; xml: string }
export interface LoteAdn { docs: DocAdn[]; status: string }

/** Campo do JSON sem depender de maiúsculas/minúsculas (o ADN já trocou o formato dos nomes) */
const campo = (o: any, nome: string) => {
  if (!o || typeof o !== 'object') return undefined;
  const k = Object.keys(o).find((c) => c.toLowerCase() === nome.toLowerCase());
  return k ? o[k] : undefined;
};

/** base64 → gzip ou zlib (pelo número mágico) → XML; texto que já é XML passa direto */
export function descompactar(b64: unknown) {
  const s = String(b64 ?? '');
  if (!s || s.includes('<')) return s;
  const bruto = Buffer.from(s, 'base64');
  return (bruto[0] === 0x1f && bruto[1] === 0x8b ? zlib.gunzipSync(bruto) : zlib.inflateSync(bruto)).toString('utf8');
}

/** Separado da consulta para testar sem rede (adn.test.ts) */
export function interpretarAdn(status: number, corpo: string): LoteAdn {
  let j: any;
  try {
    j = JSON.parse(corpo);
  } catch {
    throw new Error(`ADN: resposta fora do padrão (HTTP ${status}).`);
  }
  const situacao = String(campo(j, 'StatusProcessamento') ?? '');
  const erros: any[] = campo(j, 'Erros') ?? [];
  const lote: any[] = campo(j, 'LoteDFe') ?? [];
  if (status === 404 || (!lote.length && /NENHUM/i.test(situacao))) return { docs: [], status: situacao || 'NENHUM_DOCUMENTO_LOCALIZADO' };
  if (status >= 400 || erros.length) {
    const msg = erros.map((e) => [campo(e, 'Codigo'), campo(e, 'Descricao'), campo(e, 'Complemento')].filter(Boolean).join(' ')).join('; ');
    throw new Error(`ADN (HTTP ${status}): ${msg || situacao || 'erro no serviço'}`);
  }
  return {
    status: situacao,
    docs: lote.map((d) => ({
      nsu: String(campo(d, 'NSU') ?? ''),
      chave: String(campo(d, 'ChaveAcesso') ?? ''),
      tipo: String(campo(d, 'TipoDocumento') ?? ''),
      tipoEvento: String(campo(d, 'TipoEvento') ?? ''),
      xml: descompactar(campo(d, 'ArquivoXml')),
    })),
  };
}

/** Um lote a partir do NSU */
export async function consultarAdn(c: Certificado, cnpj: string, nsu: bigint): Promise<LoteAdn> {
  const url = new URL(`${URL_ADN}${nsu}?lote=true&cnpjConsulta=${cnpj}`);
  const { status, corpo } = await new Promise<{ status: number; corpo: string }>((resolve, reject) => {
    const req = https.request(
      { host: url.hostname, path: url.pathname + url.search, method: 'GET', key: c.key, cert: c.cert, ca: CA, minVersion: 'TLSv1.2', timeout: 25_000, headers: { Accept: 'application/json' } },
      (res) => {
        let b = '';
        res.setEncoding('utf8');
        res.on('data', (d) => (b += d));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, corpo: b }));
      },
    );
    req.on('timeout', () => req.destroy(new Error('O ADN não respondeu a tempo.')));
    req.on('error', (e) => reject(new Error(`Falha ao falar com o ADN da NFS-e: ${e.message}`)));
    req.end();
  });
  if (status === 429 || status >= 500) throw new Error(`O ADN da NFS-e está ocupado ou fora do ar (HTTP ${status}). Tente de novo em alguns minutos.`);
  return interpretarAdn(status, corpo);
}

const tag = (xml: string, nome: string) => (xml.match(new RegExp(`<(?:\\w+:)?${nome}>([^<]*)</`)) ?? [])[1] ?? '';
const dataMysql = (v: string) => (/^\d{4}-\d{2}-\d{2}/.test(v) ? (v.length > 10 ? v.slice(0, 19).replace('T', ' ') : `${v} 00:00:00`) : null);

/** Colunas da linha de nfse_distribuicao */
export function linhaNfse(d: DocAdn) {
  const base = {
    nsu: d.nsu, chave: d.chave || null, tipo: d.tipo.slice(0, 30) || null, tipo_evento: d.tipoEvento.slice(0, 30) || null,
    numero: null as number | null, emitente_cnpj: null as string | null, emitente_nome: null as string | null, tomador_cnpj: null as string | null,
    valor: null as number | null, data_documento: dataMysql(tag(d.xml, 'dhEmi') || tag(d.xml, 'dhProc') || tag(d.xml, 'dhEvento')), xml: d.xml,
  };
  if (!/NFSE/i.test(d.tipo)) return base;
  try {
    const n = lerNfse(d.xml);
    return {
      ...base, chave: n.chave, numero: n.numero_nf || null, emitente_cnpj: n.emitente.doc.slice(0, 14) || null,
      emitente_nome: n.emitente.nome.slice(0, 160) || null, tomador_cnpj: n.destinatario_doc.slice(0, 14) || null, valor: n.totais.valor_total,
    };
  } catch {
    return base; // NFS-e fora do padrão esperado: guarda o XML mesmo assim
  }
}
