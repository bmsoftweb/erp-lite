import { masterPool as pool } from './db.js';

/**
 * Baixa de estoque dos DF-e de venda (PAF-NFC-e: o registro E2 do Arquivo I mostra o estoque atualizado pelas vendas).
 * Grava no estoque do erp-estoque, no mesmo formato do lançamento dele (POST /movimento: est_estoque_movimentacoes +
 * est_estoque_saldo por lote e localização), então a venda aparece na tela de Movimento e no saldo de lá.
 * Cópia de erp-pdv/code/server/estoque.ts: mudar lá também. Diferenças daqui: o import do pool e a reserva da produção
 * (soltarReserva e dav_item_id), porque o PDV não fatura pedido.
 *
 * - Cada nota é um documento (referencia_tipo 'nfe_documento', referencia_id = nfe_documentos.id): baixar de novo a
 *   mesma nota não faz nada.
 * - A venda nunca trava por falta de estoque: o saldo pode ficar negativo (extras/2026-11-23_saldo_negativo.sql do
 *   erp-estoque tira o CHECK chk_saldo_qtd), e o E2 sai com o sinal "-".
 * - Lote/localização: o saldo do produto com mais quantidade na filial; sem saldo, o primeiro lote ativo do produto (cria
 *   o lote "0" se não houver) na primeira localização física da filial. Filial sem localização: não baixa.
 * - Item de pedido com reserva da produção (pcp_op_pedidos, do erp-producao): a nota solta a reserva e sai do lote
 *   reservado; o que passar dela segue a regra acima. Cancelada a nota, o produto volta livre, sem refazer a reserva.
 * - Nota cancelada, rejeitada ou denegada que tinha baixado volta ao estoque (estornarCancelados), venha o cancelamento
 *   do caixa, do erp-vendas ou da tela do erp-nfe.
 * - custo_medio e estoque_valor por produto + variante + filial, na conta do erp-compras: a saída mantém o médio.
 * - Datas pelo NOW() do MySQL: o pool fixa a sessão em -03:00 (Brasília).
 * - NF-e de entrada (natureza com tpNF 0, como a 1.926 da reclassificação do self-service) dá entrada, sem mudar o
 *   custo médio; cancelada, sai de novo. O estorno é o movimento com usuario 'estorno'.
 */

const REF = 'nfe_documento';

export interface ItemBaixa { produto_id: number; variante_id?: number | null; quantidade: number; dav_item_id?: number | null }

async function localDoItem(c: any, empresa: number, it: ItemBaixa) {
  const variante = Number(it.variante_id) || 0;
  const [[s]]: any = await c.query(
    `SELECT s.lote_id, s.localizacao_id, l.preco_custo FROM est_estoque_saldo s
       JOIN cad_produtos_lotes l ON l.id = s.lote_id
       JOIN cad_produtos_localizacoes lc ON lc.id = s.localizacao_id
      WHERE l.produto_id = ? AND COALESCE(l.variante_id, 0) = ? AND lc.empresa_id = ? AND lc.tipo NOT IN ('virtual', 'terceiros')
      ORDER BY s.quantidade - s.reservado DESC, s.id LIMIT 1`,
    [it.produto_id, variante, empresa],
  );
  if (s) return s;
  const [[loc]]: any = await c.query("SELECT id FROM cad_produtos_localizacoes WHERE empresa_id = ? AND ativo = 1 AND tipo NOT IN ('virtual', 'terceiros') ORDER BY id LIMIT 1", [empresa]);
  if (!loc) return null;
  let [[lote]]: any = await c.query(
    'SELECT id AS lote_id, preco_custo FROM cad_produtos_lotes WHERE produto_id = ? AND COALESCE(variante_id, 0) = ? AND ativo = 1 ORDER BY id LIMIT 1',
    [it.produto_id, variante],
  );
  if (!lote) {
    const [[p]]: any = await c.query('SELECT sku FROM cad_produtos WHERE id = ?', [it.produto_id]);
    const [ins]: any = await c.query(
      `INSERT INTO cad_produtos_lotes (grupo_id, codigo, numero_lote, produto_id, variante_id, observacao)
       VALUES ((SELECT grupo_id FROM sys_empresas WHERE id = ?), ?, '0', ?, ?, 'Criado pela baixa da venda')`,
      [empresa, String(p?.sku || it.produto_id).slice(0, 100), it.produto_id, variante || null],
    );
    lote = { lote_id: ins.insertId, preco_custo: 0 };
  }
  return { lote_id: lote.lote_id, localizacao_id: loc.id, preco_custo: lote.preco_custo };
}

const casas = (v: number, c: number) => Math.round(v * 10 ** c) / 10 ** c;

/**
 * Saldo e custo médio do produto na filial (produto + variante, lotes e localizações não virtuais somados), com o
 * produto e as linhas de saldo travados. Mesma conta do erp-compras (server/estoque.ts de lá): médio = o do último
 * movimento da filial com a coluna; sem nenhum, o preco_custo do lote.
 */
async function posicao(c: any, empresa: number, produto: number, variante: number | null, custoLote: unknown) {
  await c.query('SELECT id FROM cad_produtos WHERE id = ? FOR UPDATE', [produto]);
  const [saldos]: any = await c.query(
    `SELECT s.quantidade FROM est_estoque_saldo s
       JOIN cad_produtos_lotes l ON l.id = s.lote_id
       JOIN cad_produtos_localizacoes lc ON lc.id = s.localizacao_id
      WHERE l.produto_id = ? AND COALESCE(l.variante_id, 0) = ? AND lc.empresa_id = ? AND lc.tipo <> 'virtual'
      FOR UPDATE`,
    [produto, variante ?? 0, empresa],
  );
  const [[mov]]: any = await c.query(
    `SELECT custo_medio FROM est_estoque_movimentacoes
      WHERE empresa_id = ? AND produto_id = ? AND COALESCE(variante_id, 0) = ? AND custo_medio IS NOT NULL
      ORDER BY id DESC LIMIT 1`,
    [empresa, produto, variante ?? 0],
  );
  const qtd = saldos.reduce((s: number, x: any) => s + Number(x.quantidade), 0);
  return { qtd, medio: mov ? Number(mov.custo_medio) : Number(custoLote) > 0 ? Number(custoLote) : null };
}

async function mover(c: any, empresa: number, tipo: 'saida' | 'entrada', lote: number, loc: number, q: number, custo: unknown,
  docId: number, produto: number, variante: number | null, usuario: string, obs: string) {
  // A venda não muda o médio; a volta da nota cancelada entra pelo custo com que saiu. Sem médio conhecido, fica sem valor.
  const p = await posicao(c, empresa, produto, variante, custo);
  let medio = p.medio;
  if (tipo === 'entrada' && Number(custo) > 0) medio = p.qtd <= 0 || medio === null ? Number(custo) : casas((p.qtd * medio + q * Number(custo)) / (p.qtd + q), 6);
  const valor = medio === null ? null : casas((p.qtd + (tipo === 'saida' ? -q : q)) * medio, 2);
  await c.query(
    `INSERT INTO est_estoque_movimentacoes (empresa_id, tipo, lote_id, localizacao_orig_id, localizacao_dest_id, quantidade, custo_unitario,
       estoque_valor, custo_medio, referencia_tipo, referencia_id, produto_id, variante_id, usuario, observacao, date_insert)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
    [empresa, tipo, lote, tipo === 'saida' ? loc : null, tipo === 'entrada' ? loc : null, q, Number(custo) || null, valor, medio,
      REF, docId, produto, variante || null, (usuario || 'Sistema').slice(0, 100), obs],
  );
  await c.query(
    `INSERT INTO est_estoque_saldo (lote_id, localizacao_id, quantidade, reservado, date_update) VALUES (?, ?, ?, 0, NOW())
     ON DUPLICATE KEY UPDATE quantidade = quantidade + VALUES(quantidade), date_update = NOW()`,
    [lote, loc, tipo === 'saida' ? -q : q],
  );
}

/**
 * Solta a reserva que a produção fez para o item do pedido, até a quantidade da nota, e devolve de onde o produto sai.
 * Os movimentos de reserva levam a referência pcp_op → a ordem, como os do erp-producao (server/reservas.ts de lá).
 */
async function soltarReserva(c: any, empresa: number, it: ItemBaixa, usuario: string, obs: string): Promise<{ lote_id: number; localizacao_id: number; preco_custo: unknown; q: number }[]> {
  if (!it.dav_item_id) return [];
  const variante = Number(it.variante_id) || null;
  await c.query('SELECT id FROM cad_produtos WHERE id = ? FOR UPDATE', [it.produto_id]);
  let ops: any[];
  try {
    [ops] = await c.query('SELECT id, op_id, reservado FROM pcp_op_pedidos WHERE dav_item_id = ? AND variante_id <=> ? AND reservado > 0 ORDER BY id FOR UPDATE', [it.dav_item_id, variante]);
  } catch (e: any) {
    if (e?.code === 'ER_NO_SUCH_TABLE') return []; // banco sem o módulo de Produção
    throw e;
  }
  const saidas: { lote_id: number; localizacao_id: number; preco_custo: unknown; q: number }[] = [];
  let falta = Number(it.quantidade);
  for (const o of ops) {
    const solta = casas(Math.min(falta, Number(o.reservado)), 4);
    if (solta <= 0) break;
    await c.query('UPDATE pcp_op_pedidos SET reservado = reservado - ? WHERE id = ?', [solta, o.id]);
    falta = casas(falta - solta, 4);
    const [locais]: any = await c.query(
      `SELECT lote_id, localizacao_orig_id AS localizacao_id, SUM(IF(tipo = 'reserva', quantidade, -quantidade)) AS q FROM est_estoque_movimentacoes
        WHERE empresa_id = ? AND produto_id = ? AND variante_id <=> ? AND referencia_tipo = 'pcp_op' AND referencia_id = ? AND tipo IN ('reserva', 'liberacao_reserva')
        GROUP BY lote_id, localizacao_orig_id HAVING q > 0 ORDER BY MIN(id) FOR UPDATE`,
      [empresa, it.produto_id, variante, o.op_id],
    );
    let resta = solta;
    for (const l of locais) {
      const [[s]]: any = await c.query(
        'SELECT s.reservado, l.preco_custo FROM est_estoque_saldo s JOIN cad_produtos_lotes l ON l.id = s.lote_id WHERE s.lote_id = ? AND s.localizacao_id = ? FOR UPDATE',
        [l.lote_id, l.localizacao_id],
      );
      // Reserva já solta à mão no erp-estoque: não solta de novo, e a saída segue a regra comum
      const q = casas(Math.min(resta, Number(l.q), Number(s?.reservado ?? 0)), 4);
      if (q <= 0) continue;
      await c.query(
        `INSERT INTO est_estoque_movimentacoes (empresa_id, tipo, lote_id, localizacao_orig_id, quantidade, referencia_tipo, referencia_id, produto_id, variante_id, usuario, observacao, date_insert)
         VALUES (?, 'liberacao_reserva', ?, ?, ?, 'pcp_op', ?, ?, ?, ?, ?, NOW())`,
        [empresa, l.lote_id, l.localizacao_id, q, o.op_id, it.produto_id, variante, (usuario || 'Sistema').slice(0, 100), obs],
      );
      await c.query('UPDATE est_estoque_saldo SET reservado = reservado - ?, date_update = NOW() WHERE lote_id = ? AND localizacao_id = ?', [q, l.lote_id, l.localizacao_id]);
      saidas.push({ lote_id: l.lote_id, localizacao_id: l.localizacao_id, preco_custo: s.preco_custo, q });
      resta = casas(resta - q, 4);
      if (resta <= 0) break;
    }
  }
  return saidas;
}

/** Saída (ou entrada, na NF-e de entrada) dos itens da nota, uma vez por nota, e estorno das notas que deixaram de valer */
export async function baixarEstoque(empresa: number, docId: number, itens: ItemBaixa[], usuario: string, obs: string, tipo: 'saida' | 'entrada' = 'saida') {
  const c = await pool.getConnection();
  try {
    await c.beginTransaction();
    // Já movimentada = o último movimento da nota é do tipo dela (estornada e emitida de novo pela mesma referência, movimenta outra vez)
    const [[ultimo]]: any = await c.query('SELECT tipo FROM est_estoque_movimentacoes WHERE referencia_tipo = ? AND referencia_id = ? ORDER BY id DESC LIMIT 1 FOR UPDATE', [REF, docId]);
    if (ultimo?.tipo !== tipo) {
      for (const it of itens) {
        let q = Number(it.quantidade);
        if (!(q > 0)) continue;
        for (const r of tipo === 'saida' ? await soltarReserva(c, empresa, it, usuario, obs) : []) {
          await mover(c, empresa, tipo, r.lote_id, r.localizacao_id, r.q, r.preco_custo, docId, it.produto_id, Number(it.variante_id) || null, usuario, obs);
          q = casas(q - r.q, 4);
        }
        if (q <= 0) continue;
        const l = await localDoItem(c, empresa, it);
        if (!l) {
          console.error(`Estoque: empresa ${empresa} sem localização física; a nota ${docId} não baixou o estoque.`);
          break;
        }
        // ponytail: a entrada da nota não traz custo (o médio fica); custo de produção pela ficha técnica se precisar
        await mover(c, empresa, tipo, l.lote_id, l.localizacao_id, q, tipo === 'saida' ? l.preco_custo : null, docId, it.produto_id, Number(it.variante_id) || null, usuario, obs);
      }
    }
    await c.commit();
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
  await estornarCancelados(empresa);
}

/**
 * Desfaz os movimentos de notas canceladas, rejeitadas ou denegadas, uma vez por nota: a saída volta ao estoque e a
 * entrada (NF-e de entrada) sai de novo.
 * ponytail: varre as saídas da filial a cada venda e no Menu Fiscal; índice em (referencia_tipo, referencia_id) se pesar.
 */
export async function estornarCancelados(empresa: number) {
  const c = await pool.getConnection();
  try {
    await c.beginTransaction();
    // Movimentos da nota ainda não estornados (depois do último estorno dela), travados para dois estornos ao mesmo tempo não dobrarem
    const [movs]: any = await c.query(
      `SELECT m.* FROM est_estoque_movimentacoes m
         JOIN nfe_documentos n ON n.id = m.referencia_id
        WHERE m.empresa_id = ? AND m.referencia_tipo = ? AND m.usuario <> 'estorno'
          AND n.situacao NOT IN ('autorizada', 'contingencia', 'enviada', 'processando', 'assinada')
          AND m.id > COALESCE((SELECT MAX(e.id) FROM est_estoque_movimentacoes e
                                WHERE e.referencia_tipo = m.referencia_tipo AND e.referencia_id = m.referencia_id AND e.usuario = 'estorno'), 0)
        FOR UPDATE`,
      [empresa, REF],
    );
    for (const m of movs) {
      const saida = m.tipo === 'saida';
      await mover(c, empresa, saida ? 'entrada' : 'saida', m.lote_id, saida ? m.localizacao_orig_id : m.localizacao_dest_id, Number(m.quantidade), m.custo_unitario,
        m.referencia_id, m.produto_id, m.variante_id, 'estorno', `Estorno: ${m.observacao ?? ''}`.slice(0, 500));
    }
    await c.commit();
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
}
