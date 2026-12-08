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

/**
 * Código da mercadoria sem código de barras: o id do produto ou, na variação, 9 + o id dela com 10 dígitos. É o mesmo na nota
 * (cProd), no orçamento, no pedido e nos arquivos do PAF-NFC-e, que só aceitam até 14 dígitos (nenhum GTIN tem 11, não se confundem)
 */
export const codigoItem = (produto: unknown, variante: unknown) => (variante ? `9${String(variante).padStart(10, '0')}` : String(produto));
const codigoSql = (barras: string, variante: string) =>
  `COALESCE(NULLIF(REGEXP_REPLACE(COALESCE(${barras}, ''), '[^0-9]', ''), ''), IF(${variante} IS NULL, p.id, CONCAT('9', LPAD(${variante}, 10, '0'))))`;
/** O do item (i) do orçamento ou pedido */
export const CODIGO_ITEM = codigoSql(gtin('i'), 'i.variante_id');
/** O da linha (p) de mercadorias() */
export const CODIGO_MERCADORIA = codigoSql('p.codigo_barras', 'p.variante_id');

/** Tabela de Mercadorias do PAF-NFC-e no lugar do cad_produtos: os produtos e cada variação deles, inativos inclusive */
export const mercadorias = (grupo: number) => {
  const resto = 'pr.ncm, pr.cest, pr.iat, pr.ippt, pr.unidade_id, pr.grupo_tributario_id, pr.grupo_id';
  const doGrupo = `pr.grupo_id = ${Number(grupo)}`;
  return `(SELECT pr.id, NULL AS variante_id, pr.codigo_barras, pr.nome, pr.preco_venda, ${resto} FROM cad_produtos pr WHERE ${doGrupo}
        UNION ALL
        SELECT pr.id, vr.id, vr.codigo_barras, CONCAT_WS(' - ', pr.nome, NULLIF(vr.nome_adicional, '')), COALESCE(vr.preco_venda, pr.preco_venda), ${resto}
          FROM cad_produtos_variantes vr JOIN cad_produtos pr ON pr.id = vr.produto_id WHERE ${doGrupo})`;
};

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
