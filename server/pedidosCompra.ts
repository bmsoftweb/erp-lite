import { Router } from 'express';
import type { PoolConnection } from 'mysql2/promise';
import { hojeSql, inserirNumerado, masterPool as pool, transacao } from './db.js';
import { empresaDa, grupoDa } from './empresa.js';
import { dataIso, falha, idOuNull, rota } from './http.js';
import { totais, totalItem } from '../lib/totais.js';

/**
 * Pedido de compra (com_pedidos), da filial. Fase 1: rascunho → aprovado (direto, sem alçada) → enviado →
 * parcial/recebido (pelas entradas lançadas), mais encerrado (saldo abandonado, com motivo) e cancelado.
 * Só o rascunho se altera; "Reabrir" volta aprovado/enviado a rascunho enquanto nenhuma nota estiver ligada.
 * Nunca é apagado. O número vai no xPed da nota do fornecedor e o item no nItemPed.
 */

/** Recebido do item = soma da quantidade_pedido das entradas lançadas (calculado, não gravado) */
export const RECEBIDO = `COALESCE((SELECT SUM(ei.quantidade_pedido) FROM com_entrada_itens ei JOIN com_entradas en ON en.id = ei.entrada_id
  WHERE ei.pedido_item_id = i.id AND en.status = 'lancada'), 0)`;

const FORNECEDOR = "COALESCE(NULLIF(f.nome_fantasia, ''), f.nome)";

const texto = (v: unknown, rotulo: string, max: number) => {
  const s = String(v ?? '').trim();
  if (s.length > max) falha(`${rotulo}: no máximo ${max} caracteres.`);
  return s || null;
};

/** Corpo da tela → cabeçalho, itens e parcelas, conferindo tudo contra o grupo/filial; totais recalculados aqui */
export async function lerPedido(c: PoolConnection, b: any, empresa: number, grupo: number) {
  const pessoa_id = idOuNull(b?.pessoa_id) ?? falha('Escolha o fornecedor.');
  const [[forn]]: any = await c.query('SELECT is_fornecedor FROM cad_pessoas WHERE id = ? AND grupo_id = ? AND date_delete IS NULL', [pessoa_id, grupo]);
  if (!forn) falha('Fornecedor não encontrado neste grupo.');
  if (!Number(forn.is_fornecedor)) falha('A pessoa escolhida não está marcada como fornecedor.');

  const mod = Number(b?.modalidade_frete ?? 9);
  if (![0, 1, 2, 3, 4, 9].includes(mod)) falha('Modalidade de frete inválida.');
  const transportadora_id = mod === 9 ? null : idOuNull(b?.transportadora_id);
  if (transportadora_id) {
    const [[t]]: any = await c.query('SELECT 1 FROM cad_pessoas WHERE id = ? AND grupo_id = ? AND date_delete IS NULL', [transportadora_id, grupo]);
    if (!t) falha('Transportadora não encontrada neste grupo.');
  }
  const comprador_id = idOuNull(b?.comprador_id);
  if (comprador_id) {
    const [[u]]: any = await c.query('SELECT 1 FROM sys_usuarios WHERE id = ? AND grupo_id = ?', [comprador_id, grupo]);
    if (!u) falha('Comprador não encontrado neste grupo.');
  }
  const condicao_pagamento_id = idOuNull(b?.condicao_pagamento_id);
  if (condicao_pagamento_id) {
    const [[cp]]: any = await c.query('SELECT 1 FROM com_condicoes_pagamento WHERE id = ? AND empresa_id = ?', [condicao_pagamento_id, empresa]);
    if (!cp) falha('Condição de pagamento inválida.');
  }

  const itens: any[] = Array.isArray(b?.itens) ? b.itens : [];
  if (!itens.length) falha('Inclua pelo menos um item.');
  if (itens.length > 990) falha('No máximo 990 itens por pedido (limite do nItemPed da NF-e).');
  const ids = [...new Set(itens.map((i) => idOuNull(i.produto_id) ?? falha('Item sem produto.')))];
  const [prods]: any = await c.query(
    `SELECT p.id, p.nome, p.ativo, COALESCE(um.sigla, 'UN') AS unidade FROM cad_produtos p
       LEFT JOIN cad_produtos_unidades_medida um ON um.id = p.unidade_id WHERE p.id IN (?) AND p.grupo_id = ?`,
    [ids, grupo],
  );
  if (prods.length !== ids.length) falha('Produto não encontrado neste grupo.');
  const [vars]: any = await c.query('SELECT id, produto_id, nome_adicional, ativo FROM cad_produtos_variantes WHERE produto_id IN (?)', [ids]);
  const [embs]: any = await c.query('SELECT id, produto_id, sigla, fator FROM cad_produtos_embalagens WHERE produto_id IN (?)', [ids]);

  const linhas = itens.map((i, n) => {
    const rot = `Item ${n + 1}`;
    const prod = prods.find((p: any) => p.id === Number(i.produto_id));
    if (prod.ativo !== null && !Number(prod.ativo)) falha(`${rot}: ${prod.nome} está inativo.`);
    const variante_id = idOuNull(i.variante_id);
    const v = variante_id ? vars.find((x: any) => x.id === variante_id && x.produto_id === prod.id) ?? falha(`${rot}: a variante não é deste produto.`) : null;
    if (!v && vars.some((x: any) => x.produto_id === prod.id && Number(x.ativo))) falha(`${rot}: escolha a variante de ${prod.nome}.`);
    const embalagem_id = idOuNull(i.embalagem_id);
    const e = embalagem_id ? embs.find((x: any) => x.id === embalagem_id && x.produto_id === prod.id) ?? falha(`${rot}: a embalagem não é deste produto.`) : null;
    const quantidade = Number(i.quantidade);
    const preco = Math.round(Number(i.preco_unitario) * 10000) / 10000;
    const desconto = Number(i.valor_desconto || 0);
    if (!(quantidade > 0) || quantidade >= 1e11) falha(`${rot}: quantidade deve ser maior que zero.`);
    if (!(preco >= 0) || preco >= 1e11) falha(`${rot}: preço inválido.`);
    const total = totalItem({ quantidade, preco_unitario: preco, valor_desconto: desconto });
    if (desconto < 0 || total < 0) falha(`${rot}: desconto maior que o valor do item.`);
    return {
      item: n + 1,
      produto_id: prod.id,
      variante_id,
      embalagem_id,
      codigo_fornecedor: texto(i.codigo_fornecedor, `${rot}: código do fornecedor`, 60),
      descricao: `${prod.nome}${v?.nome_adicional ? ` ${v.nome_adicional}` : ''}`.trim().slice(0, 120),
      // Sem embalagem, compra na unidade do produto (fator 1)
      unidade: String(e?.sigla || prod.unidade).trim().slice(0, 6) || 'UN',
      fator: e ? Number(e.fator) : 1,
      quantidade,
      preco_unitario: preco,
      valor_desconto: desconto,
      valor_total: total,
    };
  });

  const frete = Number(b?.valor_frete || 0);
  const outras = Number(b?.valor_outras || 0);
  if (!(frete >= 0) || !(outras >= 0)) falha('Frete e outras despesas não podem ser negativos.');
  const t = totais(linhas, frete);
  const valor_outras = Math.round(outras * 100) / 100;
  const valor_total = Math.round((t.valor_total + valor_outras) * 100) / 100;

  const parcelas: any[] = Array.isArray(b?.parcelas) ? b.parcelas : [];
  const soma = parcelas.reduce((s, p) => s + Math.round(Number(p.valor || 0) * 100), 0) / 100;
  const br = (v: number) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2 });
  if (parcelas.length && soma !== valor_total) falha(`A soma das parcelas (${br(soma)}) difere do total (${br(valor_total)}).`);
  const linhasParcelas = parcelas.map((p, n) => {
    if (!(Number(p.valor) > 0)) falha(`Parcela ${n + 1}: valor inválido.`);
    return { numero: n + 1, vencimento: dataIso(p.vencimento, `Parcela ${n + 1}`), forma_pagamento: String(p.forma_pagamento || 'Boleto').slice(0, 30), valor: Number(p.valor) };
  });

  const cabecalho = {
    pessoa_id,
    comprador_id,
    condicao_pagamento_id,
    previsao_entrega: b?.previsao_entrega ? dataIso(b.previsao_entrega, 'Previsão de entrega') : null,
    modalidade_frete: mod,
    transportadora_id,
    ...t,
    valor_outras,
    valor_total,
    observacoes: String(b?.observacoes ?? '').trim() || null,
    observacoes_fornecedor: String(b?.observacoes_fornecedor ?? '').trim() || null,
  };
  return { cabecalho, linhas, linhasParcelas };
}

/** Só no rascunho, e sem nota ligada (reabrir confere antes): troca itens e parcelas inteiros */
export async function gravarFilhos(c: PoolConnection, pedidoId: number, linhas: any[], parcelas: any[]) {
  await c.query('DELETE FROM com_pedido_itens WHERE pedido_id = ?', [pedidoId]);
  await c.query('DELETE FROM com_pedido_parcelas WHERE pedido_id = ?', [pedidoId]);
  for (const l of linhas) await c.query('INSERT INTO com_pedido_itens SET ?', [{ ...l, pedido_id: pedidoId }]);
  for (const p of parcelas) await c.query('INSERT INTO com_pedido_parcelas SET ?', [{ ...p, pedido_id: pedidoId }]);
}

/** Pedido da filial, travado até o fim da transação; `aceitos` = situações em que a ação vale */
async function pedidoEm(c: PoolConnection, id: unknown, empresa: number, aceitos: string[], acao: string) {
  const [[p]]: any = await c.query('SELECT * FROM com_pedidos WHERE id = ? AND empresa_id = ? FOR UPDATE', [id, empresa]);
  if (!p) falha('Pedido não encontrado.', 404);
  if (!aceitos.includes(p.status)) falha(`Pedido ${p.numero} está ${p.status}: não pode ${acao}.`, 409);
  return p;
}

/** Nota (não estornada nem recusada) com item ligado ao pedido: trava reabrir e cancelar */
async function semNota(c: PoolConnection, p: any, acao: string) {
  const [[e]]: any = await c.query(
    `SELECT en.numero FROM com_entrada_itens ei JOIN com_entradas en ON en.id = ei.entrada_id JOIN com_pedido_itens i ON i.id = ei.pedido_item_id
      WHERE i.pedido_id = ? AND en.status NOT IN ('estornada', 'recusada') LIMIT 1`,
    [p.id],
  );
  if (e) falha(`O pedido ${p.numero} está ligado à entrada ${e.numero}: não pode ${acao}.`, 409);
}

export function createPedidosRouter() {
  const r = Router();

  /** Listas da tela: condições ativas, compradores do grupo e a condição padrão da filial */
  r.get('/pedidos/apoio', rota(async (_req, _res, s) => {
    const [condicoes] = await pool.query('SELECT id, nome, prazos, forma_pagamento FROM com_condicoes_pagamento WHERE empresa_id = ? AND ativo = 1 ORDER BY nome', [empresaDa(s)]);
    const [compradores] = await pool.query("SELECT id, COALESCE(NULLIF(nome, ''), login) AS nome FROM sys_usuarios WHERE grupo_id = ? AND ativo = 1 ORDER BY nome", [grupoDa(s)]);
    const [[cfg]]: any = await pool.query('SELECT condicao_padrao_id FROM com_config WHERE empresa_id = ?', [empresaDa(s)]);
    return { condicoes, compradores, condicaoPadrao: cfg?.condicao_padrao_id ?? null, usuarioId: s.userId ?? null };
  }));

  r.get('/pedidos', rota(async (req, _res, s) => {
    const filtros: string[] = [];
    const args: unknown[] = [empresaDa(s)];
    if (req.query.de) (filtros.push('p.data_emissao >= ?'), args.push(dataIso(req.query.de, 'De')));
    if (req.query.ate) (filtros.push('p.data_emissao <= ?'), args.push(dataIso(req.query.ate, 'Até')));
    if (req.query.status) (filtros.push('p.status = ?'), args.push(String(req.query.status)));
    if (req.query.pessoa_id) (filtros.push('p.pessoa_id = ?'), args.push(idOuNull(req.query.pessoa_id)));
    const [linhas] = await pool.query(
      `SELECT p.id, p.numero, p.data_emissao, p.previsao_entrega, p.status, p.valor_total, p.motivo_encerramento,
              ${FORNECEDOR} AS fornecedor, f.cpf_cnpj, COALESCE(NULLIF(u.nome, ''), u.login) AS comprador, cp.nome AS condicao
         FROM com_pedidos p
         JOIN cad_pessoas f ON f.id = p.pessoa_id
         LEFT JOIN sys_usuarios u ON u.id = p.comprador_id
         LEFT JOIN com_condicoes_pagamento cp ON cp.id = p.condicao_pagamento_id
        WHERE p.empresa_id = ? ${filtros.map((f) => `AND ${f}`).join(' ')}
        ORDER BY p.numero DESC
        LIMIT 1000`,
      args,
    );
    return linhas;
  }));

  r.get('/pedidos/:id', rota(async (req, _res, s) => {
    const [[p]]: any = await pool.query(
      `SELECT p.*, ${FORNECEDOR} AS fornecedor, f.cpf_cnpj, COALESCE(NULLIF(t.nome_fantasia, ''), t.nome) AS transportadora
         FROM com_pedidos p JOIN cad_pessoas f ON f.id = p.pessoa_id LEFT JOIN cad_pessoas t ON t.id = p.transportadora_id
        WHERE p.id = ? AND p.empresa_id = ?`,
      [req.params.id, empresaDa(s)],
    );
    if (!p) falha('Pedido não encontrado.', 404);
    const [itens]: any = await pool.query(
      `SELECT i.*, pr.nome AS produto_nome, COALESCE(um.sigla, 'UN') AS unidade_produto, ${RECEBIDO} AS recebido
         FROM com_pedido_itens i JOIN cad_produtos pr ON pr.id = i.produto_id
         LEFT JOIN cad_produtos_unidades_medida um ON um.id = pr.unidade_id
        WHERE i.pedido_id = ? ORDER BY i.item`,
      [p.id],
    );
    // Variantes e embalagens de cada produto, para os selects da grade
    const ids = [...new Set(itens.map((i: any) => i.produto_id))];
    const [vars]: any = ids.length ? await pool.query('SELECT id, produto_id, nome_adicional FROM cad_produtos_variantes WHERE produto_id IN (?) ORDER BY nome_adicional', [ids]) : [[]];
    const [embs]: any = ids.length ? await pool.query('SELECT id, produto_id, sigla, fator FROM cad_produtos_embalagens WHERE produto_id IN (?) ORDER BY fator', [ids]) : [[]];
    const [parcelas] = await pool.query('SELECT numero, vencimento, forma_pagamento, valor FROM com_pedido_parcelas WHERE pedido_id = ? ORDER BY numero', [p.id]);
    return {
      ...p,
      itens: itens.map((i: any) => ({ ...i, variantes: vars.filter((v: any) => v.produto_id === i.produto_id), embalagens: embs.filter((e: any) => e.produto_id === i.produto_id) })),
      parcelas,
    };
  }));

  /** Dados da impressão: filial (comprador), fornecedor com endereço, itens, parcelas */
  r.get('/pedidos/:id/impressao', rota(async (req, _res, s) => {
    const [[p]]: any = await pool.query(
      `SELECT p.*, f.nome AS fornecedor, f.cpf_cnpj, f.ie, f.logradouro, f.numero AS end_numero, f.complemento, f.bairro, f.cidade_nome,
              f.cidade_uf, f.cep, f.fone_principal, COALESCE(NULLIF(f.email_principal, ''), f.email_nfe) AS email,
              COALESCE(NULLIF(t.nome_fantasia, ''), t.nome) AS transportadora, cp.nome AS condicao,
              COALESCE(NULLIF(u.nome, ''), u.login) AS comprador, u.email AS comprador_email,
              e.razao_social AS emit_razao, e.cnpj AS emit_cnpj, e.inscricao_estadual AS emit_ie, e.logradouro AS emit_logradouro,
              e.numero AS emit_numero, e.bairro AS emit_bairro, e.cidade AS emit_cidade, e.uf AS emit_uf, e.cep AS emit_cep,
              e.telefone AS emit_fone, e.email AS emit_email
         FROM com_pedidos p JOIN sys_empresas e ON e.id = p.empresa_id JOIN cad_pessoas f ON f.id = p.pessoa_id
         LEFT JOIN cad_pessoas t ON t.id = p.transportadora_id
         LEFT JOIN com_condicoes_pagamento cp ON cp.id = p.condicao_pagamento_id
         LEFT JOIN sys_usuarios u ON u.id = p.comprador_id
        WHERE p.id = ? AND p.empresa_id = ?`,
      [req.params.id, empresaDa(s)],
    );
    if (!p) falha('Pedido não encontrado.', 404);
    const [itens] = await pool.query('SELECT * FROM com_pedido_itens WHERE pedido_id = ? ORDER BY item', [p.id]);
    const [parcelas] = await pool.query('SELECT * FROM com_pedido_parcelas WHERE pedido_id = ? ORDER BY numero', [p.id]);
    return { ...p, itens, parcelas };
  }));

  r.post('/pedidos', rota(async (req, _res, s) => {
    const empresa = empresaDa(s);
    return transacao(async (c) => {
      const { cabecalho, linhas, linhasParcelas } = await lerPedido(c, req.body, empresa, grupoDa(s));
      const dados = { ...cabecalho, comprador_id: cabecalho.comprador_id ?? s.userId ?? null, data_emissao: await hojeSql(c), status: 'rascunho', usuario_id: s.userId ?? null };
      const p = await inserirNumerado(c, 'com_pedidos', dados, empresa);
      await gravarFilhos(c, p.id, linhas, linhasParcelas);
      return p;
    });
  }));

  r.put('/pedidos/:id', rota(async (req, _res, s) => {
    const empresa = empresaDa(s);
    await transacao(async (c) => {
      const p = await pedidoEm(c, req.params.id, empresa, ['rascunho'], 'ser alterado (use Reabrir)');
      const { cabecalho, linhas, linhasParcelas } = await lerPedido(c, req.body, empresa, grupoDa(s));
      await c.query('UPDATE com_pedidos SET ? WHERE id = ?', [cabecalho, p.id]);
      await gravarFilhos(c, p.id, linhas, linhasParcelas);
    });
  }));

  // Sem alçada na Fase 1: aprovar é direto
  r.post('/pedidos/:id/aprovar', rota(async (req, _res, s) => {
    await transacao(async (c) => {
      const p = await pedidoEm(c, req.params.id, empresaDa(s), ['rascunho'], 'ser aprovado');
      await c.query("UPDATE com_pedidos SET status = 'aprovado', aprovado_em = NOW() WHERE id = ?", [p.id]);
    });
  }));

  r.post('/pedidos/:id/reabrir', rota(async (req, _res, s) => {
    await transacao(async (c) => {
      const p = await pedidoEm(c, req.params.id, empresaDa(s), ['aprovado', 'enviado'], 'ser reaberto');
      await semNota(c, p, 'ser reaberto');
      await c.query("UPDATE com_pedidos SET status = 'rascunho', aprovado_em = NULL, enviado_em = NULL WHERE id = ?", [p.id]);
    });
  }));

  // O envio ao fornecedor é pelo PDF (impressão); aqui só fica registrado
  r.post('/pedidos/:id/enviar', rota(async (req, _res, s) => {
    await transacao(async (c) => {
      const p = await pedidoEm(c, req.params.id, empresaDa(s), ['aprovado'], 'ser marcado como enviado');
      await c.query("UPDATE com_pedidos SET status = 'enviado', enviado_em = NOW() WHERE id = ?", [p.id]);
    });
  }));

  // Saldo abandonado: só com parte recebida (sem nada recebido, é cancelar)
  r.post('/pedidos/:id/encerrar', rota(async (req, _res, s) => {
    const motivo = String(req.body?.motivo ?? '').trim();
    if (!motivo) falha('Informe o motivo do encerramento.');
    await transacao(async (c) => {
      const p = await pedidoEm(c, req.params.id, empresaDa(s), ['parcial'], 'ser encerrado');
      await c.query("UPDATE com_pedidos SET status = 'encerrado', encerrado_em = NOW(), motivo_encerramento = ? WHERE id = ?", [motivo.slice(0, 255), p.id]);
    });
  }));

  r.post('/pedidos/:id/cancelar', rota(async (req, _res, s) => {
    await transacao(async (c) => {
      const p = await pedidoEm(c, req.params.id, empresaDa(s), ['rascunho', 'aprovado', 'enviado'], 'ser cancelado');
      await semNota(c, p, 'ser cancelado');
      await c.query("UPDATE com_pedidos SET status = 'cancelado', cancelado_em = NOW() WHERE id = ?", [p.id]);
    });
  }));

  return r;
}
