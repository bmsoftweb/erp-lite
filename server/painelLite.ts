import { Router } from 'express';
import { masterPool as pool, hojeSql } from './db.js';
import { empresaDa, grupoDa } from './empresa.js';
import { somarDias } from './datas.js';
import { rota } from './http.js';

/**
 * Painel: vendas e estoque (o financeiro é do erp-financ, GET /api/financ/painel).
 * Venda = faturada, por natureza de venda (CFOP 5.1xx/5.4xx, o ehVenda do lib/modelo.ts) ou serviço: remessa e devolução não contam.
 */
export function createPainelLiteRouter() {
  const r = Router();
  r.get('/painel', rota(async (_req, _res, s) => {
    const empresa = empresaDa(s);
    const hoje = await hojeSql(pool);
    const mes = `${hoje.slice(0, 7)}-01`;
    const mesAnterior = `${somarDias(mes, -1).slice(0, 7)}-01`;
    const [[vendas]]: any = await pool.query(
      `SELECT COALESCE(SUM(CASE WHEN v.data_emissao = ? THEN v.valor_total END), 0) AS hoje, COUNT(CASE WHEN v.data_emissao = ? THEN 1 END) AS qtd_hoje,
              COALESCE(SUM(CASE WHEN v.data_emissao >= ? THEN v.valor_total END), 0) AS mes, COUNT(CASE WHEN v.data_emissao >= ? THEN 1 END) AS qtd_mes,
              COALESCE(SUM(CASE WHEN v.data_emissao < ? THEN v.valor_total END), 0) AS mes_anterior
         FROM ven_vendas v JOIN ven_naturezas_operacao n ON n.id = v.natureza_id
        WHERE v.empresa_id = ? AND v.status = 'faturada' AND v.data_emissao BETWEEN ? AND ? AND (n.documento = 'nfse' OR n.cfop_estadual REGEXP '^5[14]')`,
      [hoje, hoje, mes, mes, mes, empresa, mesAnterior, hoje],
    );
    const [[pendentes]]: any = await pool.query(
      `SELECT (SELECT COUNT(*) FROM ven_davs WHERE empresa_id = ? AND tipo = 'pedido' AND status IN ('aberto','parcial')) AS pedidos,
              (SELECT COUNT(*) FROM ven_vendas WHERE empresa_id = ? AND status IN ('aberta','rejeitada')) AS vendas`,
      [empresa, empresa],
    );
    // Uma linha por produto ou variação, como no Movimento
    const [[estoque]]: any = await pool.query(
      `SELECT COUNT(CASE WHEN COALESCE(x.qtd, 0) > 0 THEN 1 END) AS com_estoque, COUNT(CASE WHEN COALESCE(x.qtd, 0) <= 0 THEN 1 END) AS sem_estoque, COALESCE(ROUND(SUM(x.valor), 2), 0) AS valor
         FROM cad_produtos p
         LEFT JOIN cad_produtos_variantes v ON v.produto_id = p.id AND v.ativo = 1 AND p.tipo_produto LIKE 'variacao%'
         LEFT JOIN (SELECT l.produto_id, COALESCE(l.variante_id, 0) AS variante_id, SUM(s.quantidade) AS qtd, SUM(s.quantidade * COALESCE(l.preco_custo, 0)) AS valor
                      FROM est_estoque_saldo s JOIN cad_produtos_lotes l ON l.id = s.lote_id JOIN cad_produtos_localizacoes lc ON lc.id = s.localizacao_id
                     WHERE lc.empresa_id = ? AND lc.tipo <> 'virtual' GROUP BY l.produto_id, COALESCE(l.variante_id, 0)) x
                ON x.produto_id = p.id AND x.variante_id = COALESCE(v.id, 0)
        WHERE p.grupo_id = ? AND p.ativo = 1 AND p.servico = 0 AND p.tipo_produto <> 'composto' AND (p.tipo_produto NOT LIKE 'variacao%' OR v.id IS NOT NULL)`,
      [empresa, grupoDa(s)],
    );
    return { vendas: { ...vendas, pendentes }, estoque };
  }));
  return r;
}
