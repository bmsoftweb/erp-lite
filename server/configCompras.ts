import { Router } from 'express';
import { masterPool as pool } from './db.js';
import { empresaDa } from './empresa.js';
import { falha, idOuNull, rota } from './http.js';

/** Configuração de compras da filial (com_config, uma linha por empresa; sem linha valem os padrões da tabela) */

export const PADRAO = { tolerancia_preco_pct: 0, tolerancia_quantidade_pct: 0, permite_entrada_sem_pedido: 1, localizacao_padrao_id: null, condicao_padrao_id: null, email_copia: null };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const pct = (v: unknown, rotulo: string) => {
  const n = Number(v || 0);
  if (!Number.isFinite(n) || n < 0 || n > 100) falha(`${rotulo}: entre 0 e 100%.`);
  return Math.round(n * 100) / 100;
};

/** Localizações físicas da filial: destino das entradas (fora a virtual e a de terceiros) */
export const SQL_LOCALIZACOES = "SELECT id, codigo, descricao FROM cad_produtos_localizacoes WHERE empresa_id = ? AND ativo = 1 AND tipo NOT IN ('virtual', 'terceiros') ORDER BY codigo";

export function createConfigRouter() {
  const r = Router();

  r.get('/config', rota(async (_req, _res, s) => {
    const e = empresaDa(s);
    const [[cfg]]: any = await pool.query('SELECT tolerancia_preco_pct, tolerancia_quantidade_pct, permite_entrada_sem_pedido, localizacao_padrao_id, condicao_padrao_id, email_copia FROM com_config WHERE empresa_id = ?', [e]);
    const [localizacoes] = await pool.query(SQL_LOCALIZACOES, [e]);
    const [condicoes] = await pool.query('SELECT id, nome FROM com_condicoes_pagamento WHERE empresa_id = ? AND ativo = 1 ORDER BY nome', [e]);
    return { config: cfg ?? PADRAO, localizacoes, condicoes };
  }));

  r.put('/config', rota(async (req, _res, s) => {
    const e = empresaDa(s);
    const b = req.body ?? {};
    const localizacao = idOuNull(b.localizacao_padrao_id);
    if (localizacao) {
      const [ok]: any = await pool.query(`${SQL_LOCALIZACOES.replace(' ORDER BY codigo', '')} AND id = ?`, [e, localizacao]);
      if (!ok.length) falha('Localização padrão: escolha uma localização física desta filial.');
    }
    const condicao = idOuNull(b.condicao_padrao_id);
    if (condicao) {
      const [ok]: any = await pool.query('SELECT 1 FROM com_condicoes_pagamento WHERE id = ? AND empresa_id = ?', [condicao, e]);
      if (!ok.length) falha('Condição padrão não encontrada nesta filial.');
    }
    const email = String(b.email_copia ?? '').trim();
    if (email.length > 160) falha('E-mail de cópia: no máximo 160 caracteres.');
    if (email && !email.split(/[;,]/).every((x) => EMAIL.test(x.trim()))) falha('E-mail de cópia inválido.');
    const cfg = {
      tolerancia_preco_pct: pct(b.tolerancia_preco_pct, 'Tolerância de preço'),
      tolerancia_quantidade_pct: pct(b.tolerancia_quantidade_pct, 'Tolerância de quantidade'),
      permite_entrada_sem_pedido: b.permite_entrada_sem_pedido === false || Number(b.permite_entrada_sem_pedido) === 0 ? 0 : 1,
      localizacao_padrao_id: localizacao,
      condicao_padrao_id: condicao,
      email_copia: email || null,
    };
    await pool.query('INSERT INTO com_config SET ? ON DUPLICATE KEY UPDATE ?', [{ ...cfg, empresa_id: e }, cfg]);
  }));

  return r;
}
