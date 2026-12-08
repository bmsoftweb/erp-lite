import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { masterPool as pool, transacao } from './db.js';
import { grupoDa } from './empresa.js';
import { falha, idOuNull, rota } from './http.js';

/**
 * Produto × fornecedor (com_produtos_fornecedores), do grupo como cad_produtos e cad_pessoas: o de-para da nota de
 * entrada (fornecedor + cProd) e a embalagem/preço sugeridos no pedido. ultimo_preco e ultima_compra_em são só
 * leitura aqui: quem grava é o lançamento da nota.
 */

const SELECT = `
  SELECT pf.id, pf.produto_id, pf.variante_id, pf.pessoa_id, pf.codigo_fornecedor, pf.descricao_fornecedor,
         pf.unidade_fornecedor, pf.embalagem_id, pf.fator, pf.ultimo_preco, pf.ultima_compra_em, pf.prazo_entrega_dias,
         pf.lote_minimo, pf.preferencial, pf.ativo,
         pr.nome AS produto_nome, pr.sku, v.nome_adicional AS variante_nome,
         COALESCE(NULLIF(p.nome_fantasia, ''), p.nome) AS fornecedor_nome, p.cpf_cnpj AS fornecedor_doc,
         e.sigla AS embalagem_sigla
    FROM com_produtos_fornecedores pf
    JOIN cad_produtos pr ON pr.id = pf.produto_id
    JOIN cad_pessoas p ON p.id = pf.pessoa_id
    LEFT JOIN cad_produtos_variantes v ON v.id = pf.variante_id
    LEFT JOIN cad_produtos_embalagens e ON e.id = pf.embalagem_id
   WHERE pf.grupo_id = ?`;

const decimal = (v: unknown, rotulo: string, positivo = false) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || (positivo && n <= 0) || n >= 1e11) falha(`${rotulo} inválido.`);
  return Math.round(n * 10000) / 10000;
};

/** Corpo da tela → colunas, conferindo que fornecedor, produto, variante e embalagem são do grupo/produto */
async function lerVinculo(b: any, grupo: number) {
  const texto = (campo: string, rotulo: string, max: number) => {
    const v = String(b?.[campo] ?? '').trim();
    if (v.length > max) falha(`${rotulo}: no máximo ${max} caracteres.`);
    return v || null;
  };
  const pessoa_id = idOuNull(b?.pessoa_id) ?? falha('Escolha o fornecedor.');
  const produto_id = idOuNull(b?.produto_id) ?? falha('Escolha o produto.');
  const variante_id = idOuNull(b?.variante_id);
  const embalagem_id = idOuNull(b?.embalagem_id);

  const [[forn]]: any = await pool.query('SELECT is_fornecedor FROM cad_pessoas WHERE id = ? AND grupo_id = ? AND date_delete IS NULL', [pessoa_id, grupo]);
  if (!forn) falha('Fornecedor não encontrado neste grupo.');
  if (!Number(forn.is_fornecedor)) falha('A pessoa escolhida não está marcada como fornecedor.');
  const [[prod]]: any = await pool.query('SELECT 1 FROM cad_produtos WHERE id = ? AND grupo_id = ?', [produto_id, grupo]);
  if (!prod) falha('Produto não encontrado neste grupo.');
  if (variante_id) {
    const [[v]]: any = await pool.query('SELECT 1 FROM cad_produtos_variantes WHERE id = ? AND produto_id = ?', [variante_id, produto_id]);
    if (!v) falha('A variante não é deste produto.');
  }
  // Com embalagem vale o fator dela (unidades de estoque em 1 embalagem); sem, o digitado
  let fator = decimal(b?.fator, 'Fator', true) ?? 1;
  if (embalagem_id) {
    const [[emb]]: any = await pool.query('SELECT fator FROM cad_produtos_embalagens WHERE id = ? AND produto_id = ?', [embalagem_id, produto_id]);
    if (!emb) falha('A embalagem não é deste produto.');
    fator = Number(emb.fator);
  }
  const prazo = b?.prazo_entrega_dias === '' || b?.prazo_entrega_dias == null ? null : Number(b.prazo_entrega_dias);
  if (prazo !== null && (!Number.isInteger(prazo) || prazo < 0 || prazo > 999)) falha('Prazo de entrega: de 0 a 999 dias.');

  return {
    produto_id, variante_id, pessoa_id, embalagem_id, fator,
    codigo_fornecedor: texto('codigo_fornecedor', 'Código do fornecedor', 60),
    descricao_fornecedor: texto('descricao_fornecedor', 'Descrição do fornecedor', 120),
    unidade_fornecedor: texto('unidade_fornecedor', 'Unidade do fornecedor', 6),
    prazo_entrega_dias: prazo,
    lote_minimo: decimal(b?.lote_minimo, 'Lote mínimo'),
    preferencial: b?.preferencial === true || Number(b?.preferencial) === 1 ? 1 : 0,
    ativo: b?.ativo === false || Number(b?.ativo) === 0 ? 0 : 1,
  };
}

/** GTIN-8/12/13/14: dígito verificador módulo 10 (cópia do lib/gtin.ts do erp-estoque) */
function gtinValido(g: string) {
  if (![8, 12, 13, 14].includes(g.length) || !/^\d+$/.test(g)) return false;
  const d = g.split('').map(Number);
  const dv = d.pop()!;
  return (10 - (d.reverse().reduce((s, n, i) => s + n * (i % 2 === 0 ? 3 : 1), 0) % 10)) % 10 === dv;
}

/**
 * Pré-cadastro feito na entrada da nota: produto simples e ativo com o básico (SKU, nome, unidade, GTIN, NCM, CEST,
 * lote, custo) e pre_cadastro = 1, para quem cuida do cadastro revisar no estoque (grupo tributário, preço de venda…).
 */
async function preCadastro(b: any, grupo: number) {
  // PAF-NFC-e (Ato DIAT 54/2026, Req. VII § 4º): mercadoria só com o cadastro completo, e um produto sem tributação
  // trava o Arquivo I do Menu Fiscal. Grupo com alguma filial com PAF cadastra direto no estoque (regra do erp-estoque).
  const [paf]: any = await pool
    .query('SELECT 1 FROM sys_empresas WHERE grupo_id = ? AND paf_uf IS NOT NULL LIMIT 1', [grupo])
    .catch((e: any) => (e?.code === 'ER_BAD_FIELD_ERROR' ? [[1]] : Promise.reject(e)));
  if (paf.length) falha('Grupo com PAF-NFC-e: o produto precisa do cadastro completo (tributação, preço, IAT/IPPT). Cadastre em Cadastros › Produtos e depois ligue o item a ele.');
  const dig = (v: unknown) => String(v ?? '').replace(/\D/g, '');
  const sku = String(b?.sku ?? '').trim();
  const nome = String(b?.nome ?? '').trim();
  if (sku.length > 60) falha('SKU: no máximo 60 caracteres.');
  if (!nome) falha('Informe o nome do produto.');
  if (nome.length > 200) falha('Nome: no máximo 200 caracteres.');
  const unidade_id = idOuNull(b?.unidade_id) ?? falha('Escolha a unidade de medida.');
  const [[un]]: any = await pool.query('SELECT 1 FROM cad_produtos_unidades_medida WHERE id = ? AND grupo_id = ? AND ativo = 1', [unidade_id, grupo]);
  if (!un) falha('Unidade de medida não encontrada.');
  const gtin = dig(b?.codigo_barras);
  if (gtin && !gtinValido(gtin)) falha('Código de barras inválido: GTIN de 8, 12, 13 ou 14 dígitos com o dígito verificador correto (ou deixe em branco).');
  const ncm = dig(b?.ncm);
  if (ncm && ncm.length !== 8) falha('NCM deve ter 8 dígitos.');
  const cest = dig(b?.cest);
  if (cest && cest.length !== 7) falha('CEST deve ter 7 dígitos.');
  if (sku) {
    const [[ja]]: any = await pool.query('SELECT nome FROM cad_produtos WHERE grupo_id = ? AND sku = ? LIMIT 1', [grupo, sku]);
    if (ja) falha(`O SKU ${sku} já é do produto "${ja.nome}".`);
  }
  const custo = decimal(b?.preco_custo, 'Custo') ?? 0;
  // SKU em branco: SKU-<id com 6 dígitos>, trocado na mesma transação (a coluna é NOT NULL e única por grupo), como no erp-estoque
  return transacao(async (c) => {
    const [r]: any = await c.query('INSERT INTO cad_produtos SET ?', [{
      // Categoria e marca sem valor vão NULL (o padrão 0 da coluna quebra a FK de categoria), como no erp-estoque
      grupo_id: grupo, sku: sku || `tmp-${randomUUID()}`, nome, tipo_produto: 'simples', categoria_id: null, marca_id: null, unidade_id, codigo_barras: gtin || null, ncm: ncm || null, cest: cest || null,
      controla_lote: b?.controla_lote ? 1 : 0, preco_custo: custo, ativo: 1, pre_cadastro: 1,
    }]);
    const id = r.insertId as number;
    const final = sku || `SKU-${String(id).padStart(6, '0')}`; // padStart não corta id acima de 999999
    if (!sku) await c.query('UPDATE cad_produtos SET sku = ? WHERE id = ?', [final, id]).catch((e) => (e?.code === 'ER_DUP_ENTRY' ? falha(`O SKU ${final} já é de outro produto.`) : Promise.reject(e)));
    return { id, sku: final };
  });
}

const codigoRepetido =(e: any) => (e?.code === 'ER_DUP_ENTRY' ? falha('Este fornecedor já tem esse código ligado a outro produto.') : Promise.reject(e));

/** Grava e, se for o preferencial, desmarca os outros fornecedores do mesmo produto/variante */
async function gravar(grupo: number, v: Awaited<ReturnType<typeof lerVinculo>>, id?: string) {
  const c = await pool.getConnection();
  try {
    await c.beginTransaction();
    let novoId = Number(id);
    if (id) {
      const [res]: any = await c.query('UPDATE com_produtos_fornecedores SET ? WHERE id = ? AND grupo_id = ?', [v, id, grupo]).catch(codigoRepetido);
      if (!res.affectedRows) falha('Vínculo não encontrado.', 404);
    } else {
      const [res]: any = await c.query('INSERT INTO com_produtos_fornecedores SET ?', [{ ...v, grupo_id: grupo }]).catch(codigoRepetido);
      novoId = res.insertId;
    }
    if (v.preferencial) {
      await c.query(
        'UPDATE com_produtos_fornecedores SET preferencial = 0 WHERE grupo_id = ? AND produto_id = ? AND COALESCE(variante_id, 0) = ? AND id <> ?',
        [grupo, v.produto_id, v.variante_id ?? 0, novoId],
      );
    }
    await c.commit();
    return novoId;
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
}

export function createProdutosFornecedoresRouter() {
  const r = Router();

  // ?pessoa_id= e/ou ?produto_id= filtram (lista por fornecedor ou por produto)
  r.get('/produtos-fornecedores', rota(async (req, _res, s) => {
    const pessoa = idOuNull(req.query.pessoa_id);
    const produto = idOuNull(req.query.produto_id);
    const [linhas] = await pool.query(
      `${SELECT}${pessoa ? ' AND pf.pessoa_id = ?' : ''}${produto ? ' AND pf.produto_id = ?' : ''} ORDER BY fornecedor_nome, produto_nome`,
      [grupoDa(s), ...(pessoa ? [pessoa] : []), ...(produto ? [produto] : [])],
    );
    return linhas;
  }));

  // Variantes e embalagens ativas do produto, para os selects da tela; com ?pessoa_id=, os vínculos com esse
  // fornecedor (o pedido sugere embalagem, código e preço por eles)
  r.get('/produtos/:id/compra', rota(async (req, _res, s) => {
    const [[prod]]: any = await pool.query(
      "SELECT pr.id, pr.nome, pr.controla_lote, (pr.pre_cadastro = 1 AND pr.grupo_tributario_id IS NULL) AS pre_cadastro, pr.preco_custo, COALESCE(um.sigla, 'UN') AS unidade FROM cad_produtos pr LEFT JOIN cad_produtos_unidades_medida um ON um.id = pr.unidade_id WHERE pr.id = ? AND pr.grupo_id = ?",
      [req.params.id, grupoDa(s)],
    );
    if (!prod) falha('Produto não encontrado.', 404);
    const [variantes] = await pool.query('SELECT id, sku_variante, nome_adicional FROM cad_produtos_variantes WHERE produto_id = ? AND ativo = 1 ORDER BY nome_adicional', [prod.id]);
    const [embalagens] = await pool.query('SELECT id, sigla, descricao, fator, codigo_barras FROM cad_produtos_embalagens WHERE produto_id = ? AND ativo = 1 ORDER BY fator', [prod.id]);
    const pessoa = idOuNull(req.query.pessoa_id);
    const [vinculos] = pessoa
      ? await pool.query(
        'SELECT variante_id, embalagem_id, codigo_fornecedor, ultimo_preco, preferencial FROM com_produtos_fornecedores WHERE grupo_id = ? AND produto_id = ? AND pessoa_id = ? AND ativo = 1 ORDER BY preferencial DESC, variante_id IS NOT NULL, id',
        [grupoDa(s), prod.id, pessoa],
      )
      : [[]];
    return { ...prod, variantes, embalagens, vinculos };
  }));

  r.get('/produtos/unidades', rota(async (_req, _res, s) => {
    const [linhas] = await pool.query('SELECT id, sigla, nome FROM cad_produtos_unidades_medida WHERE grupo_id = ? AND ativo = 1 ORDER BY sigla', [grupoDa(s)]);
    return linhas;
  }));

  r.post('/produtos/pre-cadastro', rota(async (req, _res, s) => preCadastro(req.body, grupoDa(s))));

  r.post('/produtos-fornecedores', rota(async (req, _res, s) => ({ id: await gravar(grupoDa(s), await lerVinculo(req.body, grupoDa(s))) })));

  r.patch('/produtos-fornecedores/:id', rota(async (req, _res, s) => {
    await gravar(grupoDa(s), await lerVinculo(req.body, grupoDa(s)), req.params.id);
  }));

  // Sem movimentação ligada (nenhuma FK aponta para cá): apaga
  r.delete('/produtos-fornecedores/:id', rota(async (req, _res, s) => {
    const [res]: any = await pool.query('DELETE FROM com_produtos_fornecedores WHERE id = ? AND grupo_id = ?', [req.params.id, grupoDa(s)]);
    if (!res.affectedRows) falha('Vínculo não encontrado.', 404);
  }));

  return r;
}
