import { Router } from 'express';
import type { PoolConnection, ResultSetHeader } from 'mysql2/promise';
import { texto } from './campos.js';
import { masterPool as pool, transacao } from './db.js';
import { empresaDa, grupoDa } from './empresa.js';
import { aplicarNoSaldo, conferirVariante, custoMedio, Invalido, validarMovimento, type Movimento } from './estoque.js';
import { dataIso, falha, idOuNull, rota } from './http.js';
import type { SessionData } from './session.js';

/**
 * Movimento de estoque sem lote nem localização na tela: o servidor escolhe os dois. O saldo, a trava de saldo negativo e
 * o custo médio são do Pro (server/estoque.ts, sincronizado), e o movimento aparece igual no erp-estoque.
 * Nada é alterado nem apagado: o lançamento errado é estornado por um movimento contrário.
 */

/** Estorno: referencia_tipo + referencia_id do movimento original */
const ESTORNO = 'est_estorno';
/** Tipo do lançamento → tipo do estorno dele */
const CONTRARIO: Partial<Record<Movimento['tipo'], Movimento['tipo']>> = {
  entrada: 'saida', saida: 'entrada', perda: 'entrada', ajuste_positivo: 'ajuste_negativo', ajuste_negativo: 'ajuste_positivo',
};
const ENTRA = ['entrada', 'ajuste_positivo'];
const casas = (v: number, c: number) => Math.round(v * 10 ** c) / 10 ** c;

/** Erro de validação do Pro → 400; o Lite não mostra localização */
const doPro = (e: unknown): never => {
  if (e instanceof Invalido) falha(e.message.replace(/ na localização \d+/, ''));
  throw e;
};

/** Primeiro local físico da empresa; a nova ganha o "GERAL" */
export async function localFisico(c: PoolConnection, empresa: number): Promise<number> {
  const [[l]]: any = await c.query("SELECT id FROM cad_produtos_localizacoes WHERE empresa_id = ? AND ativo = 1 AND tipo NOT IN ('virtual', 'terceiros') ORDER BY id LIMIT 1", [empresa]);
  if (l) return l.id;
  const [r] = await c.query<ResultSetHeader>(
    `INSERT INTO cad_produtos_localizacoes (empresa_id, codigo, descricao, tipo, ativo) VALUES (?, 'GERAL', 'Estoque geral', 'armazem', 1)
     ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id), ativo = 1, tipo = 'armazem'`,
    [empresa],
  );
  return r.insertId;
}

/**
 * Onde lançar, na mesma ordem da baixa da venda do Pro: o saldo do produto com mais quantidade na filial; sem saldo, o
 * primeiro lote do produto (ou o lote "0", criado aqui) no primeiro local físico.
 * O produto tem de estar travado pela transação: é o que impede dois lotes "0".
 */
async function loteELocal(c: PoolConnection, empresa: number, grupo: number, produto: any, variante: number | null): Promise<{ lote: number; local: number }> {
  const [[s]]: any = await c.query(
    `SELECT s.lote_id, s.localizacao_id FROM est_estoque_saldo s
       JOIN cad_produtos_lotes l ON l.id = s.lote_id
       JOIN cad_produtos_localizacoes lc ON lc.id = s.localizacao_id
      WHERE l.produto_id = ? AND COALESCE(l.variante_id, 0) = ? AND lc.empresa_id = ? AND lc.tipo NOT IN ('virtual', 'terceiros')
      ORDER BY s.quantidade - s.reservado DESC, s.id LIMIT 1`,
    [produto.id, variante ?? 0, empresa],
  );
  if (s) return { lote: s.lote_id, local: s.localizacao_id };

  const local = await localFisico(c, empresa);
  const [[lt]]: any = await c.query('SELECT id FROM cad_produtos_lotes WHERE grupo_id = ? AND produto_id = ? AND COALESCE(variante_id, 0) = ? AND ativo = 1 ORDER BY id LIMIT 1', [grupo, produto.id, variante ?? 0]);
  if (lt) return { lote: lt.id, local };
  const [r] = await c.query<ResultSetHeader>('INSERT INTO cad_produtos_lotes SET ?', [
    // O custo do cadastro é o ponto de partida do custo médio
    { grupo_id: grupo, codigo: String(produto.sku).slice(0, 100), numero_lote: '0', produto_id: produto.id, variante_id: variante, preco_custo: produto.preco_custo },
  ]);
  return { lote: r.insertId, local };
}

async function saldoNaEmpresa(c: PoolConnection, empresa: number, produto: number, variante: number | null): Promise<number> {
  const [l]: any = await c.query(
    `SELECT s.quantidade FROM est_estoque_saldo s
       JOIN cad_produtos_lotes l ON l.id = s.lote_id
       JOIN cad_produtos_localizacoes lc ON lc.id = s.localizacao_id
      WHERE l.produto_id = ? AND COALESCE(l.variante_id, 0) = ? AND lc.empresa_id = ? AND lc.tipo <> 'virtual' FOR UPDATE`,
    [produto, variante ?? 0, empresa],
  );
  return casas(l.reduce((t: number, x: any) => t + Number(x.quantidade), 0), 4);
}

/** Aplica no saldo, calcula o custo médio e grava o movimento. `estornaEntrada`: tira do médio o custo que a entrada tinha posto */
async function lancar(c: PoolConnection, s: SessionData, m: Movimento, estornaEntrada = false): Promise<number> {
  const empresa = empresaDa(s);
  const bd = s.dbConfig!.database;
  const depois = await custoMedio(c, bd, empresa, m);
  await aplicarNoSaldo(c, bd, [{ m, sinal: 1 }]);
  const v = await depois();
  if (estornaEntrada && v.custo_medio !== null && Number(m.custo_unitario) > 0) {
    const saldo = await saldoNaEmpresa(c, empresa, m.produto_id, m.variante_id);
    const medio = saldo > 0 ? casas(((saldo + m.quantidade) * v.custo_medio - m.quantidade * Number(m.custo_unitario)) / saldo, 6) : 0;
    if (medio > 0) {
      v.custo_medio = medio;
      v.estoque_valor = casas(saldo * medio, 2);
      await c.query('UPDATE cad_produtos_lotes SET preco_custo = ? WHERE id = ?', [medio, m.lote_id]);
    }
  }
  const [r] = await c.query<ResultSetHeader>('INSERT INTO est_estoque_movimentacoes SET ?, date_insert = NOW()', [
    {
      empresa_id: empresa, tipo: m.tipo, lote_id: m.lote_id, localizacao_orig_id: m.localizacao_orig_id, localizacao_dest_id: m.localizacao_dest_id,
      quantidade: m.quantidade, custo_unitario: m.custo_unitario, ...v, referencia_tipo: m.referencia_tipo, referencia_id: m.referencia_id,
      produto_id: m.produto_id, variante_id: m.variante_id, usuario: String(s.userName || 'Sistema').slice(0, 100), observacao: m.observacao,
    },
  ]);
  return r.insertId;
}

export function createMovimentosRouter() {
  const r = Router();

  /** Itens que têm estoque (produto ou variação), por nome, SKU ou código de barras */
  r.get('/estoque/itens', rota(async (req, _res, s) => {
    const palavras = String(req.query.q ?? '').trim().slice(0, 100).split(/\s+/).filter(Boolean).slice(0, 6);
    if (!palavras.length) return [];
    const [l]: any = await pool.query(
      `SELECT p.id AS produto_id, v.id AS variante_id, CONCAT(p.nome, IFNULL(CONCAT(' — ', v.nome_adicional), '')) AS nome, COALESCE(v.sku_variante, p.sku) AS sku,
              IF(v.id IS NULL, p.codigo_barras, v.codigo_barras) AS codigo_barras, u.sigla AS unidade,
              (SELECT COALESCE(SUM(sl.quantidade), 0) FROM est_estoque_saldo sl JOIN cad_produtos_lotes lt ON lt.id = sl.lote_id
                 JOIN cad_produtos_localizacoes lc ON lc.id = sl.localizacao_id
                WHERE lt.produto_id = p.id AND COALESCE(lt.variante_id, 0) = COALESCE(v.id, 0) AND lc.empresa_id = ? AND lc.tipo <> 'virtual') AS saldo
         FROM cad_produtos p
         LEFT JOIN cad_produtos_variantes v ON v.produto_id = p.id AND v.ativo = 1 AND p.tipo_produto LIKE 'variacao%'
         LEFT JOIN cad_produtos_unidades_medida u ON u.id = p.unidade_id
        WHERE p.grupo_id = ? AND p.ativo = 1 AND p.servico = 0 AND p.tipo_produto <> 'composto' AND (p.tipo_produto NOT LIKE 'variacao%' OR v.id IS NOT NULL)
          ${palavras.map(() => "AND CONCAT_WS(' ', p.nome, v.nome_adicional, p.sku, v.sku_variante, IF(v.id IS NULL, p.codigo_barras, v.codigo_barras)) LIKE ?").join(' ')}
        ORDER BY p.nome, v.id LIMIT 30`,
      [empresaDa(s), grupoDa(s), ...palavras.map((x) => `%${x.replace(/[\\%_]/g, '\\$&')}%`)],
    );
    return l.map((x: any) => ({ ...x, saldo: Number(x.saldo) }));
  }));

  r.get('/movimentos', rota(async (req, _res, s) => {
    const de = dataIso(req.query.de, 'Data inicial');
    const ate = dataIso(req.query.ate, 'Data final');
    // ponytail: o saldo é somado sobre todos os movimentos da empresa, como no erp-estoque; gravar no movimento se ficar lento
    const [l]: any = await pool.query(
      `SELECT m.id, DATE_FORMAT(m.date_insert, '%Y-%m-%d %H:%i') AS data_hora, m.tipo, m.quantidade, m.custo_unitario, m.custo_medio, m.saldo, m.usuario, m.observacao,
              m.referencia_tipo, CONCAT(p.nome, IFNULL(CONCAT(' — ', v.nome_adicional), '')) AS produto, COALESCE(v.sku_variante, p.sku) AS sku, u.sigla AS unidade,
              EXISTS(SELECT 1 FROM est_estoque_movimentacoes e WHERE e.empresa_id = m.empresa_id AND e.referencia_tipo = ? AND e.referencia_id = m.id) AS estornado
         FROM (SELECT x.*, SUM(CASE WHEN x.tipo IN ('entrada', 'ajuste_positivo', 'producao_entrada') THEN x.quantidade
                                    WHEN x.tipo IN ('saida', 'ajuste_negativo', 'perda', 'producao_saida') THEN -x.quantidade ELSE 0 END)
                            OVER (PARTITION BY x.produto_id, COALESCE(x.variante_id, 0) ORDER BY x.id) AS saldo
                 FROM est_estoque_movimentacoes x WHERE x.empresa_id = ?) m
         LEFT JOIN cad_produtos p ON p.id = m.produto_id
         LEFT JOIN cad_produtos_variantes v ON v.id = m.variante_id
         LEFT JOIN cad_produtos_unidades_medida u ON u.id = p.unidade_id
        WHERE m.date_insert >= ? AND m.date_insert < DATE_ADD(?, INTERVAL 1 DAY)
        ORDER BY m.id DESC`,
      [ESTORNO, empresaDa(s), de, ate],
    );
    return l.map(({ referencia_tipo, ...m }: any) => ({
      ...m,
      estornado: !!Number(m.estornado),
      // Só o lançado à mão: o de nota de venda ou de entrada se desfaz na própria nota
      estornavel: !referencia_tipo && !Number(m.estornado) && m.tipo in CONTRARIO,
      origem: referencia_tipo === ESTORNO ? 'Estorno' : referencia_tipo === 'nfe_documento' ? 'Nota de venda' : referencia_tipo === 'com_entrada' ? 'Nota de entrada' : referencia_tipo ? 'Outro módulo' : 'Manual',
    }));
  }));

  /** tipo: entrada, saida, perda ou contagem (quantidade = o que foi contado; grava o ajuste da diferença) */
  r.post('/movimentos', rota(async (req, _res, s) => {
    const b = req.body ?? {};
    if (!['entrada', 'saida', 'perda', 'contagem'].includes(b.tipo)) falha('Informe o tipo do movimento.');
    const produtoId = idOuNull(b.produto_id) ?? falha('Escolha o produto.');
    const variante = idOuNull(b.variante_id);
    const informada = b.quantidade === '' || b.quantidade == null ? NaN : casas(Number(b.quantidade), 4);
    if (!Number.isFinite(informada) || informada < 0 || informada >= 1e10 || (b.tipo !== 'contagem' && informada === 0)) falha('Informe a quantidade.');
    const custo = b.tipo === 'entrada' && b.custo_unitario !== '' && b.custo_unitario != null ? Number(b.custo_unitario) : null;
    if (custo !== null && (!Number.isFinite(custo) || custo < 0 || custo >= 1e10)) falha('Custo inválido.');
    const observacao = texto(b.observacao, 'Observação', 500);
    const empresa = empresaDa(s);
    const grupo = grupoDa(s);
    const bd = s.dbConfig!.database;

    const id = await transacao(async (c) => {
      const [[p]]: any = await c.query('SELECT id, sku, servico, tipo_produto, preco_custo FROM cad_produtos WHERE id = ? AND grupo_id = ? AND ativo = 1 FOR UPDATE', [produtoId, grupo]);
      if (!p) falha('Produto não encontrado.', 404);
      if (Number(p.servico)) falha('Serviço não tem estoque.');
      if (p.tipo_produto === 'composto') falha('Produto composto não tem estoque próprio: movimente os componentes.');
      await conferirVariante(c, bd, p.id, variante);

      let tipo: Movimento['tipo'] = b.tipo;
      let quantidade = informada;
      if (b.tipo === 'contagem') {
        const diferenca = casas(informada - (await saldoNaEmpresa(c, empresa, p.id, variante)), 4);
        if (!diferenca) falha('A contagem é igual ao saldo atual: nada a ajustar.');
        tipo = diferenca > 0 ? 'ajuste_positivo' : 'ajuste_negativo';
        quantidade = Math.abs(diferenca);
      }
      const { lote, local } = await loteELocal(c, empresa, grupo, p, variante);
      const m = await validarMovimento(c, bd, { tipo, lote_id: lote, localizacao_orig_id: local, localizacao_dest_id: local, quantidade, custo_unitario: custo || null, observacao }, grupo, empresa);
      return lancar(c, s, m);
    }).catch(doPro);
    return { id };
  }));

  r.post('/movimentos/:id/estornar', rota(async (req, _res, s) => {
    const original = idOuNull(req.params.id) ?? falha('Movimento inválido.');
    const id = await transacao(async (c) => {
      const [[m]]: any = await c.query('SELECT * FROM est_estoque_movimentacoes WHERE id = ? AND empresa_id = ? FOR UPDATE', [original, empresaDa(s)]);
      if (!m) falha('Movimento não encontrado.', 404);
      const tipo = CONTRARIO[m.tipo as Movimento['tipo']];
      if (!tipo || m.referencia_tipo) falha('Só o movimento lançado à mão pode ser estornado aqui.');
      const [[ja]]: any = await c.query('SELECT 1 FROM est_estoque_movimentacoes WHERE empresa_id = ? AND referencia_tipo = ? AND referencia_id = ? LIMIT 1', [empresaDa(s), ESTORNO, original]);
      if (ja) falha('Este movimento já foi estornado.', 409);
      const local = m.localizacao_dest_id ?? m.localizacao_orig_id;
      const entra = ENTRA.includes(tipo!);
      return lancar(
        c, s,
        {
          tipo: tipo!, lote_id: m.lote_id, localizacao_orig_id: entra ? null : local, localizacao_dest_id: entra ? local : null, quantidade: Number(m.quantidade),
          custo_unitario: m.custo_unitario === null ? null : Number(m.custo_unitario), referencia_tipo: ESTORNO, referencia_id: original,
          observacao: `Estorno do movimento ${original}`, produto_id: m.produto_id, variante_id: m.variante_id,
        },
        !entra,
      );
    }).catch(doPro);
    return { id };
  }));

  return r;
}
