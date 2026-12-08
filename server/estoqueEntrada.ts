import { Router } from 'express';
import type { PoolConnection } from 'mysql2/promise';
import { transacao } from './db.js';
import { empresaDa, grupoDa } from './empresa.js';
import { falha, rota } from './http.js';
import { SQL_LOCALIZACOES } from './configCompras.js';
import { RECEBIDO } from './pedidosCompra.js';
import { gravarVinculo, loteDe, recalcular, regrasDa } from './entradas.js';
import { medioEntrada, medioEstorno } from '../lib/entrada.js';
import { situacaoPedido } from '../lib/pedido.js';
import type { SessionData } from './session.js';
import { cancelarTituloDaEntrada, tituloDaEntrada } from './financCompra.js';
import { localFisico } from './movimentos.js';

/**
 * Lançamento da entrada no estoque e estorno, cada um numa transação. Grava no formato do erp-estoque/erp-vendas
 * (est_estoque_movimentacoes + est_estoque_saldo por lote e localização), com custo_medio e estoque_valor por produto +
 * variante + filial (lotes e localizações não virtuais somados). referencia_tipo 'com_entrada', referencia_id = entrada.
 * Datas pelo NOW() do MySQL (sessão em -03:00).
 */

const REF = 'com_entrada';
const qtdBr = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 4 });
const NOME_DIV: Record<string, string> = { quantidade: 'quantidade', preco: 'preço', sem_pedido: 'sem pedido', produto: 'produto' };
/** Último preço do vínculo do fornecedor: líquido de desconto, por unidade da nota */
const precoCompra = (it: any) => Math.round(((Number(it.valor_produto) - Number(it.valor_desconto)) / Number(it.quantidade_xml)) * 10000) / 10000;

/** Pedidos ligados aos itens da entrada, travados */
async function pedidosDa(c: PoolConnection, entradaId: number) {
  const [ids]: any = await c.query(
    'SELECT DISTINCT i.pedido_id FROM com_entrada_itens ei JOIN com_pedido_itens i ON i.id = ei.pedido_item_id WHERE ei.entrada_id = ?',
    [entradaId],
  );
  if (!ids.length) return [];
  const [peds]: any = await c.query('SELECT id, numero, status, enviado_em FROM com_pedidos WHERE id IN (?) FOR UPDATE', [ids.map((x: any) => x.pedido_id)]);
  return peds as any[];
}

/** Situação dos pedidos depois de lançar/estornar: aprovado/enviado, parcial ou recebido */
async function atualizarPedidos(c: PoolConnection, peds: any[]) {
  for (const p of peds) {
    const [itens]: any = await c.query(`SELECT i.quantidade, ${RECEBIDO} AS recebido FROM com_pedido_itens i WHERE i.pedido_id = ?`, [p.id]);
    const novo = situacaoPedido(p.status, !!p.enviado_em, itens);
    if (novo !== p.status) await c.query('UPDATE com_pedidos SET status = ? WHERE id = ?', [novo, p.id]);
  }
}

/**
 * Saldo do produto na filial e o médio de agora, com o produto e as linhas de saldo travados: duas entradas (ou uma
 * venda) ao mesmo tempo não se atropelam. Médio = o do último movimento da filial com a coluna; sem nenhum, o
 * preco_custo do lote; sem ele, o custo desta nota.
 */
async function posicao(c: PoolConnection, empresa: number, produto: number, variante: number | null, lote: number, custo: number) {
  await c.query('SELECT id FROM cad_produtos WHERE id = ? FOR UPDATE', [produto]);
  const [saldos]: any = await c.query(
    `SELECT s.quantidade FROM est_estoque_saldo s
       JOIN cad_produtos_lotes l ON l.id = s.lote_id
       JOIN cad_produtos_localizacoes lc ON lc.id = s.localizacao_id
      WHERE l.produto_id = ? AND COALESCE(l.variante_id, 0) = ? AND lc.empresa_id = ? AND lc.tipo <> 'virtual'
      FOR UPDATE`,
    [produto, variante ?? 0, empresa],
  );
  const qtd = saldos.reduce((s: number, x: any) => s + Number(x.quantidade), 0);
  const [[mov]]: any = await c.query(
    `SELECT custo_medio FROM est_estoque_movimentacoes
      WHERE empresa_id = ? AND produto_id = ? AND COALESCE(variante_id, 0) = ? AND custo_medio IS NOT NULL
      ORDER BY id DESC LIMIT 1`,
    [empresa, produto, variante ?? 0],
  );
  if (mov) return { qtd, medio: Number(mov.custo_medio) };
  // Sem médio gravado: o preco_custo do lote com mais saldo na filial (o lote "0" recém-criado não tem), depois o de destino
  const [[l]]: any = await c.query(
    `SELECT l.preco_custo FROM cad_produtos_lotes l
       LEFT JOIN est_estoque_saldo s ON s.lote_id = l.id
       LEFT JOIN cad_produtos_localizacoes lc ON lc.id = s.localizacao_id AND lc.empresa_id = ? AND lc.tipo <> 'virtual'
      WHERE l.produto_id = ? AND COALESCE(l.variante_id, 0) = ? AND l.preco_custo > 0
      ORDER BY lc.id IS NOT NULL DESC, CASE WHEN lc.id IS NOT NULL THEN s.quantidade END DESC, l.id = ? DESC
      LIMIT 1`,
    [empresa, produto, variante ?? 0, lote],
  );
  return { qtd, medio: l ? Number(l.preco_custo) : custo };
}

async function mover(c: PoolConnection, x: {
  empresa: number; tipo: 'entrada' | 'saida'; lote: number; loc: number; q: number; custo: number; estoque_valor: number; custo_medio: number;
  entrada: number; produto: number; variante: number | null; usuario: string; obs: string;
}) {
  await c.query('INSERT INTO est_estoque_movimentacoes SET ?, date_insert = NOW()', [{
    empresa_id: x.empresa, tipo: x.tipo, lote_id: x.lote, localizacao_orig_id: x.tipo === 'saida' ? x.loc : null, localizacao_dest_id: x.tipo === 'entrada' ? x.loc : null,
    quantidade: x.q, custo_unitario: x.custo, estoque_valor: x.estoque_valor, custo_medio: x.custo_medio, referencia_tipo: REF, referencia_id: x.entrada,
    produto_id: x.produto, variante_id: x.variante, usuario: x.usuario, observacao: x.obs,
  }]);
  await c.query(
    `INSERT INTO est_estoque_saldo (lote_id, localizacao_id, quantidade, reservado, date_update) VALUES (?, ?, ?, 0, NOW())
     ON DUPLICATE KEY UPDATE quantidade = quantidade + VALUES(quantidade), date_update = NOW()`,
    [x.lote, x.loc, x.tipo === 'saida' ? -x.q : x.q],
  );
  // O lote mostra o custo médio novo (vendas e PDV gravam a saída com ele)
  await c.query('UPDATE cad_produtos_lotes SET preco_custo = ? WHERE id = ?', [x.custo_medio, x.lote]);
}

/**
 * Lança a entrada no estoque. Idempotente: já lançada não faz nada. Divergência fora da tolerância só com liberação de
 * admin/super (motivo obrigatório), registrada em com_aprovacoes na mesma transação.
 */
export async function lancarEntrada(c: PoolConnection, s: SessionData, id: unknown, motivoLiberacao: unknown) {
  const empresa = empresaDa(s);
  const grupo = grupoDa(s);
  const [[e]]: any = await c.query('SELECT * FROM com_entradas WHERE id = ? AND empresa_id = ? FOR UPDATE', [id, empresa]);
  if (!e) falha('Entrada não encontrada.', 404);
  if (e.status === 'lancada') return { numero: e.numero, ja_lancada: true };
  if (!['pendente', 'em_conferencia'].includes(e.status)) falha(`A entrada ${e.numero} está ${e.status}: não pode ser lançada.`, 409);
  if (!e.pessoa_id) falha('Cadastre o fornecedor da nota antes de lançar.');

  // Uso e consumo: o lançamento só fecha a nota (pedido, vínculo do fornecedor, parcelas), sem estoque
  const usoConsumo = e.finalidade === 'uso_consumo';
  const loc = usoConsumo ? e.localizacao_id : e.localizacao_id ?? (await regrasDa(c, empresa)).localizacao_padrao_id ?? (await localFisico(c, empresa));
  if (!usoConsumo) {
    const [fisica]: any = loc ? await c.query(`${SQL_LOCALIZACOES.replace(' ORDER BY codigo', '')} AND id = ?`, [empresa, loc]) : [[]];
    if (!fisica.length) falha('Escolha a localização de destino (física, desta filial): a filial não tem localização padrão nas Configurações.');
  }

  const peds = await pedidosDa(c, e.id);
  const fechado = peds.find((p) => !['aprovado', 'enviado', 'parcial'].includes(p.status));
  if (fechado) falha(`O pedido ${fechado.numero} está ${fechado.status}: tire o vínculo dos itens com ele antes de lançar.`, 409);

  // Divergências com o saldo de agora (outra entrada pode ter recebido o pedido depois da conferência)
  await recalcular(c, e.id, empresa);
  const [itens]: any = await c.query(
    `SELECT i.*, p.controla_lote, (SELECT COUNT(*) FROM cad_produtos_variantes v WHERE v.produto_id = i.produto_id AND v.ativo = 1) AS variantes
       FROM com_entrada_itens i LEFT JOIN cad_produtos p ON p.id = i.produto_id WHERE i.entrada_id = ? ORDER BY i.item`,
    [e.id],
  );
  for (const it of usoConsumo ? [] : itens) {
    if (!it.produto_id) falha(`Item ${it.item}: associe o produto antes de lançar.`);
    if (!it.variante_id && Number(it.variantes)) falha(`Item ${it.item}: escolha a variação.`);
    if (Number(it.controla_lote) && !it.lote_id && !it.lote_xml) falha(`Item ${it.item}: informe o lote.`);
  }
  const div = itens.filter((i: any) => i.divergencia);
  if (div.length) {
    const lista = div.map((i: any) => `item ${i.item} (${String(i.divergencia).split(',').map((d) => NOME_DIV[d] ?? d).join(', ')})`).join('; ');
    if (!['admin', 'super'].includes(s.role ?? '')) falha(`Divergência fora da tolerância: ${lista}. Só um administrador libera o lançamento.`, 403);
    const motivo = String(motivoLiberacao ?? '').trim();
    if (!motivo) falha(`Divergência fora da tolerância: ${lista}. Informe o motivo da liberação.`, 409, 'liberacao');
    await c.query('INSERT INTO com_aprovacoes SET ?', [{
      empresa_id: empresa, documento: 'entrada', documento_id: e.id, usuario_id: s.userId ?? null, decisao: 'aprovado', valor: e.valor_total,
      motivo: `${motivo} — ${lista}`.slice(0, 255),
    }]);
  }

  const usuario = (s.userName || 'Compras').slice(0, 100);
  for (const it of itens) {
    if (usoConsumo) {
      if (it.produto_id && it.codigo_fornecedor) await gravarVinculo(c, grupo, e.pessoa_id, it, { preco: precoCompra(it), data: e.data_entrada });
      continue;
    }
    const q = Number(it.quantidade_estoque);
    const custo = Number(it.custo_unitario);
    const variante = it.variante_id ?? null;
    // Sem controle de lote: lote "0" do produto; com lote: o digitado na conferência ou o do XML (cria se não existir)
    const comLote = Number(it.controla_lote) === 1;
    const lote = comLote && it.lote_id ? it.lote_id : await loteDe(c, grupo, {
      produto_id: it.produto_id, variante_id: variante, numero: comLote ? it.lote_xml : '0',
      validade: comLote ? it.validade_xml : null, fabricacao: comLote ? it.fabricacao_xml : null, fornecedor_id: e.pessoa_id,
      obs: `Criado pela entrada de nota ${e.numero}`,
    });
    const antes = await posicao(c, empresa, it.produto_id, variante, lote, custo);
    const m = medioEntrada(antes.qtd, antes.medio, q, custo);
    await mover(c, {
      empresa, tipo: 'entrada', lote, loc, q, custo, ...m, entrada: e.id, produto: it.produto_id, variante, usuario,
      obs: `Entrada ${e.numero} — NF ${e.numero_nf}/${e.serie} item ${it.item}`,
    });
    await c.query('UPDATE com_entrada_itens SET lote_id = ? WHERE id = ?', [lote, it.id]);
    if (it.codigo_fornecedor) {
      await gravarVinculo(c, grupo, e.pessoa_id, it, { preco: precoCompra(it), data: e.data_entrada });
    }
  }
  await c.query("UPDATE com_entradas SET status = 'lancada', localizacao_id = ?, lancada_em = NOW(), lancada_por = ? WHERE id = ?", [loc, s.userId ?? null, e.id]);
  await atualizarPedidos(c, peds);
  return { numero: e.numero };
}

/**
 * Estorno da entrada lançada: saída contrária (mesma referência), desfaz o custo médio, devolve o saldo ao pedido. Nada é
 * apagado. Se o estoque desta nota já saiu (o saldo do lote ficaria negativo), só com confirmação.
 */
export async function estornarEntrada(c: PoolConnection, s: SessionData, id: unknown, motivoEstorno: unknown, confirmado: boolean) {
  const empresa = empresaDa(s);
  const [[e]]: any = await c.query('SELECT * FROM com_entradas WHERE id = ? AND empresa_id = ? FOR UPDATE', [id, empresa]);
  if (!e) falha('Entrada não encontrada.', 404);
  if (e.status === 'estornada') return { numero: e.numero, ja_estornada: true };
  if (e.status !== 'lancada') falha(`A entrada ${e.numero} está ${e.status}: só a lançada se estorna.`, 409);
  const motivo = String(motivoEstorno ?? '').trim();
  if (!motivo) falha('Informe o motivo do estorno.');

  const peds = await pedidosDa(c, e.id);
  // Uso e consumo não entrou no estoque: o estorno só reabre o saldo do pedido
  const [itens]: any = e.finalidade === 'uso_consumo' ? [[]]
    : await c.query('SELECT * FROM com_entrada_itens WHERE entrada_id = ? AND lote_id IS NOT NULL AND quantidade_estoque > 0 ORDER BY item', [e.id]);
  if (!confirmado) {
    // Por lote: dois itens no mesmo lote somam
    const porLote = new Map<number, number>();
    for (const it of itens) porLote.set(it.lote_id, (porLote.get(it.lote_id) ?? 0) + Number(it.quantidade_estoque));
    const faltas: string[] = [];
    for (const [lote, q] of porLote) {
      const [[sal]]: any = await c.query('SELECT quantidade FROM est_estoque_saldo WHERE lote_id = ? AND localizacao_id = ?', [lote, e.localizacao_id]);
      const saldo = Number(sal?.quantidade ?? 0);
      if (saldo < q) faltas.push(`${itens.filter((i: any) => i.lote_id === lote).map((i: any) => `item ${i.item}`).join(', ')}: saldo ${qtdBr(saldo)}, estorno ${qtdBr(q)}`);
    }
    if (faltas.length) falha(`O estoque desta nota já saiu em parte (${faltas.join('; ')}). O saldo vai ficar negativo. Estornar assim mesmo?`, 409, 'saldo_negativo');
  }

  const usuario = (s.userName || 'Compras').slice(0, 100);
  for (const it of itens) {
    const q = Number(it.quantidade_estoque);
    const custo = Number(it.custo_unitario);
    const variante = it.variante_id ?? null;
    const antes = await posicao(c, empresa, it.produto_id, variante, it.lote_id, custo);
    const m = medioEstorno(antes.qtd, antes.medio, q, custo);
    await mover(c, {
      empresa, tipo: 'saida', lote: it.lote_id, loc: e.localizacao_id, q, custo, ...m, entrada: e.id, produto: it.produto_id, variante, usuario,
      obs: `Estorno da entrada ${e.numero} — NF ${e.numero_nf}/${e.serie} item ${it.item}: ${motivo}`.slice(0, 500),
    });
  }
  await c.query("UPDATE com_entradas SET status = 'estornada', estornada_em = NOW(), estornada_por = ?, motivo_estorno = ? WHERE id = ?", [s.userId ?? null, motivo.slice(0, 255), e.id]);
  await atualizarPedidos(c, peds);
  return { numero: e.numero };
}

export function createEstoqueRouter() {
  const r = Router();
  /** { motivo? }: motivo da liberação, quando há divergência fora da tolerância */
  r.post('/entradas/:id/lancar', rota(async (req, _res, s) => {
    return transacao(async (c) => {
      const x = await lancarEntrada(c, s, req.params.id, req.body?.motivo);
      await tituloDaEntrada(c, s, Number(req.params.id));
      return x;
    });
  }));
  /** { motivo, confirmar? }: confirmar = estornar mesmo que o saldo do lote fique negativo. Parcela já paga no financeiro impede. */
  r.post('/entradas/:id/estornar', rota(async (req, _res, s) => {
    return transacao(async (c) => {
      const x = await estornarEntrada(c, s, req.params.id, req.body?.motivo, req.body?.confirmar === true);
      if (!('ja_estornada' in x)) await cancelarTituloDaEntrada(c, s, Number(req.params.id), `Entrada ${x.numero} estornada: ${String(req.body?.motivo ?? '').trim()}`);
      return x;
    });
  }));
  return r;
}
