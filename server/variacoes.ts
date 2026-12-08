import { randomUUID } from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import type { PoolConnection, ResultSetHeader } from 'mysql2/promise';
import { gtinValido } from '../lib/gtin.js';
import { grupoUsaPaf } from './acessoErp.js';
import { digitos, texto } from './campos.js';
import { masterPool as pool, transacao } from './db.js';
import { empresaDa, grupoDa } from './empresa.js';
import { falha, idOuNull, responderErro, rota } from './http.js';

/**
 * Variações do produto (cor, tamanho…), gravadas de uma vez: a tela manda os atributos e a lista inteira. O resto do
 * produto usa as rotas do Pro (server/produtos.ts). Mesmas tabelas do Pro: cad_produtos_variantes, com a combinação em
 * cad_produtos_variante_atributos e os atributos do produto em cad_produtos_atributos_produtos.
 */

const comVariacao = (tipo: unknown) => String(tipo).startsWith('variacao');

interface Linha { id: number | null; valores: number[]; nome: string | null; sku: string | null; codigo: string | null; preco: number | null }

function lerLinhas(lista: unknown, paf: boolean): Linha[] {
  if (!Array.isArray(lista)) falha('Variações inválidas.');
  if ((lista as unknown[]).length > 500) falha('No máximo 500 variações por produto.');
  const codigos = new Set<string>();
  return (lista as any[]).map((v) => {
    const nome = texto(v?.nome, 'Nome da variação', 200);
    const onde = nome ?? 'Variação nova';
    const codigo = digitos(v?.codigo_barras) || null;
    if (codigo) {
      if (codigo.length > 60 || (paf && !gtinValido(codigo))) falha(`${onde}: código de barras inválido (GTIN de 8, 12, 13 ou 14 dígitos, com o dígito verificador correto).`);
      if (codigos.has(codigo)) falha(`O código de barras ${codigo} está em mais de uma variação.`);
      codigos.add(codigo);
    }
    const semPreco = v?.preco_venda === null || v?.preco_venda === undefined || v?.preco_venda === '';
    const preco = semPreco ? null : Number(v.preco_venda);
    if (preco !== null && (!Number.isFinite(preco) || preco < 0 || preco >= 1e10)) falha(`${onde}: preço inválido.`);
    if (paf && !(Number(preco) > 0)) falha(`${onde}: informe o preço de venda.`);
    const valores = Array.isArray(v?.valores) ? v.valores.map((x: unknown) => idOuNull(x)).filter((x: number | null): x is number => x !== null) : [];
    // Preço zero é o mesmo que em branco: vale o do produto
    return { id: idOuNull(v?.id), valores: [...new Set<number>(valores)], nome, sku: texto(v?.sku, 'SKU', 80), codigo, preco: preco || null };
  });
}

/** Código já usado no grupo por outro produto, por variação de outro produto ou por uma embalagem */
async function conferirCodigo(c: PoolConnection, grupo: number, produto: number, codigo: string) {
  const [[x]]: any = await c.query(
    `SELECT nome FROM cad_produtos WHERE grupo_id = ? AND codigo_barras = ? AND ativo = 1 AND id <> ?
      UNION ALL
     SELECT p.nome FROM cad_produtos_variantes v JOIN cad_produtos p ON p.id = v.produto_id
      WHERE p.grupo_id = ? AND v.codigo_barras = ? AND v.ativo = 1 AND p.ativo = 1 AND p.id <> ?
      UNION ALL
     SELECT p.nome FROM cad_produtos_embalagens e JOIN cad_produtos p ON p.id = e.produto_id WHERE p.grupo_id = ? AND e.codigo_barras = ? AND e.ativo = 1
      LIMIT 1`,
    [grupo, codigo, produto, grupo, codigo, produto, grupo, codigo],
  );
  if (x) falha(`O código de barras ${codigo} já é do produto ${x.nome}.`, 409);
}

async function gravar(c: PoolConnection, produto: number, grupo: number, atributosTela: unknown, linhas: Linha[]) {
  const [[p]]: any = await c.query('SELECT id, sku, tipo_produto FROM cad_produtos WHERE id = ? AND grupo_id = ? AND ativo = 1 FOR UPDATE', [produto, grupo]);
  if (!p) falha('Produto não encontrado.', 404);
  if (!comVariacao(p.tipo_produto)) falha('Este produto não tem variações. Ligue "Tem variações" no cadastro dele.');

  const atributos = [...new Set((Array.isArray(atributosTela) ? atributosTela : []).map((x) => idOuNull(x)).filter((x): x is number => x !== null))];
  if (atributos.length > 5) falha('No máximo 5 atributos por produto.');
  const [vals]: any = atributos.length
    ? await c.query(
        `SELECT v.id, v.valor, v.atributo_id FROM cad_produtos_atributos a JOIN cad_produtos_atributos_valores v ON v.atributo_id = a.id
          WHERE a.grupo_id = ? AND a.id IN (?)`,
        [grupo, atributos],
      )
    : [[]];
  const valorDe = new Map<number, { valor: string; atributo_id: number }>(vals.map((v: any) => [v.id, v]));
  for (const a of atributos) if (!vals.some((v: any) => v.atributo_id === a)) falha('Atributo não encontrado ou sem valores.');

  const [atuais]: any = await c.query(
    `SELECT v.id, v.sku_variante, v.nome_adicional, GROUP_CONCAT(va.atributo_valor_id) AS valores FROM cad_produtos_variantes v
       LEFT JOIN cad_produtos_variante_atributos va ON va.variante_id = v.id
      WHERE v.produto_id = ? AND v.ativo = 1 GROUP BY v.id, v.sku_variante, v.nome_adicional`,
    [produto],
  );
  const atual = new Map<number, any>(atuais.map((a: any) => [a.id, a]));

  const combinacoes = new Set<string>();
  for (const l of linhas) {
    const antiga = l.id ? atual.get(l.id) : null;
    if (l.id && !antiga) falha('Uma das variações não existe mais. Abra a tela de novo.', 409);
    // A combinação de uma variação gravada não muda: estoque e vendas já apontam para ela
    if (antiga) l.valores = String(antiga.valores ?? '').split(',').filter(Boolean).map(Number);
    for (const v of l.valores) if (!valorDe.has(v)) falha(`${l.nome ?? 'Variação'}: usa um atributo que não está marcado no produto.`);
    const usados = l.valores.map((v) => valorDe.get(v)!.atributo_id);
    if (new Set(usados).size !== usados.length) falha(`${l.nome ?? 'Variação'}: mais de um valor para o mesmo atributo.`);
    if (!antiga && usados.length !== atributos.length) falha(`${l.nome ?? 'Variação nova'}: escolha um valor de cada atributo.`);
    l.nome ??= atributos.map((a) => l.valores.find((v) => valorDe.get(v)!.atributo_id === a)).filter((v): v is number => !!v).map((v) => valorDe.get(v)!.valor).join(' / ') || null;
    if (!l.nome) falha('Informe o nome da variação.');
    const k = l.valores.length ? [...l.valores].sort((a, b) => a - b).join('-') : `nome:${l.nome!.toLowerCase()}`;
    if (combinacoes.has(k)) falha(`Variação repetida: ${l.nome}.`);
    combinacoes.add(k);
    if (l.codigo) await conferirCodigo(c, grupo, produto, l.codigo);
  }

  // As que saíram da lista: só sem saldo, em nenhuma filial do grupo
  const ficam = new Set(linhas.map((l) => l.id));
  for (const a of atuais.filter((x: any) => !ficam.has(x.id))) {
    const [[s]]: any = await c.query('SELECT 1 FROM est_estoque_saldo s JOIN cad_produtos_lotes l ON l.id = s.lote_id WHERE l.variante_id = ? AND l.produto_id = ? AND (s.quantidade <> 0 OR s.reservado <> 0) LIMIT 1', [a.id, produto]);
    if (s) falha(`A variação ${a.nome_adicional || a.sku_variante} tem estoque: zere o saldo antes de excluir.`, 409);
    // O código de barras fica livre para outra variação
    await c.query('UPDATE cad_produtos_variantes SET ativo = 0, codigo_barras = NULL, date_update = NOW() WHERE id = ?', [a.id]);
  }

  for (const l of linhas) {
    const dados = { nome_adicional: l.nome, codigo_barras: l.codigo, preco_venda: l.preco };
    try {
      if (l.id) {
        await c.query('UPDATE cad_produtos_variantes SET ?, date_update = NOW() WHERE id = ?', [{ ...dados, ...(l.sku ? { sku_variante: l.sku } : {}) }, l.id]);
        continue;
      }
      // SKU em branco: <sku do produto>-<id>, trocado na mesma transação (a coluna é única em todo o banco)
      const [r] = await c.query<ResultSetHeader>('INSERT INTO cad_produtos_variantes SET ?', [{ ...dados, produto_id: produto, sku_variante: l.sku ?? `tmp-${randomUUID()}`, preco_custo: 0, ativo: 1 }]);
      if (!l.sku) await c.query('UPDATE cad_produtos_variantes SET sku_variante = ? WHERE id = ?', [`${p.sku}-${r.insertId}`, r.insertId]);
      if (l.valores.length) await c.query('INSERT INTO cad_produtos_variante_atributos (variante_id, atributo_valor_id) VALUES ?', [l.valores.map((v) => [r.insertId, v])]);
    } catch (e: any) {
      if (e?.code === 'ER_DUP_ENTRY') falha(`${l.nome}: o SKU ${l.sku ?? 'gerado'} já está em uso. Escolha outro ou deixe em branco.`, 409);
      throw e;
    }
  }

  await c.query('DELETE FROM cad_produtos_atributos_produtos WHERE produto_id = ?', [produto]);
  if (atributos.length) await c.query('INSERT INTO cad_produtos_atributos_produtos (produto_id, atributo_id) VALUES ?', [atributos.map((a) => [produto, a])]);
}

/** Ligar ou desligar as variações de um produto com saldo deixaria o estoque antigo sem como movimentar */
async function conferirTipoProduto(req: Request, res: Response, next: NextFunction) {
  try {
    const [[p]]: any = await pool.query('SELECT tipo_produto FROM cad_produtos WHERE id = ?', [req.params.id]);
    if (p && comVariacao(p.tipo_produto) !== comVariacao(req.body?.tipo_produto)) {
      const [[s]]: any = await pool.query('SELECT 1 FROM est_estoque_saldo s JOIN cad_produtos_lotes l ON l.id = s.lote_id WHERE l.produto_id = ? AND (s.quantidade <> 0 OR s.reservado <> 0) LIMIT 1', [req.params.id]);
      if (s) falha('Produto com estoque: zere o saldo antes de ligar ou desligar as variações.', 409);
    }
    next();
  } catch (e) {
    responderErro(res, e);
  }
}

export function createVariacoesRouter() {
  const r = Router();

  r.patch('/produtos/:id', conferirTipoProduto); // segue para a alteração do Pro (server/produtos.ts)

  r.get('/produtos/:id/variacoes', rota(async (req, _res, s) => {
    const id = idOuNull(req.params.id);
    const [[produto]]: any = await pool.query('SELECT id, sku, nome, descricao, preco_venda, tipo_produto FROM cad_produtos WHERE id = ? AND grupo_id = ? AND ativo = 1', [id, grupoDa(s)]);
    if (!produto) falha('Produto não encontrado.', 404);
    const [marcados]: any = await pool.query('SELECT atributo_id FROM cad_produtos_atributos_produtos WHERE produto_id = ?', [id]);
    const [linhas]: any = await pool.query(
      `SELECT v.id, v.sku_variante AS sku, v.nome_adicional AS nome, v.codigo_barras, v.preco_venda,
              (SELECT GROUP_CONCAT(va.atributo_valor_id) FROM cad_produtos_variante_atributos va WHERE va.variante_id = v.id) AS valores,
              (SELECT COALESCE(SUM(sl.quantidade), 0) FROM est_estoque_saldo sl JOIN cad_produtos_lotes l ON l.id = sl.lote_id
                 JOIN cad_produtos_localizacoes lc ON lc.id = sl.localizacao_id
                WHERE l.produto_id = v.produto_id AND l.variante_id = v.id AND lc.empresa_id = ? AND lc.tipo <> 'virtual') AS saldo
         FROM cad_produtos_variantes v WHERE v.produto_id = ? AND v.ativo = 1 ORDER BY v.id`,
      [empresaDa(s), id],
    );
    return {
      produto,
      atributos: marcados.map((m: any) => m.atributo_id),
      variacoes: linhas.map((l: any) => ({ ...l, saldo: Number(l.saldo), valores: String(l.valores ?? '').split(',').filter(Boolean).map(Number) })),
    };
  }));

  r.put('/produtos/:id/variacoes', rota(async (req, _res, s) => {
    const id = idOuNull(req.params.id) ?? falha('Produto inválido.');
    const grupo = grupoDa(s);
    const linhas = lerLinhas(req.body?.variacoes, await grupoUsaPaf(grupo));
    await transacao((c) => gravar(c, id, grupo, req.body?.atributos, linhas));
  }));

  return r;
}
