import { Router } from 'express';
import { bancoAtual } from './banco.js';
import pool from './db.js';
import { empresaDa } from './empresa.js';
import { dataIso, falha, rota } from './http.js';
import { carregarPfx } from './certificado.js';
import { consultarLote, linhaCte, linhaNfe, type Certificado, type TipoDfe } from './dfe.js';
import { zipar } from './zip.js';
import { consultarAdn, linhaNfse } from './adn.js';

/**
 * Tela "Baixar XMLs": busca na SEFAZ (distribuição DF-e) as NF-e e os CT-e contra o CNPJ da filial e entrega os XMLs
 * (um a um ou num .zip). NF-e em nfe_distribuicao, a mesma do BM-NFe (ele faz a manifestação); CT-e em
 * cte_distribuicao. Posição da leitura e espera de 1 h depois de "nada novo" em com_dfe_controle.
 */

/** Certificado A1 da empresa (sys_empresas_certificados, gravado no BM-Master). Abrir o .pfx custa caro (RSA em JS puro): fica em memória por empresa até o BM-Master gravar outro */
const cache = new Map<string, { atualizadoEm: string; cert: Certificado }>();

async function certificadoDa(empresaId: number): Promise<Certificado> {
  const [[linha]]: any = await pool.query('SELECT arquivo, senha, atualizado_em FROM sys_empresas_certificados WHERE empresa_id = ? LIMIT 1', [empresaId]);
  if (!linha?.arquivo) throw new Error('Nenhum certificado digital cadastrado. Grave o arquivo .pfx em Configurações › Empresa.');
  const chave = `${bancoAtual()}:${empresaId}`;
  const emCache = cache.get(chave);
  if (emCache && emCache.atualizadoEm === String(linha.atualizado_em)) return emCache.cert;
  const { chavePrivadaPem, certificadoPem, cadeiaPem, info } = carregarPfx(Buffer.from(linha.arquivo), linha.senha ?? '');
  if (info.validoAte < new Date()) throw new Error(`O certificado digital venceu em ${info.validoAte.toLocaleDateString('pt-BR')}.`);
  // Com a cadeia: o ADN da NFS-e pede a cadeia ICP-Brasil completa no TLS
  const cert = { key: Buffer.from(chavePrivadaPem), cert: Buffer.from([certificadoPem, ...cadeiaPem].join('\n')) };
  cache.set(chave, { atualizadoEm: String(linha.atualizado_em), cert });
  return cert;
}

/** NF-e e CT-e vêm da SEFAZ; NFS-e do ADN (Padrão Nacional) */
type Tipo = TipoDfe | 'nfse';
const TABELA: Record<Tipo, string> = { nfe: 'nfe_distribuicao', cte: 'cte_distribuicao', nfse: 'nfse_distribuicao' };
/** A Vercel corta a função em 60 s: para em ~35 s e a tela chama de novo (pendente) */
const ORCAMENTO_MS = 35_000;
const nsuNum = (v: unknown) => BigInt(String(v ?? '0').replace(/\D/g, '') || '0');

const tipoDe = (v: unknown): Tipo => (v === 'nfe' || v === 'cte' || v === 'nfse' ? v : falha('Tipo inválido.', 404));

/** Grava a posição; `esperar` marca a próxima consulta para daqui a 1 h (regra da SEFAZ) */
async function gravarControle(empresa: number, tipo: Tipo, ultimo: string, max: string | null, status: string, esperar: boolean) {
  await pool.query(
    `INSERT INTO com_dfe_controle (empresa_id, tipo, ultimo_nsu, max_nsu, ultima_consulta_em, proxima_consulta_em, ultimo_status)
     VALUES (?, ?, ?, ?, NOW(), IF(?, NOW() + INTERVAL 1 HOUR, NULL), ?)
     ON DUPLICATE KEY UPDATE ultimo_nsu = VALUES(ultimo_nsu), max_nsu = VALUES(max_nsu), ultima_consulta_em = NOW(),
       proxima_consulta_em = VALUES(proxima_consulta_em), ultimo_status = VALUES(ultimo_status)`,
    [empresa, tipo, ultimo, max, esperar, status.slice(0, 255)],
  );
}

export function createXmlsRouter() {
  const r = Router();

  r.get('/xmls/:tipo', rota(async (req, _res, s) => {
    const tipo = tipoDe(req.params.tipo);
    const empresa = empresaDa(s);
    const de = dataIso(req.query.de, 'De');
    const ate = req.query.ate ? dataIso(req.query.ate, 'Até') : null;
    const [linhas] = await pool.query(
      tipo === 'nfe'
        ? `SELECT n.id, n.nsu, n.tipo, n.chave, n.emitente_nome, n.valor, DATE_FORMAT(n.data_documento, '%Y-%m-%d %H:%i') AS data_documento, n.manifestado,
                  (SELECT e.numero FROM com_entradas e WHERE e.empresa_id = n.empresa_id AND e.chave = n.chave LIMIT 1) AS entrada,
                  (SELECT e.id FROM com_entradas e WHERE e.empresa_id = n.empresa_id AND e.chave = n.chave LIMIT 1) AS entrada_id
             FROM nfe_distribuicao n WHERE n.empresa_id = ? AND n.data_documento >= ? AND (? IS NULL OR n.data_documento < ? + INTERVAL 1 DAY)
              -- o resumo some quando a nota completa da mesma chave já veio
              AND NOT (n.tipo = 'resNFe' AND EXISTS (SELECT 1 FROM nfe_distribuicao p WHERE p.empresa_id = n.empresa_id AND p.chave = n.chave AND p.tipo = 'procNFe'))
            ORDER BY n.data_documento DESC, n.id DESC`
        : tipo === 'nfse'
        ? `SELECT n.id, n.nsu, n.tipo, n.tipo_evento, n.chave, n.numero, n.emitente_cnpj, n.emitente_nome, n.tomador_cnpj, n.valor,
                  DATE_FORMAT(n.data_documento, '%Y-%m-%d %H:%i') AS data_documento,
                  (SELECT e.numero FROM com_entradas e WHERE e.empresa_id = n.empresa_id AND e.chave = n.chave LIMIT 1) AS entrada,
                  (SELECT e.id FROM com_entradas e WHERE e.empresa_id = n.empresa_id AND e.chave = n.chave LIMIT 1) AS entrada_id
             FROM nfse_distribuicao n WHERE n.empresa_id = ? AND n.data_documento >= ? AND (? IS NULL OR n.data_documento < ? + INTERVAL 1 DAY)
            ORDER BY n.data_documento DESC, n.id DESC`
        : `SELECT id, nsu, tipo, chave, numero, serie, emitente_cnpj, emitente_nome, tomador_cnpj, valor,
                  DATE_FORMAT(data_documento, '%Y-%m-%d %H:%i') AS data_documento
             FROM cte_distribuicao WHERE empresa_id = ? AND data_documento >= ? AND (? IS NULL OR data_documento < ? + INTERVAL 1 DAY)
            ORDER BY data_documento DESC, id DESC`,
      [empresa, de, ate, ate],
    );
    const [[controle]]: any = await pool.query(
      `SELECT ultimo_nsu, max_nsu, DATE_FORMAT(ultima_consulta_em, '%d/%m/%Y %H:%i') AS ultima_consulta_em, ultimo_status,
              IF(proxima_consulta_em > NOW(), DATE_FORMAT(proxima_consulta_em, '%H:%i'), NULL) AS proxima_consulta_em
         FROM com_dfe_controle WHERE empresa_id = ? AND tipo = ?`,
      [empresa, tipo],
    );
    const [[emp]]: any = await pool.query('SELECT cnpj FROM sys_empresas WHERE id = ?', [empresa]);
    return { linhas, controle: controle ?? null, cnpj: emp?.cnpj ?? '' };
  }));

  /** Um trecho da leitura (até ~35 s); `pendente` = ainda há documentos, a tela chama de novo */
  r.post('/xmls/:tipo/buscar', rota(async (req, _res, s) => {
    const tipo = tipoDe(req.params.tipo);
    const empresa = empresaDa(s);
    const [[ctl]]: any = await pool.query(
      "SELECT ultimo_nsu, IF(proxima_consulta_em > NOW(), DATE_FORMAT(proxima_consulta_em, '%H:%i'), NULL) AS espera FROM com_dfe_controle WHERE empresa_id = ? AND tipo = ?",
      [empresa, tipo],
    );
    if (ctl?.espera) falha(`A SEFAZ só aceita nova consulta às ${ctl.espera} (1 h depois da última sem documento novo).`, 429, 'espera');

    let nsu = nsuNum(ctl?.ultimo_nsu);
    if (tipo === 'nfe') {
      // O BM-NFe também baixa para nfe_distribuicao: continua de onde o mais adiantado parou e respeita a espera dele
      const [[mx]]: any = await pool.query('SELECT MAX(CAST(nsu AS UNSIGNED)) AS nsu FROM nfe_distribuicao WHERE empresa_id = ?', [empresa]);
      if (nsuNum(mx?.nsu) > nsu) nsu = nsuNum(mx.nsu);
      const [[log]]: any = await pool
        .query(
          `SELECT DATE_FORMAT(criado_em + INTERVAL 1 HOUR, '%H:%i') AS espera FROM nfe_log
            WHERE empresa_id = ? AND operacao = 'distribuicaoDFe' AND codigo_status IN (137, 656) AND criado_em > NOW() - INTERVAL 1 HOUR
            ORDER BY id DESC LIMIT 1`,
          [empresa],
        )
        .catch(() => [[]] as any); // sem o log do BM-NFe, segue
      if (log?.espera) falha(`O emissor de NF-e consultou a SEFAZ há pouco sem documento novo: nova consulta às ${log.espera}.`, 429, 'espera');
    }

    const [[emp]]: any = await pool.query('SELECT cnpj, uf FROM sys_empresas WHERE id = ?', [empresa]);
    const cnpj = String(emp?.cnpj ?? '').replace(/\D/g, '');
    if (cnpj.length !== 14) falha('A empresa está sem CNPJ no cadastro.');
    if (tipo !== 'nfse' && !emp.uf) falha('A empresa está sem UF: preencha em Configurações › Empresa.');
    const cert = await certificadoDa(empresa).catch((e) => falha(e.message));

    const inicio = Date.now();
    let novos = 0;
    if (tipo === 'nfse') {
      // ADN: sem a espera de 1 h da SEFAZ. Pede a partir do último NSU gravado; o repetido cai na chave única (empresa_id, nsu)
      for (;;) {
        const lote = await consultarAdn(cert, cnpj, nsu).catch((e) => falha(e.message, 502));
        let maior = nsu;
        for (const d of lote.docs) {
          const l = linhaNfse(d);
          if (nsuNum(l.nsu) > maior) maior = nsuNum(l.nsu);
          const [res]: any = await pool.query('INSERT INTO nfse_distribuicao SET ? ON DUPLICATE KEY UPDATE xml = VALUES(xml)', [{ empresa_id: empresa, ...l }]);
          if (res.affectedRows === 1) novos++;
        }
        const acabou = maior <= nsu || lote.docs.length < 50;
        nsu = maior;
        await gravarControle(empresa, tipo, nsu.toString(), null, lote.status || 'OK', false);
        if (acabou) return { novos, pendente: false, mensagem: novos ? '' : 'Nenhuma NFS-e nova no ADN.' };
        if (Date.now() - inicio > ORCAMENTO_MS) return { novos, pendente: true, mensagem: '' };
      }
    }
    for (;;) {
      const ult = nsu.toString().padStart(15, '0');
      const lote = await consultarLote(tipo, cert, emp.uf, cnpj, ult).catch((e) => falha(e.message, 502));
      const status = `${lote.cStat} ${lote.xMotivo}`;
      if (lote.cStat === '137') {
        await gravarControle(empresa, tipo, lote.ultNSU, lote.maxNSU, status, true);
        return { novos, pendente: false, mensagem: novos ? '' : 'Nenhum documento novo na SEFAZ.' };
      }
      if (lote.cStat !== '138') {
        await gravarControle(empresa, tipo, ult, null, status, lote.cStat === '656');
        falha(`SEFAZ: ${status}`, 502);
      }
      for (const d of lote.docs) {
        const l = tipo === 'nfe' ? linhaNfe(d) : linhaCte(d);
        const [res]: any = await pool.query(`INSERT INTO ${TABELA[tipo]} SET ? ON DUPLICATE KEY UPDATE xml = VALUES(xml)`, [{ empresa_id: empresa, ...l }]);
        if (res.affectedRows === 1) novos++;
      }
      nsu = nsuNum(lote.ultNSU);
      // Chegou ao fim (ultNSU = maxNSU): a SEFAZ também pede 1 h até a próxima consulta
      const acabou = nsu >= nsuNum(lote.maxNSU);
      await gravarControle(empresa, tipo, lote.ultNSU, lote.maxNSU, status, acabou);
      if (acabou) return { novos, pendente: false, mensagem: '' };
      if (Date.now() - inicio > ORCAMENTO_MS) return { novos, pendente: true, mensagem: '' };
    }
  }));

  /** Nome do arquivo: chave + o que ele é (nota, resumo, evento) */
  const nomeArquivo = (tipo: Tipo, d: any) => {
    const t = String(d.tipo ?? '');
    const sufixo = /^(procNFe|procCTe|NFSE)$/.test(t) ? '' : t.startsWith('res') && !t.includes('Evento') ? '-resumo' : `-evento-${d.nsu}`;
    return `${d.chave || `${tipo}-${d.nsu}`}${sufixo}.xml`;
  };

  r.get('/xmls/:tipo/:id/xml', rota(async (req, res, s) => {
    const tipo = tipoDe(req.params.tipo);
    const [[d]]: any = await pool.query(`SELECT nsu, tipo, chave, xml FROM ${TABELA[tipo]} WHERE id = ? AND empresa_id = ?`, [req.params.id, empresaDa(s)]);
    if (!d) falha('Documento não encontrado.', 404);
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${nomeArquivo(tipo, d)}"`);
    res.send(d.xml);
  }));

  /** Vários de uma vez num .zip: os ids marcados na tela */
  r.post('/xmls/:tipo/zip', rota(async (req, res, s) => {
    const tipo = tipoDe(req.params.tipo);
    const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter((n: number) => Number.isInteger(n) && n > 0);
    if (!ids.length) falha('Marque os documentos.');
    if (ids.length > 5000) falha('No máximo 5.000 documentos por arquivo.');
    const [docs]: any = await pool.query(`SELECT nsu, tipo, chave, xml FROM ${TABELA[tipo]} WHERE empresa_id = ? AND id IN (?)`, [empresaDa(s), ids]);
    res.setHeader('Content-Type', 'application/zip');
    res.send(zipar(docs.map((d: any) => ({ nome: nomeArquivo(tipo, d), dados: Buffer.from(d.xml ?? '', 'utf8') }))));
  }));

  return r;
}
