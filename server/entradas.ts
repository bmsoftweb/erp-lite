import { Router } from 'express';
import type { PoolConnection } from 'mysql2/promise';
import { hojeSql, inserirNumerado, masterPool as pool, transacao } from './db.js';
import { empresaDa, grupoDa } from './empresa.js';
import { dataIso, falha, idOuNull, rota } from './http.js';
import { PADRAO, SQL_LOCALIZACOES } from './configCompras.js';
import { RECEBIDO } from './pedidosCompra.js';
import { lerNfe, type Nfe } from './xmlNfe.js';
import { ehNfse, lerNfse, MODELO_NFSE, type Nfse } from './xmlNfse.js';
import { aPagarDe, RETENCOES } from '../lib/entrada.js';
import { avaliarItem, chaveNfeValida, custoUnitario, quantidadeEstoque, valorProduto } from '../lib/entrada.js';
import { saldoItem } from '../lib/pedido.js';
import { gerarParcelas } from '../lib/parcelas.js';
import type { SessionData } from './session.js';

/**
 * Entrada da nota do fornecedor (com_entradas), da filial: vem do XML (upload ou nfe_distribuicao do erp-nfe), associa
 * os produtos (de-para), vincula aos pedidos e confere. Enquanto pendente/em conferência se altera e se exclui; o
 * lançamento e o estorno no estoque ficam em server/estoque.ts. Os campos *_xml e os valores da nota nunca mudam depois da importação.
 */

type Con = Pick<PoolConnection, 'query'>;
const ABERTAS = ['pendente', 'em_conferencia'];
const PEDIDO_ABERTO = "p.status IN ('aprovado', 'enviado', 'parcial')";
const digitos = (v: unknown) => String(v ?? '').replace(/\D/g, '');

export async function regrasDa(c: Con, empresa: number) {
  const [[cfg]]: any = await c.query(
    'SELECT tolerancia_preco_pct, tolerancia_quantidade_pct, permite_entrada_sem_pedido, localizacao_padrao_id FROM com_config WHERE empresa_id = ?',
    [empresa],
  );
  return { ...PADRAO, localizacao_padrao_id: cfg?.localizacao_padrao_id ?? null };
}

interface Associacao { produto_id: number | null; variante_id: number | null; embalagem_id: number | null; fator: number; pedido_item_id: number | null }

/**
 * De-para do item, nesta ordem: vínculo do fornecedor (cProd), GTIN do produto, da variante, da embalagem (já com o
 * fator). Depois o pedido pelo xPed + nItemPed; sem produto achado, o item do pedido diz qual é.
 */
async function associar(c: Con, empresa: number, grupo: number, pessoa: number | null, it: any): Promise<Associacao> {
  let a: Omit<Associacao, 'pedido_item_id'> | null = null;
  if (pessoa && it.codigo_fornecedor) {
    const [[v]]: any = await c.query(
      'SELECT produto_id, variante_id, embalagem_id, fator FROM com_produtos_fornecedores WHERE grupo_id = ? AND pessoa_id = ? AND codigo_fornecedor = ? AND ativo = 1',
      [grupo, pessoa, it.codigo_fornecedor],
    );
    if (v) a = { ...v, fator: Number(v.fator) };
  }
  if (!a && it.gtin) {
    const [[g]]: any = await c.query(
      `SELECT * FROM (
         SELECT 1 AS ordem, p.id AS produto_id, NULL AS variante_id, NULL AS embalagem_id, 1 AS fator FROM cad_produtos p WHERE p.grupo_id = ? AND p.codigo_barras = ?
         UNION ALL SELECT 2, v.produto_id, v.id, NULL, 1 FROM cad_produtos_variantes v JOIN cad_produtos p ON p.id = v.produto_id WHERE p.grupo_id = ? AND v.codigo_barras = ?
         UNION ALL SELECT 3, e.produto_id, NULL, e.id, e.fator FROM cad_produtos_embalagens e JOIN cad_produtos p ON p.id = e.produto_id
                    WHERE p.grupo_id = ? AND e.codigo_barras = ? AND e.ativo = 1
       ) x ORDER BY ordem LIMIT 1`,
      [grupo, it.gtin, grupo, it.gtin, grupo, it.gtin],
    );
    if (g) a = { produto_id: g.produto_id, variante_id: g.variante_id, embalagem_id: g.embalagem_id, fator: Number(g.fator) };
  }
  const numero = 0;
  let ped: any = null;
  if (pessoa && numero && it.item_pedido_xml) {
    [[ped]] = await c.query<any>(
      `SELECT i.id, i.produto_id, i.variante_id, i.embalagem_id, i.fator FROM com_pedido_itens i JOIN com_pedidos p ON p.id = i.pedido_id
        WHERE p.empresa_id = ? AND p.pessoa_id = ? AND p.numero = ? AND i.item = ? AND ${PEDIDO_ABERTO}`,
      [empresa, pessoa, numero, it.item_pedido_xml],
    );
  }
  if (!a && ped) a = { produto_id: ped.produto_id, variante_id: ped.variante_id, embalagem_id: ped.embalagem_id, fator: Number(ped.fator) };
  a ??= { produto_id: null, variante_id: null, embalagem_id: null, fator: 1 };
  const mesmo = ped && ped.produto_id === a.produto_id && (ped.variante_id ?? null) === (a.variante_id ?? null);
  return { ...a, pedido_item_id: mesmo ? ped.id : null };
}

/** Quantidade de estoque, custo, quantidade no pedido, divergências e avisos de cada item (não grava). No uso e
 *  consumo o produto é opcional: item sem produto não diverge */
async function calcular(c: Con, empresa: number, itens: any[], usoConsumo = false) {
  const regras = await regrasDa(c, empresa);
  const ids = itens.map((i) => i.pedido_item_id).filter(Boolean);
  const [peds]: any = ids.length
    ? await c.query(`SELECT i.id, i.quantidade, i.fator, i.valor_total, ${RECEBIDO} AS recebido FROM com_pedido_itens i WHERE i.id IN (?)`, [ids])
    : [[]];
  return itens.map((it) => {
    const qtd = it.produto_id ? quantidadeEstoque(it.quantidade_xml, it.fator) : 0;
    const p = peds.find((x: any) => x.id === it.pedido_item_id);
    const a = avaliarItem({
      produto: !!it.produto_id || usoConsumo,
      qtdEstoque: qtd,
      valorLiquido: Number(it.valor_produto) - Number(it.valor_desconto),
      pedido: p ? { saldo: saldoItem(p), fator: Number(p.fator), preco: Number(p.valor_total) / Number(p.quantidade) } : null,
      regras,
    });
    return {
      quantidade_estoque: it.produto_id ? qtd : null,
      custo_unitario: it.produto_id ? custoUnitario(it, qtd) : null,
      quantidade_pedido: a.quantidadePedido,
      divergencia: a.divergencia.join(',') || null,
      avisos: a.avisos,
    };
  });
}

/** Regrava as colunas calculadas de todos os itens da entrada */
export async function recalcular(c: Con, entradaId: number, empresa: number) {
  const [itens]: any = await c.query('SELECT * FROM com_entrada_itens WHERE entrada_id = ?', [entradaId]);
  const [[e]]: any = await c.query('SELECT finalidade FROM com_entradas WHERE id = ?', [entradaId]);
  const calc = await calcular(c, empresa, itens, e?.finalidade === 'uso_consumo');
  for (const [k, it] of itens.entries()) {
    const { avisos: _, ...x } = calc[k];
    await c.query('UPDATE com_entrada_itens SET ? WHERE id = ?', [x, it.id]);
  }
}

/**
 * Lote pelo número (cria se não existir). A chave única de cad_produtos_lotes não pega variante NULL: o FOR UPDATE
 * segura a busca até o fim da transação para duas entradas não criarem o mesmo lote.
 */
export async function loteDe(c: Con, grupo: number, l: { produto_id: number; variante_id: number | null; numero: string; validade?: string | null; fabricacao?: string | null; fornecedor_id?: number | null; obs: string }) {
  const [[lote]]: any = await c.query(
    'SELECT id FROM cad_produtos_lotes WHERE produto_id = ? AND COALESCE(variante_id, 0) = ? AND numero_lote = ? ORDER BY id LIMIT 1 FOR UPDATE',
    [l.produto_id, l.variante_id ?? 0, l.numero],
  );
  if (lote) return lote.id as number;
  const [r]: any = await c.query('INSERT INTO cad_produtos_lotes SET ?', [{
    grupo_id: grupo, codigo: l.numero.slice(0, 100), numero_lote: l.numero.slice(0, 80), produto_id: l.produto_id, variante_id: l.variante_id,
    fornecedor_id: l.fornecedor_id ?? 0, data_validade: l.validade ?? null, data_fabricacao: l.fabricacao ?? null, observacao: l.obs,
  }]);
  return r.insertId as number;
}

/**
 * Associação confirmada vira (ou atualiza) o vínculo do fornecedor: a próxima nota já vem associada. No lançamento
 * leva junto o último preço (por unidade da nota, líquido de desconto) e a data da compra.
 */
export async function gravarVinculo(c: Con, grupo: number, pessoa: number, it: any, compra?: { preco: number; data: string }) {
  await c.query(
    `INSERT INTO com_produtos_fornecedores (grupo_id, pessoa_id, codigo_fornecedor, produto_id, variante_id, embalagem_id, fator, descricao_fornecedor,
       unidade_fornecedor, ultimo_preco, ultima_compra_em, ativo)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
     ON DUPLICATE KEY UPDATE produto_id = VALUES(produto_id), variante_id = VALUES(variante_id), embalagem_id = VALUES(embalagem_id), fator = VALUES(fator),
       descricao_fornecedor = VALUES(descricao_fornecedor), unidade_fornecedor = VALUES(unidade_fornecedor), ativo = 1,
       ultimo_preco = COALESCE(VALUES(ultimo_preco), ultimo_preco), ultima_compra_em = COALESCE(VALUES(ultima_compra_em), ultima_compra_em)`,
    [grupo, pessoa, it.codigo_fornecedor, it.produto_id, it.variante_id, it.embalagem_id, it.fator, it.descricao_xml, it.unidade_xml, compra?.preco ?? null, compra?.data ?? null],
  );
}

/** Modelos da nota digitada: NF-e sem o XML em mãos, nota fiscal modelo 1/1A (papel), nota de produtor rural e NFS-e */
const MODELOS_DIGITADOS = ['55', '01', '04', MODELO_NFSE];

/** Cabeçalho da nota digitada (origem manual), validado: fornecedor do grupo, número, série, emissão e a chave da NF-e */
async function cabecalhoDigitado(c: Con, s: SessionData, b: any, entradaId: number | null) {
  const pessoa_id = idOuNull(b.pessoa_id) ?? falha('Escolha o fornecedor.');
  const [[f]]: any = await c.query(
    'SELECT cpf_cnpj, nome FROM cad_pessoas WHERE id = ? AND grupo_id = ? AND is_fornecedor = 1 AND date_delete IS NULL', [pessoa_id, grupoDa(s)],
  );
  if (!f) falha('Fornecedor não encontrado neste grupo.');
  const modelo = String(b.modelo ?? '');
  if (!MODELOS_DIGITADOS.includes(modelo)) falha('Escolha o modelo da nota.');
  const servico = modelo === MODELO_NFSE;
  const numero_nf = Number(b.numero_nf);
  // nNFSe tem até 13 dígitos
  if (!(Number.isInteger(numero_nf) && numero_nf > 0 && numero_nf <= (servico ? 9999999999999 : 999999999))) falha('Informe o número da nota.');
  const serie = String(b.serie ?? '').trim().slice(0, 3) || null;
  const data_emissao = dataIso(b.data_emissao, 'Emissão');
  if (data_emissao > (await hojeSql(c))) falha('A emissão não pode ser futura.');
  const doc = digitos(f.cpf_cnpj);
  // NFS-e: 50 posições, a inscrição do prestador pode ter letras (CNPJ alfanumérico)
  const chave = (servico ? String(b.chave ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '') : digitos(b.chave)) || null;
  if (chave && servico) {
    if (!/^[0-9]{9}[0-9A-Z]{14}[0-9]{27}$/.test(chave)) falha('Chave de acesso da NFS-e inválida: confira as 50 posições.');
    if (doc.length === 14 && chave.slice(9, 23) !== doc) falha('A chave de acesso é de outro prestador (o CNPJ não é o do fornecedor).');
  } else if (chave) {
    if (modelo !== '55') falha('Chave de acesso só na NF-e (modelo 55) e na NFS-e.');
    if (!chaveNfeValida(chave)) falha('Chave de acesso inválida: confira os 44 dígitos.');
    if (doc.length === 14 && chave.slice(6, 20) !== doc) falha('A chave de acesso é de outro emitente (o CNPJ não é o do fornecedor).');
  }
  const [[ja]]: any = await c.query(
    `SELECT numero FROM com_entradas WHERE empresa_id = ? AND id <> ?
        AND ((pessoa_id = ? AND modelo = ? AND COALESCE(serie, '') = ? AND numero_nf = ?) OR chave = ?)`,
    [empresaDa(s), entradaId ?? 0, pessoa_id, modelo, serie ?? '', numero_nf, chave],
  );
  if (ja) falha(`Esta nota já tem a entrada ${ja.numero}.`, 409);
  return { pessoa_id, emitente_cnpj: doc.slice(0, 14) || null, emitente_nome: String(f.nome ?? '').slice(0, 120), modelo, numero_nf, serie, data_emissao, chave };
}

/** Valor em reais digitado no item: não negativo, em centavos */
const reais = (v: unknown, rot: string) => {
  const n = Math.round(Number(v || 0) * 100) / 100;
  return n >= 0 ? n : falha(`${rot}: valor inválido.`);
};

/** Entrada da filial, travada; só pendente ou em conferência */
async function entradaAberta(c: Con, id: unknown, empresa: number, acao: string) {
  const [[e]]: any = await c.query('SELECT * FROM com_entradas WHERE id = ? AND empresa_id = ? FOR UPDATE', [id, empresa]);
  if (!e) falha('Entrada não encontrada.', 404);
  if (!ABERTAS.includes(e.status)) falha(`A entrada ${e.numero} está ${e.status}: não pode ${acao}.`, 409);
  return e;
}

async function importar(c: PoolConnection, s: SessionData, xml: string, distribuicao: number | null) {
  const empresa = empresaDa(s);
  const grupo = grupoDa(s);
  let n: Nfe | Nfse;
  try {
    n = ehNfse(xml) ? lerNfse(xml) : lerNfe(xml);
  } catch (e: any) {
    return falha(e.message);
  }
  const servico = n.modelo === MODELO_NFSE;
  if (n.modelo !== '55' && !servico) falha('Só NF-e (modelo 55) ou NFS-e do Padrão Nacional entram por aqui.');
  const [[emp]]: any = await c.query('SELECT cnpj FROM sys_empresas WHERE id = ?', [empresa]);
  if (digitos(emp?.cnpj) !== n.destinatario_doc) falha(`A nota não é para esta empresa: o destinatário é ${n.destinatario_doc || 'outro'}.`);
  const [[ja]]: any = await c.query('SELECT numero FROM com_entradas WHERE empresa_id = ? AND chave = ?', [empresa, n.chave]);
  if (ja) falha(`Esta nota já tem a entrada ${ja.numero}.`, 409);
  const [[forn]]: any = await c.query(
    'SELECT id FROM cad_pessoas WHERE grupo_id = ? AND cpf_cnpj = ? AND is_fornecedor = 1 AND date_delete IS NULL LIMIT 1',
    [grupo, n.emitente.doc],
  );
  const pessoa = forn?.id ?? null;
  const regras = await regrasDa(c, empresa);

  const ent = await inserirNumerado(c, 'com_entradas', {
    pessoa_id: pessoa, emitente_cnpj: n.emitente.doc, emitente_nome: n.emitente.nome.slice(0, 120), chave: n.chave, modelo: n.modelo,
    numero_nf: n.numero_nf, serie: n.serie.slice(0, 3), natureza: n.natureza, data_emissao: n.data_emissao || null, data_entrada: await hojeSql(c),
    status: 'pendente', origem: distribuicao ? 'distribuicao' : 'upload', nfe_distribuicao_id: servico ? null : distribuicao,
    // NFS-e: serviço não entra no estoque (uso e consumo) e traz as retenções
    ...(servico ? { finalidade: 'uso_consumo', localizacao_id: null, ...(n as Nfse).retencoes } : { localizacao_id: regras.localizacao_padrao_id ?? null }),
    ...n.totais, xml, usuario_id: s.userId ?? null,
  }, empresa).catch((e) => (e?.code === 'ER_DUP_ENTRY' ? falha('Esta nota acabou de ser importada por outro usuário.', 409) : Promise.reject(e)));

  for (const it of n.itens) {
    const a = await associar(c, empresa, grupo, pessoa, it);
    await c.query('INSERT INTO com_entrada_itens SET ?', [{ ...it, tributos: JSON.stringify(it.tributos), ...a, entrada_id: ent.id }]);
  }
  await recalcular(c, ent.id, empresa);

  // Parcelas: as duplicatas do XML; sem elas, pela condição do pedido vinculado
  let parcelas = n.duplicatas.filter((d) => d.vencimento && d.valor > 0)
    .map((d, k) => ({ numero: k + 1, documento: d.documento || null, vencimento: d.vencimento, forma_pagamento: null as string | null, valor: d.valor }));
  if (!parcelas.length) {
    const [[cp]]: any = await c.query(
      `SELECT cp.prazos, cp.forma_pagamento FROM com_entrada_itens ei JOIN com_pedido_itens i ON i.id = ei.pedido_item_id JOIN com_pedidos p ON p.id = i.pedido_id
         JOIN com_condicoes_pagamento cp ON cp.id = p.condicao_pagamento_id WHERE ei.entrada_id = ? ORDER BY ei.item LIMIT 1`,
      [ent.id],
    );
    // A pagar = total − retenções (NFS-e); na NF-e, o total
    const aPagar = servico ? aPagarDe({ ...n.totais, ...(n as Nfse).retencoes }) : n.totais.valor_total;
    if (cp && n.data_emissao) parcelas = gerarParcelas(cp.prazos, aPagar, n.data_emissao, cp.forma_pagamento).map((p) => ({ ...p, documento: null }));
  }
  for (const p of parcelas) await c.query('INSERT INTO com_entrada_parcelas SET ?', [{ ...p, entrada_id: ent.id }]);
  return ent;
}

export function createEntradasRouter() {
  const r = Router();

  r.get('/entradas', rota(async (req, _res, s) => {
    const filtros: string[] = [];
    const args: unknown[] = [empresaDa(s)];
    if (req.query.de) (filtros.push('e.data_entrada >= ?'), args.push(dataIso(req.query.de, 'De')));
    if (req.query.ate) (filtros.push('e.data_entrada <= ?'), args.push(dataIso(req.query.ate, 'Até')));
    if (req.query.status) (filtros.push('e.status = ?'), args.push(String(req.query.status)));
    const [linhas] = await pool.query(
      `SELECT e.id, e.numero, e.data_entrada, e.data_emissao, e.numero_nf, e.serie, e.status, e.valor_total, e.origem, e.emitente_cnpj, e.finalidade,
              (SELECT COUNT(*) FROM com_entrada_parcelas x WHERE x.entrada_id = e.id) AS parcelas,
              COALESCE(NULLIF(f.nome_fantasia, ''), f.nome, e.emitente_nome) AS fornecedor,
              (SELECT COUNT(*) FROM com_entrada_itens i WHERE i.entrada_id = e.id AND i.divergencia IS NOT NULL AND i.divergencia <> '') AS divergencias
         FROM com_entradas e LEFT JOIN cad_pessoas f ON f.id = e.pessoa_id
        WHERE e.empresa_id = ? ${filtros.map((f) => `AND ${f}`).join(' ')}
        ORDER BY e.numero DESC
        LIMIT 1000`,
      args,
    );
    return linhas;
  }));

  /** Notas da filial baixadas pelo erp-nfe (distribuição DF-e) que ainda não têm entrada */
  r.get('/entradas/distribuicao', rota(async (_req, _res, s) => {
    const [linhas]: any = await pool.query(
      `SELECT d.id, d.chave, d.emitente_nome, d.valor, DATE_FORMAT(d.data_documento, '%Y-%m-%d') AS data_documento, d.manifestado,
              (d.xml LIKE '%<infNFe%') AS completo
         FROM nfe_distribuicao d
        WHERE d.empresa_id = ? AND d.chave IS NOT NULL AND (d.schema_doc LIKE 'procNFe%' OR d.schema_doc LIKE 'resNFe%')
          AND NOT EXISTS (SELECT 1 FROM com_entradas e WHERE e.empresa_id = d.empresa_id AND e.chave = d.chave)
        ORDER BY d.data_documento DESC, d.id DESC
        LIMIT 500`,
      [empresaDa(s)],
    );
    // A mesma nota pode ter vindo como resumo e depois completa (NSUs diferentes): fica a completa
    const porChave = new Map<string, any>();
    for (const l of linhas) if (!porChave.has(l.chave) || (Number(l.completo) && !Number(porChave.get(l.chave).completo))) porChave.set(l.chave, l);
    return [...porChave.values()];
  }));

  /** { xml } do upload ou { distribuicao_id } de uma nota baixada pelo erp-nfe */
  r.post('/entradas/importar', rota(async (req, _res, s) => {
    const distribuicao = idOuNull(req.body?.distribuicao_id);
    let xml = String(req.body?.xml ?? '');
    if (distribuicao) {
      const [[d]]: any = await pool.query('SELECT xml FROM nfe_distribuicao WHERE id = ? AND empresa_id = ?', [distribuicao, empresaDa(s)]);
      if (!d) falha('Nota não encontrada nas baixadas da SEFAZ.', 404);
      if (!String(d.xml ?? '').includes('<infNFe')) falha('Só o resumo desta nota foi baixado: manifeste a ciência em Fiscal › NF-e e NFC-e e busque de novo na SEFAZ.');
      xml = d.xml;
    }
    // NFS-e baixada do ADN (Baixar XMLs, aba NFS-e)
    const nfse = idOuNull(req.body?.nfse_distribuicao_id);
    if (nfse) {
      const [[d]]: any = await pool.query("SELECT xml FROM nfse_distribuicao WHERE id = ? AND empresa_id = ? AND tipo = 'NFSE'", [nfse, empresaDa(s)]);
      if (!d) falha('NFS-e não encontrada nos XMLs baixados desta filial.', 404);
      xml = d.xml;
    }
    if (!xml.trim()) falha('Escolha o arquivo XML da nota.');
    return transacao((c) => importar(c, s, xml, distribuicao || nfse));
  }));

  /** Nota sem XML (papel, produtor, NF-e sem o arquivo): cria só o cabeçalho; os itens vêm na conferência (PUT) */
  r.post('/entradas/manual', rota(async (req, _res, s) => transacao(async (c) => {
    const empresa = empresaDa(s);
    const cab = await cabecalhoDigitado(c, s, req.body ?? {}, null);
    const regras = await regrasDa(c, empresa);
    const servico = cab.modelo === MODELO_NFSE;
    return inserirNumerado(c, 'com_entradas', {
      ...cab, data_entrada: await hojeSql(c), status: 'pendente', origem: 'manual', usuario_id: s.userId ?? null,
      // Serviço não entra no estoque
      ...(servico ? { finalidade: 'uso_consumo', localizacao_id: null } : { localizacao_id: regras.localizacao_padrao_id ?? null }),
    }, empresa);
  })));

  r.get('/entradas/:id', rota(async (req, _res, s) => {
    const empresa = empresaDa(s);
    const [[e]]: any = await pool.query(
      `SELECT e.*, COALESCE(NULLIF(f.nome_fantasia, ''), f.nome) AS fornecedor, l.codigo AS localizacao_codigo
         FROM com_entradas e LEFT JOIN cad_pessoas f ON f.id = e.pessoa_id LEFT JOIN cad_produtos_localizacoes l ON l.id = e.localizacao_id
        WHERE e.id = ? AND e.empresa_id = ?`,
      [req.params.id, empresa],
    );
    if (!e) falha('Entrada não encontrada.', 404);
    delete e.xml;
    const aberta = ABERTAS.includes(e.status);
    // Sem fornecedor: o emitente já está cadastrado (só falta marcar como fornecedor)?
    const [[pessoa]]: any = e.pessoa_id ? [[null]] : await pool.query(
      'SELECT id, nome FROM cad_pessoas WHERE grupo_id = ? AND cpf_cnpj = ? AND date_delete IS NULL LIMIT 1', [grupoDa(s), e.emitente_cnpj],
    );
    const [itens]: any = await pool.query(
      `SELECT i.*, pr.nome AS produto_nome, pr.controla_lote, (pr.pre_cadastro = 1 AND pr.grupo_tributario_id IS NULL) AS pre_cadastro, COALESCE(um.sigla, 'UN') AS unidade_produto, lt.numero_lote, lt.data_validade AS lote_validade,
              pi.item AS pedido_item, pp.numero AS pedido_numero
         FROM com_entrada_itens i
         LEFT JOIN cad_produtos pr ON pr.id = i.produto_id
         LEFT JOIN cad_produtos_unidades_medida um ON um.id = pr.unidade_id
         LEFT JOIN cad_produtos_lotes lt ON lt.id = i.lote_id
         LEFT JOIN com_pedido_itens pi ON pi.id = i.pedido_item_id
         LEFT JOIN com_pedidos pp ON pp.id = pi.pedido_id
        WHERE i.entrada_id = ? ORDER BY i.item`,
      [e.id],
    );
    const usoConsumo = e.finalidade === 'uso_consumo';
    const calc = aberta ? await calcular(pool, empresa, itens, usoConsumo) : [];
    const ids = [...new Set(itens.map((i: any) => i.produto_id).filter(Boolean))];
    const [vars]: any = ids.length ? await pool.query('SELECT id, produto_id, nome_adicional, ativo FROM cad_produtos_variantes WHERE produto_id IN (?) ORDER BY nome_adicional', [ids]) : [[]];
    const [embs]: any = ids.length ? await pool.query('SELECT id, produto_id, sigla, fator FROM cad_produtos_embalagens WHERE produto_id IN (?) ORDER BY fator', [ids]) : [[]];
    // Itens em aberto dos pedidos do fornecedor: a tela sugere e filtra por produto
    const [pedidos]: any = e.pessoa_id ? await pool.query(
      `SELECT i.id, i.item, i.produto_id, i.variante_id, i.embalagem_id, i.quantidade, i.unidade, i.fator, i.preco_unitario, i.valor_desconto,
              i.valor_total, p.numero, cp.nome AS condicao, cp.prazos,
              cp.forma_pagamento, ${RECEBIDO} AS recebido
         FROM com_pedido_itens i JOIN com_pedidos p ON p.id = i.pedido_id LEFT JOIN com_condicoes_pagamento cp ON cp.id = p.condicao_pagamento_id
        WHERE p.empresa_id = ? AND p.pessoa_id = ? AND ${PEDIDO_ABERTO}
        ORDER BY p.numero, i.item`,
      [empresa, e.pessoa_id],
    ) : [[]];
    const [parcelas] = await pool.query('SELECT numero, documento, vencimento, forma_pagamento, valor FROM com_entrada_parcelas WHERE entrada_id = ? ORDER BY numero', [e.id]);
    const [localizacoes] = await pool.query(SQL_LOCALIZACOES, [empresa]);
    return {
      ...e,
      emitente_cadastrado: pessoa ?? null,
      itens: itens.map((i: any, k: number) => {
        const { tributos: _, ...it } = i;
        const avisos = [...(calc[k]?.avisos ?? [])];
        if (aberta && !usoConsumo && Number(i.controla_lote) && !i.lote_xml && !i.lote_id) avisos.push('Produto com lote: informe o lote.');
        if (aberta && !usoConsumo && i.produto_id && !i.variante_id && vars.some((v: any) => v.produto_id === i.produto_id && Number(v.ativo))) avisos.push('Escolha a variação.');
        return {
          ...it, ...(calc[k] ? { ...calc[k], avisos } : { avisos }),
          variantes: vars.filter((v: any) => v.produto_id === i.produto_id), embalagens: embs.filter((x: any) => x.produto_id === i.produto_id),
        };
      }),
      pedidos: [],
      parcelas,
      localizacoes,
    };
  }));

  /** Conferência: associação dos produtos, pedidos, lote digitado, data, localização e parcelas */
  r.put('/entradas/:id', rota(async (req, _res, s) => {
    const empresa = empresaDa(s);
    const grupo = grupoDa(s);
    const b = req.body ?? {};
    await transacao(async (c) => {
      const e = await entradaAberta(c, req.params.id, empresa, 'ser alterada');
      // Finalidade antes do recálculo: no uso e consumo o item sem produto não diverge
      const servico = e.modelo === MODELO_NFSE;
      const finalidade = servico || b.finalidade === 'uso_consumo' ? 'uso_consumo' : 'revenda';
      await c.query('UPDATE com_entradas SET finalidade = ? WHERE id = ?', [finalidade, e.id]);
      const digitada = e.origem === 'manual';
      if (digitada) {
        const cab = await cabecalhoDigitado(c, s, b, e.id);
        await c.query('UPDATE com_entradas SET ? WHERE id = ?', [cab, e.id]);
        Object.assign(e, cab);
      }
      const hoje = await hojeSql(c);
      const data_entrada = dataIso(b.data_entrada, 'Data de entrada');
      if (data_entrada > hoje) falha('A data de entrada não pode ser futura.');
      if (e.data_emissao && data_entrada < e.data_emissao) falha('A data de entrada não pode ser anterior à emissão da nota.');
      const localizacao_id = idOuNull(b.localizacao_id);
      if (localizacao_id) {
        const [ok]: any = await c.query(`${SQL_LOCALIZACOES.replace(' ORDER BY codigo', '')} AND id = ?`, [empresa, localizacao_id]);
        if (!ok.length) falha('Localização: escolha uma localização física desta filial.');
      }

      const enviados: any[] = Array.isArray(b.itens) ? b.itens : [];
      const ids = [...new Set(enviados.map((i) => idOuNull(i.produto_id)).filter(Boolean))];
      const [prods]: any = ids.length ? await c.query(
        `SELECT p.id, p.controla_lote, p.nome, COALESCE(um.sigla, 'UN') AS unidade FROM cad_produtos p
           LEFT JOIN cad_produtos_unidades_medida um ON um.id = p.unidade_id WHERE p.id IN (?) AND p.grupo_id = ?`,
        [ids, grupo],
      ) : [[]];
      if (prods.length !== ids.length) falha('Produto não encontrado neste grupo.');
      const [vars]: any = ids.length ? await c.query('SELECT id, produto_id FROM cad_produtos_variantes WHERE produto_id IN (?)', [ids]) : [[]];
      const [embs]: any = ids.length ? await c.query('SELECT id, produto_id, sigla, fator FROM cad_produtos_embalagens WHERE produto_id IN (?)', [ids]) : [[]];

      // Nota digitada: os itens da tela substituem os gravados (inclui, altera e tira); os valores digitados ficam nas
      // colunas *_xml, como se viessem da nota. O produto, a embalagem e o pedido seguem pela conferência abaixo.
      if (digitada) {
        if (!enviados.length) falha('Inclua pelo menos um item.');
        for (const i of enviados) if (!Number(i.id)) i.id = null; // item novo da tela vem com id 0
        const ficam = enviados.map((i) => idOuNull(i.id)).filter(Boolean);
        await c.query('DELETE FROM com_entrada_itens WHERE entrada_id = ? AND id NOT IN (?)', [e.id, ficam.length ? ficam : [0]]);
        const [[mx]]: any = await c.query('SELECT COALESCE(MAX(item), 0) AS item FROM com_entrada_itens WHERE entrada_id = ?', [e.id]);
        let proximo = Number(mx.item);
        for (const [k, it] of enviados.entries()) {
          const rot = `Item ${k + 1}`;
          // NFS-e: o serviço vai pela descrição; o produto é opcional
          const prod = prods.find((x: any) => x.id === idOuNull(it.produto_id)) ?? (servico ? null : falha(`${rot}: escolha o produto.`));
          const emb = prod && embs.find((x: any) => x.id === idOuNull(it.embalagem_id) && x.produto_id === prod.id);
          const descricao = servico ? String(it.descricao_xml ?? '').trim() || prod?.nome || falha(`${rot}: descreva o serviço.`) : prod.nome;
          const quantidade = Number(it.quantidade_xml);
          if (!(quantidade > 0 && quantidade < 1e11)) falha(`${rot}: informe a quantidade.`);
          const preco = Number(it.preco_unitario_xml);
          if (!(preco >= 0 && preco < 1e11)) falha(`${rot}: preço unitário inválido.`);
          const valores = {
            descricao_xml: String(descricao ?? '').slice(0, 120), unidade_xml: String(emb?.sigla ?? prod?.unidade ?? 'UN').slice(0, 6),
            quantidade_xml: quantidade, preco_unitario_xml: preco, valor_produto: valorProduto(quantidade, preco),
            valor_desconto: reais(it.valor_desconto, `${rot}: desconto`), valor_frete: reais(it.valor_frete, `${rot}: frete`),
            valor_seguro: reais(it.valor_seguro, `${rot}: seguro`), valor_outras: reais(it.valor_outras, `${rot}: outras despesas`),
            valor_ipi: reais(it.valor_ipi, `${rot}: IPI`), valor_icms_st: reais(it.valor_icms_st, `${rot}: ICMS ST`),
          };
          if (valores.valor_desconto > valores.valor_produto) falha(`${rot}: o desconto passa o valor do produto.`);
          const id = idOuNull(it.id);
          if (id) await c.query('UPDATE com_entrada_itens SET ? WHERE id = ? AND entrada_id = ?', [valores, id, e.id]);
          else it.id = ((await c.query('INSERT INTO com_entrada_itens SET ?', [{ ...valores, entrada_id: e.id, item: ++proximo }])) as any)[0].insertId;
        }
        // Renumera 1, 2, 3… sem buraco do item tirado (crescente: o número novo nunca é de outra linha ainda não renumerada)
        await c.query('SET @n = 0');
        await c.query('UPDATE com_entrada_itens SET item = (@n := @n + 1) WHERE entrada_id = ? ORDER BY item', [e.id]);
      }

      const [rows]: any = await c.query('SELECT * FROM com_entrada_itens WHERE entrada_id = ? ORDER BY item', [e.id]);
      const pedIds = enviados.map((i) => idOuNull(i.pedido_item_id)).filter(Boolean);
      const [peds]: any = pedIds.length && e.pessoa_id ? await c.query(
        `SELECT i.id, i.produto_id, i.variante_id FROM com_pedido_itens i JOIN com_pedidos p ON p.id = i.pedido_id
          WHERE i.id IN (?) AND p.empresa_id = ? AND p.pessoa_id = ? AND ${PEDIDO_ABERTO}`,
        [pedIds, empresa, e.pessoa_id],
      ) : [[]];

      for (const row of rows) {
        const it = enviados.find((x) => Number(x.id) === row.id);
        if (!it) continue;
        const rot = `Item ${row.item}`;
        const produto_id = idOuNull(it.produto_id);
        const variante_id = produto_id ? idOuNull(it.variante_id) : null;
        const embalagem_id = produto_id ? idOuNull(it.embalagem_id) : null;
        if (variante_id && !vars.some((v: any) => v.id === variante_id && v.produto_id === produto_id)) falha(`${rot}: a variação não é deste produto.`);
        const emb = embalagem_id ? embs.find((x: any) => x.id === embalagem_id && x.produto_id === produto_id) ?? falha(`${rot}: a embalagem não é deste produto.`) : null;
        // Digitada sem embalagem: a quantidade já está na unidade do produto
        const fator = emb ? Number(emb.fator) : digitada ? 1 : Number(it.fator);
        if (produto_id && !(fator > 0 && fator < 1e11)) falha(`${rot}: informe o fator (quantas unidades de estoque vêm em 1 ${row.unidade_xml || 'unidade da nota'}).`);
        const pedido_item_id = produto_id ? idOuNull(it.pedido_item_id) : null;
        if (pedido_item_id) {
          const p = peds.find((x: any) => x.id === pedido_item_id);
          if (!p) falha(`${rot}: item de pedido inválido (outro fornecedor ou pedido fechado).`);
          if (p.produto_id !== produto_id || (p.variante_id ?? null) !== variante_id) falha(`${rot}: o item do pedido é de outro produto ou variante.`);
        }
        // Lote digitado: só para produto com lote e sem rastro no XML (o do XML se resolve no lançamento)
        let lote_id: number | null = null;
        const prod = prods.find((x: any) => x.id === produto_id);
        const numeroLote = String(it.lote_numero ?? '').trim();
        if (prod && Number(prod.controla_lote) && !row.lote_xml && numeroLote) {
          lote_id = await loteDe(c, grupo, {
            produto_id: produto_id!, variante_id, numero: numeroLote, validade: it.lote_validade ? dataIso(it.lote_validade, `${rot}: validade do lote`) : null,
            fornecedor_id: e.pessoa_id, obs: `Criado pela entrada de nota ${e.numero}`,
          });
        }
        await c.query('UPDATE com_entrada_itens SET ? WHERE id = ?', [{ produto_id, variante_id, embalagem_id, fator: produto_id ? fator : 1, pedido_item_id, lote_id }, row.id]);

        // Associação confirmada vira (ou atualiza) o vínculo do fornecedor: a próxima nota já vem associada
        if (produto_id && e.pessoa_id && row.codigo_fornecedor) {
          await gravarVinculo(c, grupo, e.pessoa_id, { ...row, produto_id, variante_id, embalagem_id, fator });
        }
      }
      await recalcular(c, e.id, empresa);
      if (digitada) {
        await c.query(
          `UPDATE com_entradas e JOIN (
             SELECT SUM(valor_produto) p, SUM(valor_desconto) d, SUM(valor_frete) f, SUM(valor_seguro) s, SUM(valor_outras) o, SUM(valor_ipi) i, SUM(valor_icms_st) st
               FROM com_entrada_itens WHERE entrada_id = ?) t
           SET e.valor_produtos = t.p, e.valor_desconto = t.d, e.valor_frete = t.f, e.valor_seguro = t.s, e.valor_outras = t.o, e.valor_ipi = t.i,
               e.valor_icms_st = t.st, e.valor_total = t.p - t.d + t.f + t.s + t.o + t.i + t.st
           WHERE e.id = ?`,
          [e.id, e.id],
        );
        // NFS-e digitada: retenções da tela (na do XML elas vêm da nota e não mudam)
        if (servico) {
          const ret = Object.fromEntries(RETENCOES.map(([campo, rot]) => [campo, reais(b[campo], `Retenção de ${rot}`)]));
          const [[t]]: any = await c.query('SELECT valor_total FROM com_entradas WHERE id = ?', [e.id]);
          if (aPagarDe({ valor_total: t.valor_total, ...ret }) < 0) falha('As retenções passam o total da nota.');
          await c.query('UPDATE com_entradas SET ? WHERE id = ?', [ret, e.id]);
        }
      }

      const parcelas: any[] = Array.isArray(b.parcelas) ? b.parcelas : [];
      await c.query('DELETE FROM com_entrada_parcelas WHERE entrada_id = ?', [e.id]);
      for (const [k, p] of parcelas.entries()) {
        if (!(Number(p.valor) > 0)) falha(`Parcela ${k + 1}: valor inválido.`);
        await c.query('INSERT INTO com_entrada_parcelas SET ?', [{
          entrada_id: e.id, numero: k + 1, documento: String(p.documento ?? '').trim().slice(0, 60) || null,
          vencimento: dataIso(p.vencimento, `Parcela ${k + 1}`), forma_pagamento: p.forma_pagamento ? String(p.forma_pagamento).slice(0, 30) : null, valor: Number(p.valor),
        }]);
      }
      await c.query("UPDATE com_entradas SET data_entrada = ?, localizacao_id = ?, observacoes = ?, status = 'em_conferencia' WHERE id = ?",
        [data_entrada, localizacao_id, String(b.observacoes ?? '').trim() || null, e.id]);
    });
  }));

  /** Emitente sem cadastro de fornecedor: marca a pessoa do mesmo CNPJ como fornecedor ou cadastra com os dados do XML */
  r.post('/entradas/:id/fornecedor', rota(async (req, _res, s) => {
    const empresa = empresaDa(s);
    const grupo = grupoDa(s);
    return transacao(async (c) => {
      const e = await entradaAberta(c, req.params.id, empresa, 'ser alterada');
      if (e.pessoa_id) falha('A nota já tem fornecedor.');
      const em = (e.modelo === MODELO_NFSE ? lerNfse : lerNfe)(e.xml).emitente;
      const [[p]]: any = await c.query('SELECT id FROM cad_pessoas WHERE grupo_id = ? AND cpf_cnpj = ? AND date_delete IS NULL LIMIT 1', [grupo, em.doc]);
      let pessoa = p?.id as number | undefined;
      if (pessoa) {
        await c.query('UPDATE cad_pessoas SET is_fornecedor = 1, atualizado_por = ? WHERE id = ?', [s.userId ?? null, pessoa]);
      } else {
        const [[cid]]: any = em.cidade_ibge ? await c.query('SELECT id FROM cad_cidades WHERE codigo_ibge = ? LIMIT 1', [em.cidade_ibge]) : [[null]];
        const [r2]: any = await c.query('INSERT INTO cad_pessoas SET ?', [{
          grupo_id: grupo, tipo_pessoa: em.doc.length === 14 ? 'J' : 'F', cpf_cnpj: em.doc, nome: em.nome.slice(0, 50),
          nome_fantasia: (em.fantasia || em.nome).slice(0, 150), ie: em.ie?.slice(0, 20) ?? null, crt: ['1', '2', '3', '4'].includes(em.crt ?? '') ? em.crt : null,
          logradouro: em.logradouro.slice(0, 100) || null, numero: em.numero.slice(0, 7) || null, complemento: em.complemento.slice(0, 60) || null,
          bairro: em.bairro.slice(0, 50) || null, cep: em.cep.slice(0, 8) || null, cidade_ibge: em.cidade_ibge || null, cidade_nome: em.cidade_nome.slice(0, 100) || null,
          cidade_uf: em.uf || null, cidade_id: cid?.id ?? null, fone_principal: em.fone.slice(0, 20) || null, is_fornecedor: 1,
          observacoes: `Cadastrado pela entrada de nota ${e.numero}`, criado_por: s.userId ?? null, atualizado_por: s.userId ?? null,
        }]);
        pessoa = r2.insertId as number;
      }
      await c.query('UPDATE com_entradas SET pessoa_id = ? WHERE id = ?', [pessoa, e.id]);
      // Com o fornecedor, o de-para pelo código dele e o pedido pelo xPed passam a valer para os itens sem produto
      const [itens]: any = await c.query('SELECT * FROM com_entrada_itens WHERE entrada_id = ? AND produto_id IS NULL', [e.id]);
      for (const it of itens) await c.query('UPDATE com_entrada_itens SET ? WHERE id = ?', [await associar(c, empresa, grupo, pessoa!, it), it.id]);
      await recalcular(c, e.id, empresa);
      return { pessoa_id: pessoa };
    });
  }));

  // Sem movimentação ainda: apaga com itens e parcelas (CASCADE); o XML pode ser importado de novo
  r.delete('/entradas/:id', rota(async (req, _res, s) => {
    await transacao(async (c) => {
      const e = await entradaAberta(c, req.params.id, empresaDa(s), 'ser excluída');
      await c.query('DELETE FROM com_entradas WHERE id = ?', [e.id]);
    });
  }));

  return r;
}
