import type { PoolConnection } from 'mysql2/promise';
import { falha, idOuNull } from './http.js';
import { CATALOGOS, type Catalogo } from './pesquisaCatalogo.js';

/**
 * Variação (cor, tamanho) na venda, que o Pro ainda não tem na tela: entra nos arquivos do erp-vendas pelo ajustes.mjs.
 * Nos SQL, o alias do item (ven_dav_itens, ven_venda_itens) varia e o do produto é p.
 */

const gtin = (item: string) => `IF(${item}.variante_id IS NULL, p.codigo_barras, (SELECT vg.codigo_barras FROM cad_produtos_variantes vg WHERE vg.id = ${item}.variante_id))`;
/** Código de barras do item da nota: o da variação; sem ele vai "SEM GTIN", nunca o do produto pai */
export const GTIN_ITEM = gtin('vi');
/** Código impresso no orçamento e no pedido, o mesmo da nota: código de barras ou id do produto (com o da variação) */
export const CODIGO_ITEM = `COALESCE(NULLIF(REGEXP_REPLACE(COALESCE(${gtin('i')}, ''), '[^0-9]', ''), ''), CONCAT_WS('-', p.id, i.variante_id))`;

export const nomeComVariacao = (produto: unknown, variacao?: string | null) => [produto, variacao].map((x) => String(x ?? '').trim()).filter(Boolean).join(' - ');

/** Produto com variação exige a dele; produto sem variação não aceita. checarAtivo false = venda de pedido, que pode ter vindo do Pro sem variação. Devolve variante_id → nome */
export async function conferirVariacoes(c: Pick<PoolConnection, 'query'>, itens: any[], checarAtivo: boolean): Promise<Map<number, string>> {
  const [prods]: any = await c.query('SELECT id, nome, tipo_produto FROM cad_produtos WHERE id IN (?)', [itens.map((i) => Number(i.produto_id))]);
  const ids = itens.map((i) => idOuNull(i.variante_id)).filter(Boolean);
  const [vars]: any = ids.length ? await c.query('SELECT id, produto_id, nome_adicional, ativo FROM cad_produtos_variantes WHERE id IN (?)', [ids]) : [[]];
  itens.forEach((i, n) => {
    const p = prods.find((x: any) => x.id === Number(i.produto_id));
    const id = idOuNull(i.variante_id);
    const tem = String(p?.tipo_produto ?? '').startsWith('variacao');
    if (tem && !id && checarAtivo) falha(`Item ${n + 1}: escolha a variação de ${p.nome}.`);
    if (!id) return;
    const v = vars.find((x: any) => x.id === id && x.produto_id === p?.id);
    if (!tem || !v) falha(`Item ${n + 1}: a variação não é de ${p?.nome ?? 'um produto desta empresa'}.`);
    if (checarAtivo && !Number(v.ativo)) falha(`Item ${n + 1}: a variação ${v.nome_adicional} de ${p.nome} está inativa.`);
  });
  return new Map(vars.map((v: any) => [v.id, v.nome_adicional ?? '']));
}

/**
 * Pesquisa de produtos com uma linha por variação: nome, SKU, código de barras, preço, saldo e foto são os dela.
 * O id da linha é "produto" ou "produto-variação".
 */
export function pesquisarPorVariacao() {
  const DO_PRODUTO = 'l.produto_id = pr.id';
  const p: Catalogo = CATALOGOS.produtos;
  if (!p.campos.estoque.sql.includes(DO_PRODUTO)) throw new Error('pesquisarPorVariacao: o saldo da pesquisa do Pro mudou; reveja o server/variacaoVenda.ts.');
  const { id: codigo, ...campos } = p.campos;
  const da = (campo: string, sql: string) => ({ ...campos[campo], sql });
  CATALOGOS.produtos = {
    ...p,
    id: "CONCAT_WS('-', pr.id, vr.id)",
    from: `${p.from}\n  LEFT JOIN cad_produtos_variantes vr ON vr.produto_id = pr.id AND vr.ativo = 1 AND pr.tipo_produto LIKE 'variacao%'`,
    where: `${p.where} AND (vr.id IS NOT NULL OR COALESCE(pr.tipo_produto, '') NOT LIKE 'variacao%')`,
    ordem: `${p.ordem}, vr.id`,
    campos: {
      imagem: da('imagem', '(SELECT i.url FROM cad_produtos_imagens i WHERE i.produto_id = pr.id ORDER BY (vr.id IS NOT NULL AND i.variante_id <=> vr.id) DESC, i.principal DESC, i.variante_id IS NOT NULL, i.ordem, i.id LIMIT 1)'),
      codigo,
      ...campos,
      nome: da('nome', "CONCAT_WS(' - ', pr.nome, NULLIF(vr.nome_adicional, ''))"),
      sku: da('sku', 'IF(vr.id IS NULL, pr.sku, vr.sku_variante)'),
      codigo_barras: da('codigo_barras', 'IF(vr.id IS NULL, pr.codigo_barras, vr.codigo_barras)'),
      estoque: da('estoque', campos.estoque.sql.replace(DO_PRODUTO, `${DO_PRODUTO} AND COALESCE(l.variante_id, 0) = COALESCE(vr.id, 0)`)),
      preco_venda: da('preco_venda', 'COALESCE(vr.preco_venda, pr.preco_venda)'),
    },
  };
}
