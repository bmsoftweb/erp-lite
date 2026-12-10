/**
 * Teste de ponta a ponta contra o servidor rodando, no banco de testes (BANCO, abaixo) e numa empresa de demonstração dele.
 * O servidor acha o banco pelo login (bmsoft.login_banco), como em produção: o MYSQL_DATABASE do .env tem de ser outro.
 * Uso: npm run teste -- <porta>
 * Cria os próprios usuários (lite.teste.*) e cadastros (nome com LITE TESTE) e os apaga no fim. Não altera o certificado; a conta de e-mail só é testada
 * se a empresa não tiver nenhuma.
 *
 * A emissão nunca vai a um emissor de verdade: o teste sobe um de mentira na porta 3998 e só emite se o servidor apontar para ele:
 *   NFE_URL=http://localhost:3998 NFE_SECRET=<32 caracteres ou mais> npm run dev
 * Boleto e Pix, o mesmo: BANCOS_URL=http://localhost:3997 BANCOS_SECRET=<32 caracteres ou mais>
 */
import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import bcrypt from 'bcryptjs';
import { sealData } from 'iron-session';
import mysql from 'mysql2/promise';
import { BANCO_PADRAO, comBanco, lerRef } from './banco.js';
import { somarDias } from './datas.js';
import { masterPool as db, transacao } from './db.js';
import { dataHoraSql } from '../lib/dataHora.js';
import { arquivoI } from './menuFiscal.js';
import { codigoItem } from './variacaoVenda.js';

// Banco de testes, com login pelo bmsoft.login_banco (os usuários lite.teste.* entram lá), e empresa de demonstração dele
const BANCO = 'bmerp_999999';
const EMPRESA = 9991;
let GRUPO = -1; // o da EMPRESA, lido em grupoDemonstracao
const porta = Number(process.argv[2]) || 3000;
const senha = crypto.randomBytes(12).toString('base64url');

/** Um navegador: guarda o cookie da sessão */
class Navegador {
  cookie = '';
  async chamar(metodo: string, caminho: string, corpo?: unknown): Promise<{ status: number; json: any }> {
    const r = await fetch(`http://localhost:${porta}/api${caminho}`, {
      method: metodo,
      headers: { 'Content-Type': 'application/json', Cookie: this.cookie },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
    });
    const novo = r.headers.getSetCookie().find((c) => c.startsWith('bm_lite_sessao='));
    if (novo) this.cookie = novo.split(';')[0];
    return { status: r.status, json: await r.json().catch(() => null) };
  }
  async ok(metodo: string, caminho: string, corpo?: unknown) {
    const r = await this.chamar(metodo, caminho, corpo);
    assert.ok(r.status === 200 || r.status === 201, `${metodo} ${caminho} → ${r.status}: ${r.json?.error}`);
    return r.json;
  }
  async recusa(status: number, metodo: string, caminho: string, corpo?: unknown) {
    const r = await this.chamar(metodo, caminho, corpo);
    assert.equal(r.status, status, `${metodo} ${caminho} deveria dar ${status}, veio ${r.status}: ${JSON.stringify(r.json)}`);
  }
}

const MARCA = 'LITE TESTE%';

/** O teste só grava em grupo de demonstração, nunca no de um cliente */
async function grupoDemonstracao(): Promise<number> {
  const [[e]]: any = await db.query('SELECT e.grupo_id, g.nome FROM sys_empresas e JOIN sys_grupos g ON g.id = e.grupo_id WHERE e.id = ?', [EMPRESA]);
  assert.ok(/DEMONSTRA/i.test(e?.nome ?? ''), `a empresa ${EMPRESA} do ${BANCO} não está num grupo de demonstração: o teste não grava em grupo de cliente`);
  return (GRUPO = e.grupo_id);
}

async function limparCadastros() {
  const g = await grupoDemonstracao();
  const ids = async (sql: string, p: unknown[]) => ((await db.query(sql, p)) as any)[0].map((x: any) => x.id);
  const produtos = await ids('SELECT id FROM cad_produtos WHERE grupo_id = ? AND nome LIKE ?', [g, MARCA]);
  if (produtos.length) {
    const lotes = await ids('SELECT id FROM cad_produtos_lotes WHERE grupo_id = ? AND produto_id IN (?)', [g, produtos]);
    const variantes = await ids('SELECT id FROM cad_produtos_variantes WHERE produto_id IN (?)', [produtos]);
    await db.query('DELETE FROM est_estoque_movimentacoes WHERE empresa_id = ? AND produto_id IN (?)', [EMPRESA, produtos]);
    if (lotes.length) await db.query('DELETE FROM est_estoque_saldo WHERE lote_id IN (?)', [lotes]);
    if (lotes.length) await db.query('DELETE FROM cad_produtos_lotes WHERE id IN (?)', [lotes]);
    if (variantes.length) await db.query('DELETE FROM cad_produtos_variante_atributos WHERE variante_id IN (?)', [variantes]);
    if (variantes.length) await db.query('DELETE FROM cad_produtos_variantes WHERE id IN (?)', [variantes]);
    await db.query('DELETE FROM cad_produtos_atributos_produtos WHERE produto_id IN (?)', [produtos]);
    await db.query('DELETE FROM cad_produtos WHERE id IN (?)', [produtos]);
  }
  const atributos = await ids('SELECT id FROM cad_produtos_atributos WHERE grupo_id = ? AND nome LIKE ?', [g, MARCA]);
  if (atributos.length) {
    await db.query('DELETE FROM cad_produtos_atributos_valores WHERE atributo_id IN (?)', [atributos]);
    await db.query('DELETE FROM cad_produtos_atributos WHERE id IN (?)', [atributos]);
  }
  await db.query('UPDATE cad_produtos_categorias SET categoria_pai = NULL WHERE grupo_id = ? AND nome LIKE ?', [g, MARCA]);
  await db.query('DELETE FROM cad_produtos_categorias WHERE grupo_id = ? AND nome LIKE ?', [g, MARCA]);
  await db.query('DELETE FROM cad_produtos_marcas WHERE grupo_id = ? AND descricao LIKE ?', [g, MARCA]);
  await db.query('DELETE FROM cad_produtos_unidades_medida WHERE grupo_id = ? AND nome LIKE ?', [g, MARCA]);
  await db.query('DELETE FROM cad_pessoas WHERE grupo_id = ? AND nome LIKE ?', [g, MARCA]);
  await db.query('DELETE FROM cad_vendedores WHERE empresa_id = ? AND nome LIKE ?', [EMPRESA, MARCA]);
  await db.query('DELETE FROM ven_planos_pagamento WHERE empresa_id = ? AND nome LIKE ?', [EMPRESA, MARCA]);
}

/** Orçamentos, pedidos, vendas e notas de mentira dos clientes LITE TESTE; depois do limparFinanceiro (título) e antes dos cadastros */
async function limparVendas() {
  await transacao(async (c) => {
    const ids = async (sql: string, p: unknown[]) => ((await c.query(sql, p)) as any)[0].map((x: any) => x.id) as number[];
    const pessoas = await ids('SELECT p.id FROM cad_pessoas p JOIN sys_empresas e ON e.grupo_id = p.grupo_id WHERE e.id = ? AND p.nome LIKE ?', [EMPRESA, MARCA]);
    // A venda a consumidor não identificado não tem pessoa: sai pela natureza
    const vendas = await ids(
      'SELECT v.id FROM ven_vendas v JOIN ven_naturezas_operacao n ON n.id = v.natureza_id WHERE v.empresa_id = ? AND (n.descricao LIKE ? OR v.pessoa_id IN (?))',
      [EMPRESA, MARCA, pessoas.length ? pessoas : [0]],
    );
    if (vendas.length) {
      const notas = await ids('SELECT id FROM nfe_documentos WHERE empresa_id = ? AND serie = ? AND referencia IN (?)', [EMPRESA, SERIE, vendas.map((v) => `VENDA-${v}`)]);
      for (const tabela of ['ven_venda_parcelas', 'ven_venda_itens']) await c.query(`DELETE FROM ${tabela} WHERE venda_id IN (?)`, [vendas]);
      await c.query('DELETE FROM ven_vendas WHERE id IN (?)', [vendas]);
      if (notas.length) await c.query('DELETE FROM nfe_documentos WHERE id IN (?)', [notas]);
    }
    if (pessoas.length) {
      const davs = await ids('SELECT id FROM ven_davs WHERE empresa_id = ? AND pessoa_id IN (?) ORDER BY id DESC', [EMPRESA, pessoas]);
      const [[num]]: any = await c.query('SELECT MIN(numero) AS de, MAX(numero) AS ate, COUNT(*) AS n FROM ven_davs WHERE empresa_id = ? AND pessoa_id IN (?)', [EMPRESA, pessoas]);
      for (const id of davs) {
        for (const tabela of ['ven_dav_itens_log', 'ven_dav_parcelas', 'ven_dav_itens']) await c.query(`DELETE FROM ${tabela} WHERE dav_id = ?`, [id]);
        await c.query('DELETE FROM ven_davs WHERE id = ?', [id]); // o pedido sai antes do orçamento dele
      }
      // O contador volta só se ninguém numerou depois
      if (davs.length && num.ate - num.de + 1 === Number(num.n)) await c.query('UPDATE ven_dav_numeracao SET ultimo = ? WHERE empresa_id = ? AND ultimo = ?', [num.de - 1, EMPRESA, num.ate]);
    }
    await c.query('DELETE FROM ven_naturezas_operacao WHERE empresa_id = ? AND descricao LIKE ?', [EMPRESA, MARCA]);
  });
}

const PORTA_EMISSOR = 3998;
/** Série só do emissor de mentira */
const SERIE = 899;
/** Emissor de NF-e de mentira: grava a nota como o de verdade (em homologação) e guarda o que recebeu */
function emissor() {
  const recebidos: any[] = [];
  let resposta = 'autorizada';
  const srv = http.createServer((req, res) => comBanco(BANCO, async () => {
    let corpo = '';
    for await (const p of req) corpo += p;
    const b = JSON.parse(corpo || '{}');
    const { emp, uid } = JSON.parse(Buffer.from(String(req.headers.authorization).split(' ')[1].split('.')[0], 'base64url').toString());
    const devolver = (x: unknown) => (res.setHeader('Content-Type', 'application/json'), res.end(JSON.stringify(x)));
    recebidos.push({ url: req.url, ...b });
    if (emp !== EMPRESA || lerRef(uid).banco !== BANCO) return (res.statusCode = 403), devolver({ error: 'emitente ou banco errado' });
    if (req.url === '/api/emitir') {
      if (!['autorizada', 'contingencia'].includes(resposta)) return devolver({ situacao: resposta, cStat: 999, motivo: 'Teste' });
      const numero = Number(b.referencia.split('-')[1]);
      // Posição 35 da chave: tpEmis (9 = contingência offline)
      const chave = `42${'0'.repeat(32)}${resposta === 'contingencia' ? 9 : 1}${String(numero).padStart(9, '0')}`;
      const nota = { chave, modelo: String(b.documento.ide.modelo), serie: SERIE, numero, situacao: resposta, ambiente: 2, data_emissao: dataHoraSql(), valor_total: 90, protocolo: resposta === 'autorizada' ? '1' : null };
      const [r]: any = await db.query('UPDATE nfe_documentos SET ? WHERE empresa_id = ? AND serie = ? AND referencia = ?', [nota, EMPRESA, SERIE, b.referencia]);
      if (!r.affectedRows) await db.query('INSERT INTO nfe_documentos SET ?', [{ ...nota, empresa_id: EMPRESA, referencia: b.referencia }]);
      return devolver({ situacao: resposta, numero, chave });
    }
    if (req.url === '/api/emitir-contingencia') {
      const [r]: any = await db.query("UPDATE nfe_documentos SET situacao = ?, protocolo = '1' WHERE empresa_id = ? AND serie = ? AND situacao = 'contingencia'", [resposta, EMPRESA, SERIE]);
      return devolver({ transmitidas: r.affectedRows, pendentes: 0, estornos: [{ numero: 7, chave: 'X', motivo: 'Teste' }] });
    }
    if (req.url === '/api/evento') {
      await db.query("UPDATE nfe_documentos SET situacao = 'cancelada' WHERE empresa_id = ? AND serie = ? AND chave = ?", [EMPRESA, SERIE, b.chave]);
      return devolver({ sucesso: true, cStat: 135, xMotivo: 'Evento registrado' });
    }
    if (req.url === '/api/assinar-menu-fiscal') return devolver({ xml: b.xml });
    res.statusCode = 404;
    devolver({ error: 'não existe' });
  }));
  return { srv, recebidos, responder: (r: string) => (resposta = r) };
}

/** Só o que está nas contas e pessoas LITE TESTE desta empresa; tudo ou nada */
async function limparFinanceiro() {
  await transacao(async (c) => {
    const ids = async (sql: string, p: unknown[]) => ((await c.query(sql, p)) as any)[0].map((x: any) => x.id) as number[];
    const apagar = async (tabela: string, coluna: string, lista: number[]) => void (lista.length && (await c.query(`DELETE FROM ${tabela} WHERE ${coluna} IN (?)`, [lista])));
    const contas = await ids('SELECT id FROM fin_contas_financeiras WHERE empresa_id = ? AND nome LIKE ?', [EMPRESA, MARCA]);
    const pessoas = await ids('SELECT p.id FROM cad_pessoas p JOIN sys_empresas e ON e.grupo_id = p.grupo_id WHERE e.id = ? AND p.nome LIKE ?', [EMPRESA, MARCA]);
    const usuarios = await ids("SELECT id FROM sys_usuarios WHERE login LIKE 'lite.teste.%' AND empresa_id = ?", [EMPRESA]);
    const movimentos = contas.length ? await ids('SELECT id FROM fin_movimentos WHERE conta_financeira_id IN (?) ORDER BY id DESC', [contas]) : [];
    await apagar('fin_lancamentos', 'movimento_id', movimentos);
    for (const lado of ['receber', 'pagar'] as const) {
      const titulos = pessoas.length ? await ids(`SELECT id FROM fin_${lado}_titulos WHERE empresa_id = ? AND pessoa_id IN (?)`, [EMPRESA, pessoas]) : [];
      // Os das vendas sem cliente são do Consumidor final
      if (lado === 'receber') titulos.push(...await ids(
        "SELECT t.id FROM fin_receber_titulos t JOIN cad_pessoas p ON p.id = t.pessoa_id JOIN ven_vendas v ON v.id = t.venda_id JOIN ven_naturezas_operacao n ON n.id = v.natureza_id WHERE t.empresa_id = ? AND p.codigo = 'CONSUMIDOR' AND n.descricao LIKE ?",
        [EMPRESA, MARCA],
      ));
      const parcelas = titulos.length ? await ids(`SELECT id FROM fin_${lado}_parcelas WHERE titulo_id IN (?)`, [titulos]) : [];
      const baixas = parcelas.length ? await ids(`SELECT id FROM fin_${lado}_baixas WHERE parcela_id IN (?) ORDER BY id DESC`, [parcelas]) : [];
      await apagar('fin_lancamentos', `${lado}_baixa_id`, baixas);
      await apagar('fin_pessoa_creditos', `${lado}_baixa_id`, baixas);
      const dasBaixas = baixas.length ? await ids(`SELECT id FROM fin_movimentos WHERE ${lado}_baixa_id IN (?) ORDER BY id DESC`, [baixas]) : [];
      for (const id of dasBaixas) await apagar('fin_movimentos', 'id', [id]);
      for (const id of baixas) await apagar(`fin_${lado}_baixas`, 'id', [id]); // o estorno sai antes da baixa
      await apagar(`fin_${lado}_parcelas`, 'id', parcelas);
      await apagar(`fin_${lado}_titulo_rateios`, 'titulo_id', titulos);
      await apagar(`fin_${lado}_titulos`, 'id', titulos);
    }
    for (const id of movimentos) await apagar('fin_movimentos', 'id', [id]);
    await apagar('fin_pessoas_financeiro', 'pessoa_id', pessoas);
    // Sem título, o Consumidor final foi criado pelo teste
    await c.query("DELETE p FROM cad_pessoas p WHERE p.grupo_id = ? AND p.codigo = 'CONSUMIDOR' AND NOT EXISTS (SELECT 1 FROM fin_receber_titulos t WHERE t.pessoa_id = p.id)", [GRUPO]);
    await apagar('fin_baixa_lotes', 'conta_financeira_id', contas);
    await apagar('fin_transferencias', 'conta_origem_id', contas);
    await apagar('fin_transferencias', 'conta_destino_id', contas);
    await apagar('fin_caixa_sessoes', 'conta_financeira_id', contas);
    await apagar('fin_conta_financeira_usuarios', 'conta_financeira_id', contas);
    await c.query('DELETE FROM fin_formas_pagamento WHERE empresa_id = ? AND nome LIKE ?', [EMPRESA, MARCA]);
    await apagar('fin_contas_financeiras', 'id', contas);
    for (const id of await ids('SELECT id FROM fin_plano_contas WHERE empresa_id = ? AND descricao LIKE ? ORDER BY id DESC', [EMPRESA, MARCA])) await apagar('fin_plano_contas', 'id', [id]);
    await apagar('fin_auditoria', 'usuario_id', usuarios);
  });
}

/** Fase 3: financeiro. Só mexe em contas, pessoas e plano próprios (LITE TESTE) */
async function financeiro(n: Navegador) {
  const F = '/financ';
  const [[{ hoje }]]: any = await db.query("SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS hoje");
  const [[par]]: any = await db.query('SELECT * FROM fin_parametros WHERE empresa_id = ?', [EMPRESA]);
  assert.ok(par?.centro_custo_padrao_id && par.conta_quebra_caixa_id, `a empresa ${EMPRESA} precisa dos parâmetros do financeiro`);
  assert.deepEqual([Number(par.multa_pct), Number(par.juros_mes_pct), par.carencia_dias, Number(par.desconto_pct), par.modo_imputacao, par.periodo_fechado_ate], [2, 1, 0, 0, 'proporcional', null], 'o exemplo numérico conta com os encargos padrão');
  const { id: idComum } = await n.ok('POST', '/usuarios', { nome: 'Caixa', login: 'lite.teste.caixa', senha, nivel: 'user', ativo: true });
  const comum = new Navegador();
  await comum.ok('POST', '/login', { login: 'lite.teste.caixa', senha });

  // Cadastros: só o administrador altera
  const grupo = await n.ok('POST', `${F}/plano-contas`, { codigo: '9901', descricao: 'LITE TESTE grupo', tipo: 'receita', analitica: 1, ativo: 1 });
  const plano = await n.ok('POST', `${F}/plano-contas`, { codigo: '9901.1', descricao: 'LITE TESTE receita', analitica: 1, ativo: 1 });
  const conta = (nome: string, tipo: string, saldo: string, usuarios: number[] = []) => ({ nome: `LITE TESTE ${nome}`, tipo, saldo_inicial: saldo, data_saldo_inicial: somarDias(hoje, -60), ativo: true, usuarios });
  await comum.recusa(403, 'POST', `${F}/contas-financeiras`, conta('x', 'caixa', '0'));
  const caixa = await n.ok('POST', `${F}/contas-financeiras`, conta('caixa', 'caixa', '100.00'));
  const banco = await n.ok('POST', `${F}/contas-financeiras`, conta('banco', 'banco', '0.00'));
  const [[eu]]: any = await db.query("SELECT id FROM sys_usuarios WHERE login = 'lite.teste.admin'");
  const reservada = await n.ok('POST', `${F}/contas-financeiras`, conta('reservada', 'banco', '0.00', [eu.id]));
  const forma = await n.ok('POST', `${F}/formas-pagamento`, { nome: 'LITE TESTE forma', tipo: 'pix', conta_financeira_id: banco.id, dias_credito: 0, taxa_pct: '0.00', taxa_fixa: '0.00', gera_recebivel_adquirente: 0, ativo: 1 });
  await n.ok('PATCH', `${F}/formas-pagamento/${forma.id}`, { nome: 'LITE TESTE forma 2', tipo: 'pix', conta_financeira_id: banco.id, dias_credito: 1, ativo: 1 });
  const saldo = async (id: number) => (await n.ok('GET', `${F}/contas-financeiras`)).find((c: any) => c.id === id).saldo;
  assert.ok(!(await comum.ok('GET', `${F}/contas-financeiras`)).some((c: any) => c.id === reservada.id), 'conta com lista de usuários não aparece para os outros');

  // Parâmetros: a tela devolve o que leu. Regrava igual e devolve a autoria da linha
  const lidos = (await n.ok('GET', `${F}/parametros`)).parametros;
  await comum.recusa(403, 'PUT', `${F}/parametros`, lidos);
  try {
    await n.ok('PUT', `${F}/parametros`, lidos);
    const [[dep]]: any = await db.query('SELECT * FROM fin_parametros WHERE empresa_id = ?', [EMPRESA]);
    assert.deepEqual({ ...dep, usuario_id: 0, atualizado_em: 0 }, { ...par, usuario_id: 0, atualizado_em: 0 });
  } finally {
    await db.query('UPDATE fin_parametros SET usuario_id = ?, atualizado_em = ? WHERE empresa_id = ?', [par.usuario_id, par.atualizado_em, EMPRESA]);
  }

  // Título avulso: uma conta do plano e o centro padrão, mesmo que a chamada mande outra coisa
  const cli = await n.ok('POST', '/pessoas', { nome: 'LITE TESTE cliente', tipo_pessoa: 'F', is_cliente: 1, is_fornecedor: 1 });
  assert.ok((await comum.ok('GET', '/pesquisa/clientes?busca=LITE%20TESTE&campos=nome')).some((p: any) => Number(p.id) === cli.id));
  const titulo = (valor: string, vencimentos: [number, string][], extra = {}) => ({ pessoa_id: cli.id, data_emissao: somarDias(hoje, -40), valor_total: valor, plano_conta_id: plano.id, parcelas: vencimentos.map(([d, v]) => ({ vencimento: somarDias(hoje, d), valor: v })), ...extra });
  await comum.recusa(400, 'POST', `${F}/receber/titulos`, titulo('10.00', [[0, '10.00']], { plano_conta_id: undefined }));
  await comum.recusa(400, 'POST', `${F}/receber/titulos`, titulo('10.00', [[0, '9.99']]));
  const t1 = await comum.ok('POST', `${F}/receber/titulos`, titulo('1000.00', [[-30, '1000.00']], { origem: 'venda', origem_id: 1, rateios: [{ plano_conta_id: 1, centro_custo_id: 1, percentual: 50 }] }));
  const d1 = await comum.ok('GET', `${F}/receber/titulos/${t1.id}`);
  assert.deepEqual([d1.titulo.origem, d1.titulo.origem_id], ['avulsa', null]);
  assert.deepEqual(d1.rateios.map((r: any) => [r.plano_conta_id, r.centro_custo_id, Number(r.percentual)]), [[plano.id, par.centro_custo_padrao_id, 100]]);

  // Baixa parcial: 1.000,00 com 30 dias de atraso, multa de 2% e juros de 1% ao mês → 1.030,00; paga 500,00
  const P1 = `${F}/receber/parcelas/${d1.parcelas[0].id}`;
  assert.equal((await comum.ok('POST', `${P1}/simular-baixa`, { data_pagamento: hoje })).total_dia, '1030.00');
  const pagar = (valor: string, extra = {}) => ({ data_pagamento: hoje, conta_financeira_id: caixa.id, valor_pago: valor, ...extra });
  await comum.recusa(403, 'POST', `${P1}/baixas`, pagar('500.00', { conta_financeira_id: reservada.id }));
  await comum.recusa(403, 'POST', `${P1}/baixas`, pagar('500.00', { dispensa: '10.00', motivo_dispensa: 'teste' }));
  const b1 = await comum.ok('POST', `${P1}/baixas`, pagar('500.00'));
  const r1 = b1.resultado;
  assert.deepEqual([r1.valorMulta, r1.valorJuros, r1.valorPrincipal, r1.saldoDepois, b1.status], ['9.71', '4.85', '485.44', '514.56', 'parcial']);
  assert.equal(await saldo(caixa.id), '600.00');
  console.log(`Baixa parcial: devido 1.030,00, pago 500,00 = multa ${r1.valorMulta} + juros ${r1.valorJuros} + principal ${r1.valorPrincipal}; saldo ${r1.saldoDepois}`);
  await comum.recusa(409, 'POST', `${F}/receber/titulos/${t1.id}/cancelar`, { motivo: 'teste' });

  // Estorno: só o administrador, e o nível novo vale na mesma sessão
  const E1 = `${F}/receber/baixas/${b1.baixaId}/estornar`;
  await comum.recusa(403, 'POST', E1, { motivo: 'teste' });
  const nivel = (nivel: string) => n.ok('PUT', `/usuarios/${idComum}`, { nome: 'Caixa', login: 'lite.teste.caixa', senha: '', nivel, ativo: true });
  await nivel('admin');
  await comum.ok('POST', E1, { motivo: 'teste' });
  await nivel('user');
  await comum.recusa(403, 'DELETE', `${F}/plano-contas/${grupo.id}`);
  assert.equal(await saldo(caixa.id), '100.00');
  assert.equal((await n.ok('GET', `${F}/receber/titulos/${t1.id}`)).parcelas[0].saldo, '1000.00');

  // Prorrogar, lote e cancelar
  const t2 = await comum.ok('POST', `${F}/pagar/titulos`, titulo('90.00', [[5, '30.00'], [35, '60.00']]));
  const p2 = (await comum.ok('GET', `${F}/pagar/titulos/${t2.id}`)).parcelas;
  await comum.ok('POST', `${F}/pagar/parcelas/${p2[1].id}/prorrogar`, { vencimento: somarDias(hoje, 40), motivo: 'teste' });
  const lote = await comum.ok('POST', `${F}/pagar/baixas/lote`, { parcelas: p2.map((p: any) => p.id), data_pagamento: hoje, conta_financeira_id: caixa.id, valor_total: '50.00' });
  assert.deepEqual([lote.baixas.length, lote.valor, await saldo(caixa.id)], [2, '50.00', '50.00']);
  assert.deepEqual((await comum.ok('GET', `${F}/pagar/titulos/${t2.id}`)).parcelas.map((p: any) => [p.status, p.saldo]), [['quitada', '0.00'], ['parcial', '40.00']]);
  const t3 = await comum.ok('POST', `${F}/receber/titulos`, titulo('40.00', [[15, '40.00']]));
  await comum.ok('POST', `${F}/receber/titulos/${t3.id}/cancelar`, { motivo: 'teste' });

  // Contas e caixa
  const sx = await comum.ok('POST', `${F}/caixa/sessoes`, { conta_financeira_id: caixa.id, valor_abertura: '50.00' });
  await comum.recusa(400, 'POST', `${F}/caixa/sessoes`, { conta_financeira_id: caixa.id, valor_abertura: '0' });
  const lanc = await comum.ok('POST', `${F}/movimentos`, { conta_financeira_id: banco.id, data: hoje, tipo: 'entrada', valor: '200.00', historico: 'LITE TESTE aporte', plano_conta_id: plano.id });
  const [[cl]]: any = await db.query('SELECT centro_custo_id FROM fin_lancamentos WHERE movimento_id = ?', [lanc.id]);
  assert.equal(cl.centro_custo_id, par.centro_custo_padrao_id);
  await comum.ok('POST', `${F}/transferencias`, { conta_origem_id: banco.id, conta_destino_id: caixa.id, data: hoje, valor: '20.00' });
  await comum.ok('POST', `${F}/caixa/sessoes/${sx.id}/suprimento`, { conta_id: banco.id, valor: '30.00' });
  await comum.ok('POST', `${F}/caixa/sessoes/${sx.id}/sangria`, { conta_id: banco.id, valor: '10.00' });
  await comum.recusa(400, 'POST', `${F}/caixa/sessoes/${sx.id}/sangria`, { conta_id: banco.id, valor: '1000.00' });
  const det = await comum.ok('GET', `${F}/caixa/sessoes/${sx.id}`);
  assert.deepEqual([det.especies.map((e: any) => [e.especie, e.saldo]), det.movimentos.length], [[['Dinheiro', '90.00']], 3]);
  const fx = await comum.ok('POST', `${F}/caixa/sessoes/${sx.id}/fechar`, { contagem: [{ forma_pagamento_id: null, forma: 'Dinheiro', valor: '89.00' }] });
  assert.deepEqual([fx.esperado, fx.contado, fx.quebra], ['90.00', '89.00', '-1.00']);
  assert.deepEqual([await saldo(caixa.id), await saldo(banco.id)], ['89.00', '160.00']);
  await comum.recusa(403, 'POST', `${F}/movimentos/${lanc.id}/estornar`, { motivo: 'teste' });
  await n.ok('POST', `${F}/movimentos/${lanc.id}/estornar`, { motivo: 'teste' });
  const ext = await comum.ok('GET', `${F}/movimentos?conta=${caixa.id}&de=${hoje}&ate=${hoje}`);
  assert.deepEqual([ext.saldo_anterior, ext.saldo_final], ['100.00', '89.00']);

  // Fluxo e relatórios
  const fluxo = await comum.ok('GET', `${F}/fluxo-caixa?de=${hoje}&ate=${somarDias(hoje, 60)}&visao=mensal&conta=${caixa.id}`);
  assert.equal(fluxo.saldo_inicial, '100.00');
  const aging = (await comum.ok('GET', `${F}/relatorios/aging?lado=receber`)).linhas.find((l: any) => l.pessoa_id === cli.id);
  assert.deepEqual([Number(aging.d1_30), Number(aging.total)], [1000, 1000]);
  const dre = await comum.ok('GET', `${F}/relatorios/dre?regime=caixa&de=${hoje}&ate=${hoje}`);
  assert.ok(dre.linhas.some((l: any) => l.id === plano.id), 'a conta do teste aparece no DRE');
  assert.equal(Number((await comum.ok('GET', `${F}/relatorios/extrato-pessoa?lado=receber&pessoa=${cli.id}&de=${somarDias(hoje, -60)}&ate=${hoje}`)).saldo_aberto), 1000);
  assert.equal((await comum.ok('GET', `${F}/relatorios/baixas?lado=pagar&de=${hoje}&ate=${hoje}`)).linhas.filter((l: any) => l.conta_nome === 'LITE TESTE caixa').length, 2);

  // Outra empresa e funções do Pro
  const [[alheio]]: any = await db.query('SELECT id FROM fin_receber_titulos WHERE empresa_id <> ? LIMIT 1', [EMPRESA]);
  if (alheio) await n.recusa(404, 'GET', `${F}/receber/titulos/${alheio.id}`);
  for (const c of ['/eventos', '/permissoes', '/caixa/terminal', '/relatorios/previsto-realizado', '/Permissoes', '/conciliacao']) await n.recusa(404, 'GET', F + c);
  for (const c of ['/compensacoes', '/renegociacoes', '/centros-custo', '/origens/sincronizar', `/pagar/parcelas/${p2[1].id}/aprovar`, '/receber/titulos/venda/1/cancelar']) await n.recusa(404, 'POST', F + c, {});
}

/** Fase 2: cadastros, produto com variações e movimento de estoque */
async function cadastrosEEstoque(n: Navegador, grupo: number) {
  // Tabelas simples
  const cat = await n.ok('POST', '/categorias', { nome: 'LITE TESTE roupas' });
  await n.recusa(409, 'POST', '/categorias', { nome: 'LITE TESTE roupas' });
  const sub = await n.ok('POST', '/categorias', { nome: 'LITE TESTE camisetas', categoria_pai: cat.id });
  await n.recusa(400, 'PUT', `/categorias/${cat.id}`, { nome: 'LITE TESTE roupas', categoria_pai: sub.id }); // ciclo
  await n.recusa(409, 'DELETE', `/categorias/${cat.id}`);
  const marca = await n.ok('POST', '/marcas', { nome: 'LITE TESTE marca' });
  const un = await n.ok('POST', '/unidades', { sigla: 'ZZLT', nome: 'LITE TESTE unidade', tipo: 'unidade' });
  await n.ok('DELETE', `/unidades/${un.id}`);
  assert.equal((await n.ok('POST', '/unidades', { sigla: 'ZZLT', nome: 'LITE TESTE unidade', tipo: 'unidade' })).id, un.id, 'a unidade excluída volta');
  const cor = await n.ok('POST', '/atributos', { nome: 'LITE TESTE cor', valores: [{ valor: 'Azul', codigo_hex: '#0000ff' }, { valor: 'Preto' }, { valor: 'Roxo' }] });
  const tam = await n.ok('POST', '/atributos', { nome: 'LITE TESTE tamanho', valores: [{ valor: 'P' }, { valor: 'M' }] });
  await n.recusa(400, 'POST', '/atributos', { nome: 'LITE TESTE x', valores: [{ valor: 'A' }, { valor: 'a' }] });
  const atributos = await n.ok('GET', '/atributos');
  const valor = (id: number, v: string) => atributos.find((a: any) => a.id === id).valores.find((x: any) => x.valor === v).id;

  // Vendedor, pessoa e plano (regras do Pro)
  const vend = await n.ok('POST', '/vendedores', { nome: 'LITE TESTE vendedor', comissao_percentual: 2.5, ativo: true });
  await n.recusa(400, 'POST', '/pessoas', { nome: 'LITE TESTE pessoa', tipo_pessoa: 'F', cpf_cnpj: '11111111111' });
  const pes = await n.ok('POST', '/pessoas', { nome: 'LITE TESTE pessoa', tipo_pessoa: 'F', is_cliente: 1, vendedor_id: vend.id });
  const pessoa = await n.ok('GET', `/pessoas/${pes.id}`);
  await n.ok('PATCH', `/pessoas/${pes.id}`, { ...pessoa, bairro: 'Centro' });
  assert.equal((await n.ok('GET', `/pessoas/${pes.id}`)).bairro, 'Centro');
  await n.recusa(400, 'DELETE', `/vendedores/${vend.id}`); // em uso pela pessoa
  await n.ok('DELETE', `/pessoas/${pes.id}`);
  const plano = await n.ok('POST', '/planos', { nome: 'LITE TESTE 30/60', prazos: '30/60', forma_pagamento: 'Boleto', mesmo_dia: true });
  await n.recusa(400, 'PATCH', `/planos/${plano.id}`, { nome: 'LITE TESTE 30/60', prazos: '60/30', forma_pagamento: 'Boleto' });
  await n.ok('DELETE', `/planos/${plano.id}`);

  // Produto
  const gruposTrib = await n.ok('GET', '/fiscal?tipo=grupos');
  const [[ncm]]: any = await db.query('SELECT ncm FROM fis_ncm LIMIT 1');
  assert.ok(gruposTrib.length && ncm, `a empresa ${EMPRESA} precisa de grupo tributário e da tabela de NCM`);
  const base = {
    nome: 'LITE TESTE camiseta', sku: '', descricao: '', tipo_produto: 'variacao_atributo', categoria_id: sub.id, marca_id: marca.id, unidade_id: un.id, preco_custo: 10, preco_venda: 50, ativo: 1,
    controla_lote: 0, atributos_selecionados: [], codigo_barras: '', ncm: ncm.ncm, cest: '2800100', iat: 'A', ippt: 'T', servico: 0, sem_gtin: true,
  };
  await n.recusa(400, 'POST', '/produtos', base); // sem grupo tributário
  let prod: any = null;
  for (const g of gruposTrib) {
    const r = await n.chamar('POST', '/produtos', { ...base, grupo_tributario_id: g.id });
    if (r.status === 200) { prod = r.json; break; }
    assert.match(r.json.error, /incompleto/); // grupo de demonstração sem os dados da nota
  }
  assert.ok(prod, `nenhum grupo tributário completo na empresa ${EMPRESA}`);
  assert.match(prod.sku, /^SKU-\d+$/);
  await n.recusa(409, 'DELETE', `/categorias/${sub.id}`);
  await n.recusa(409, 'DELETE', `/marcas/${marca.id}`);

  // Variações
  const V = `/produtos/${prod.id}/variacoes`;
  const linha = (c: string, t: string, extra = {}) => ({ valores: [valor(cor.id, c), valor(tam.id, t)], preco_venda: 50, ...extra });
  const ats = [cor.id, tam.id];
  await n.recusa(400, 'PUT', V, { atributos: ats, variacoes: [linha('Azul', 'P'), linha('Azul', 'P')] });
  await n.recusa(400, 'PUT', V, { atributos: ats, variacoes: [{ valores: [valor(cor.id, 'Azul')], preco_venda: 50 }] });
  await n.recusa(400, 'PUT', V, { atributos: [cor.id], variacoes: [linha('Azul', 'P')] });
  await n.ok('PUT', V, { atributos: ats, variacoes: [linha('Azul', 'P', { codigo_barras: '7891000315507' }), linha('Azul', 'M'), linha('Preto', 'P', { preco_venda: 60 })] });
  let vs = (await n.ok('GET', V)).variacoes;
  assert.deepEqual(vs.map((v: any) => v.nome), ['Azul / P', 'Azul / M', 'Preto / P']);
  assert.equal(vs[1].sku, `${prod.sku}-${vs[1].id}`);
  await n.recusa(409, 'PUT', `/atributos/${cor.id}`, { nome: 'LITE TESTE cor', valores: [{ id: valor(cor.id, 'Preto'), valor: 'Preto' }] }); // Azul em uso
  await n.recusa(409, 'DELETE', `/atributos/${cor.id}`);

  // Movimento, saldo e custo médio
  const [azulP, azulM] = vs;
  const mov = (tipo: string, quantidade: number, extra = {}) => ({ tipo, produto_id: prod.id, variante_id: azulP.id, quantidade, ...extra });
  const ultimo = async () => {
    const [[m]]: any = await db.query('SELECT tipo, quantidade, custo_medio, estoque_valor FROM est_estoque_movimentacoes WHERE empresa_id = ? AND produto_id = ? ORDER BY id DESC LIMIT 1', [EMPRESA, prod.id]);
    return [m.tipo, Number(m.quantidade), Number(m.custo_medio), Number(m.estoque_valor)];
  };
  await n.recusa(400, 'POST', '/movimentos', mov('entrada', 5, { variante_id: null }));
  await n.recusa(400, 'POST', '/movimentos', mov('saida', 1)); // sem saldo
  await n.ok('POST', '/movimentos', mov('entrada', 10, { custo_unitario: 10 }));
  assert.deepEqual(await ultimo(), ['entrada', 10, 10, 100]);
  const errada = await n.ok('POST', '/movimentos', mov('entrada', 10, { custo_unitario: 100 }));
  assert.deepEqual(await ultimo(), ['entrada', 10, 55, 1100]);
  await n.ok('POST', `/movimentos/${errada.id}/estornar`, {});
  assert.deepEqual(await ultimo(), ['saida', 10, 10, 100], 'o estorno da entrada devolve o custo médio');
  await n.recusa(409, 'POST', `/movimentos/${errada.id}/estornar`, {});
  const perda = await n.ok('POST', '/movimentos', mov('perda', 2.5));
  await n.ok('POST', '/movimentos', mov('contagem', 9));
  assert.deepEqual(await ultimo(), ['ajuste_positivo', 1.5, 10, 90]);
  await n.ok('POST', '/movimentos', mov('contagem', 4));
  assert.deepEqual(await ultimo(), ['ajuste_negativo', 5, 10, 40]);
  await n.recusa(400, 'POST', '/movimentos', mov('contagem', 4));
  await n.ok('POST', `/movimentos/${perda.id}/estornar`, {});
  assert.deepEqual(await ultimo(), ['entrada', 2.5, 10, 65]);
  const itens = await n.ok('GET', '/estoque/itens?q=7891000315507');
  assert.deepEqual(itens.filter((i: any) => i.produto_id === prod.id).map((i: any) => [i.variante_id, i.saldo]), [[azulP.id, 6.5]]);
  assert.equal((await n.ok('GET', `/estoque/itens?q=${encodeURIComponent('LITE TESTE camiseta azul')}`)).length, 2);
  const [[{ hoje }]]: any = await db.query("SELECT DATE_FORMAT(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '-03:00'), '%Y-%m-%d') AS hoje");
  const lista = (await n.ok('GET', `/movimentos?de=${hoje}&ate=${hoje}`)).filter((m: any) => m.produto.startsWith('LITE TESTE'));
  assert.equal(lista.length, 7);
  assert.equal(Number(lista[0].saldo), 6.5);
  assert.deepEqual([lista[0].origem, lista[0].estornavel], ['Estorno', false]);

  // Com estoque: não perde a variação nem deixa de ter variações; sem estoque, sim
  vs = (await n.ok('GET', V)).variacoes;
  await n.recusa(409, 'PUT', V, { atributos: ats, variacoes: vs.filter((v: any) => v.id !== azulP.id) });
  await n.recusa(409, 'PATCH', `/produtos/${prod.id}`, { ...base, sku: prod.sku, tipo_produto: 'simples' });
  await n.ok('PUT', V, { atributos: ats, variacoes: vs.filter((v: any) => v.id !== azulM.id) });
  assert.equal((await n.ok('GET', V)).variacoes.length, 2);
  const { servico: _s, ...edicao } = base;
  await n.ok('PATCH', `/produtos/${prod.id}`, { ...edicao, sku: prod.sku, nome: 'LITE TESTE camiseta 2', atributos_selecionados: ats });
  const [[fica]]: any = await db.query('SELECT nome, ncm, grupo_tributario_id FROM cad_produtos WHERE id = ? AND grupo_id = ?', [prod.id, grupo]);
  assert.ok(fica.nome === 'LITE TESTE camiseta 2' && fica.ncm === ncm.ncm && fica.grupo_tributario_id, 'a edição não mexe nos dados fiscais');

  // Outro grupo e funções do Pro
  const [[alheio]]: any = await db.query('SELECT id FROM cad_produtos WHERE grupo_id <> ? AND ativo = 1 LIMIT 1', [grupo]);
  if (alheio) {
    await n.recusa(404, 'GET', `/produtos/${alheio.id}/variacoes`);
    await n.recusa(404, 'POST', '/movimentos', { tipo: 'entrada', produto_id: alheio.id, quantidade: 1 });
  }
  for (const c of ['b2b', 'composicao', 'embalagens', 'similares']) await n.recusa(404, 'GET', `/produtos/${prod.id}/${c}`);
  await n.recusa(404, 'DELETE', `/produtos/variantes/${azulP.id}`);
  await n.recusa(404, 'POST', '/movimento', {});
  await n.recusa(404, 'POST', '/tabelas-fiscais/ncm/atualizar');
  await n.ok('DELETE', `/produtos/${prod.id}`);
}

/** Fase 4: orçamento → pedido → venda → nota (emissor de mentira) → título e estoque, com variação */
async function vendas(n: Navegador) {
  const [[pf]]: any = await db.query('SELECT paf_uf FROM sys_empresas WHERE id = ?', [EMPRESA]);
  const paf = !!pf.paf_uf;
  const [[g]]: any = await db.query('SELECT id FROM fis_grupos_tributarios WHERE grupo_id = ? AND ativo = 1 AND cst_icms IS NOT NULL AND csosn = 102 AND cst_ibscbs = 000 LIMIT 1', [GRUPO]);
  const [[ncm]]: any = await db.query('SELECT ncm FROM fis_ncm LIMIT 1');
  const un = await n.ok('POST', '/unidades', { sigla: 'ZZLV', nome: 'LITE TESTE unidade venda', tipo: 'unidade' });
  const cor = await n.ok('POST', '/atributos', { nome: 'LITE TESTE cor venda', valores: [{ valor: 'Azul' }, { valor: 'Preto' }] });
  const valores = (await n.ok('GET', '/atributos')).find((a: any) => a.id === cor.id).valores;
  const cadastro = { sku: '', descricao: '', categoria_id: null, marca_id: null, unidade_id: un.id, preco_custo: 10, preco_venda: 50, ativo: 1, controla_lote: 0, atributos_selecionados: [], codigo_barras: '', ncm: ncm.ncm, cest: '2800100', iat: 'A', ippt: 'T', servico: 0, sem_gtin: true, grupo_tributario_id: g.id };
  const prod = await n.ok('POST', '/produtos', { ...cadastro, nome: 'LITE TESTE camisa', tipo_produto: 'variacao_atributo' });
  const liso = await n.ok('POST', '/produtos', { ...cadastro, nome: 'LITE TESTE boné', tipo_produto: 'simples', preco_venda: 20 });
  await n.ok('PUT', `/produtos/${prod.id}/variacoes`, { atributos: [cor.id], variacoes: [{ valores: [valores[0].id], preco_venda: 50, codigo_barras: '7891000315507' }, { valores: [valores[1].id], preco_venda: 60 }] });
  const [azul, preto] = (await n.ok('GET', `/produtos/${prod.id}/variacoes`)).variacoes;
  await n.ok('POST', '/movimentos', { tipo: 'entrada', produto_id: prod.id, variante_id: azul.id, quantidade: 10, custo_unitario: 10 });
  const saldo = async (v: number) => Number((await n.ok('GET', `/estoque/itens?q=${encodeURIComponent('LITE TESTE camisa')}`)).find((i: any) => i.variante_id === v).saldo);
  // CNPJ gerado só para o teste, com dígito certo
  const dv = (b: string) => { const s = [...b].reverse().reduce((t, d, i) => t + Number(d) * ((i % 8) + 2), 0) % 11; return s < 2 ? 0 : 11 - s; };
  const raiz = `${crypto.randomInt(10_000_000, 99_999_999)}0001`;
  const d1 = dv(raiz);
  const cnpj = `${raiz}${d1}${dv(raiz + d1)}`;
  const cliente = await n.ok('POST', '/pessoas', { nome: 'LITE TESTE cliente venda', tipo_pessoa: 'J', is_cliente: 1, cpf_cnpj: cnpj, logradouro: 'Rua A', numero: '1', bairro: 'Centro', cidade_nome: 'Florianópolis', cidade_uf: 'SC', cidade_ibge: '4205407', cep: '88010000' });

  const nat = await n.ok('POST', '/naturezas', { descricao: 'LITE TESTE venda', documento: 'nfe', finalidade: 1, tipo_operacao: 1, cfop_estadual: '5102', cfop_interestadual: '6102', movimenta_estoque: true, ativo: true });
  const cupom = await n.ok('POST', '/naturezas', { descricao: 'LITE TESTE cupom', documento: 'nfce', finalidade: 1, tipo_operacao: 1, cfop_estadual: '5102', movimenta_estoque: true, ativo: true });
  const apoio = await n.ok('GET', '/apoio');
  assert.ok(apoio.naturezas.some((x: any) => x.id === cupom.id));

  // Pesquisa: uma linha por variação, com preço, código de barras e saldo dela
  const achados = await n.ok('GET', `/pesquisa/produtos?servico=0&busca=${encodeURIComponent('LITE TESTE camisa')}&campos=nome`);
  assert.deepEqual(achados.map((x: any) => [x.id, x.nome, Number(x.preco_venda), Number(x.estoque)]), [[`${prod.id}-${azul.id}`, 'LITE TESTE camisa - Azul', 50, 10], [`${prod.id}-${preto.id}`, 'LITE TESTE camisa - Preto', 60, 0]]);
  assert.ok((await n.ok('GET', '/pesquisa/produtos?busca=315507&campos=codigo_barras')).some((x: any) => x.id === `${prod.id}-${azul.id}`), 'acha por parte do código de barras');
  assert.deepEqual(await n.ok('GET', '/pesquisa/produtos?busca=507&campos=codigo_barras'), [], 'menos de 4 dígitos, só o código inteiro');
  assert.deepEqual((await n.ok('GET', '/pesquisa/produtos?busca=7891000315507&campos=codigo_barras')).filter((x: any) => x.nome.startsWith('LITE')).map((x: any) => x.id), [`${prod.id}-${azul.id}`]);
  assert.deepEqual((await n.ok('GET', `/pesquisa/produtos?busca=${encodeURIComponent('LITE TESTE boné')}&campos=nome`)).map((x: any) => String(x.id)), [String(liso.id)]);

  // Orçamento: 2 × 50 − 10 + 1 × 60 + frete 5 = 155,00
  const hoje = (await db.query("SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS h") as any)[0][0].h;
  const item = (v: any, quantidade: number, preco_unitario: number, valor_desconto = 0) => ({ produto_id: prod.id, variante_id: v?.id ?? null, descricao: '', unidade: 'UN', quantidade, preco_unitario, valor_desconto });
  const doc = { tipo: 'orcamento', natureza_id: nat.id, pessoa_id: cliente.id, data_emissao: hoje, validade: somarDias(hoje, 7), modalidade_frete: 9, valor_frete: 5, itens: [item(azul, 2, 50, 10), item(preto, 1, 60)], parcelas: [{ vencimento: somarDias(hoje, 30), forma_pagamento: 'Boleto', valor: 77.5 }, { vencimento: somarDias(hoje, 60), forma_pagamento: 'Boleto', valor: 77.5 }] };
  await n.recusa(400, 'POST', '/davs', { ...doc, itens: [item(null, 1, 50)], parcelas: [] }); // sem a variação
  await n.recusa(400, 'POST', '/davs', { ...doc, itens: [{ ...item(azul, 1, 20), produto_id: liso.id }], parcelas: [] }); // variação de outro produto
  await n.recusa(400, 'POST', '/davs', { ...doc, pessoa_id: null }); // NF-e exige o cliente
  if (paf) await n.recusa(400, 'POST', '/davs', { ...doc, natureza_id: cupom.id }); // CNPJ é NF-e
  const orc = await n.ok('POST', '/davs', doc);
  const lido = await n.ok('GET', `/davs/${orc.id}`);
  assert.deepEqual([Number(lido.valor_total), lido.itens.map((i: any) => [i.descricao, i.variante_id])], [155, [['LITE TESTE camisa - Azul', azul.id], ['LITE TESTE camisa - Preto', preto.id]]]);
  const impresso = await n.ok('GET', `/davs/${orc.id}/impressao`);
  assert.deepEqual(impresso.itens.map((i: any) => i.codigo), ['7891000315507', codigoItem(prod.id, preto.id)]);

  // Aprovar → pedido → faturar todo o saldo
  const ped = await n.ok('POST', `/davs/${orc.id}/aprovar`);
  const venda = await n.ok('POST', `/pedidos/${ped.id}/faturar`);
  await n.recusa(409, 'POST', `/pedidos/${ped.id}/faturar`);
  await n.recusa(404, 'POST', `/pedidos/${orc.id}/faturar`);
  const status = async (id: number) => (await n.ok('GET', `/davs/${id}`)).status;
  assert.deepEqual([await status(orc.id), await status(ped.id)], ['aprovado', 'faturado']);
  const v = await n.ok('GET', `/vendas/${venda.id}`);
  assert.deepEqual([Number(v.valor_total), v.parcelas.map((p: any) => Number(p.valor)), v.itens.map((i: any) => i.variante_id)], [155, [77.5, 77.5], [azul.id, preto.id]]);
  await n.ok('POST', `/vendas/${venda.id}/cancelar`); // sem nota: o pedido volta
  assert.equal(await status(ped.id), 'aberto');
  const v2 = await n.ok('POST', `/pedidos/${ped.id}/faturar`);

  // Crédito: cliente bloqueado não compra a prazo, mas compra à vista
  const inter = apoio.intermediadorProprio ?? apoio.intermediadores.find((i: any) => i.tipo === 'P')?.id;
  await db.query('UPDATE cad_pessoas SET bloqueado = 1 WHERE id = ?', [cliente.id]);
  const direta = { ...doc, tipo: 'venda', valor_frete: 0, itens: [item(azul, 1, 50)] };
  const pagar = (vencimento: string, forma_pagamento: string) => [{ vencimento, forma_pagamento, valor: 50, intermediador_id: inter }];
  await n.recusa(409, 'POST', '/vendas', { ...direta, parcelas: pagar(somarDias(hoje, 30), 'Boleto') });
  if (!paf || inter) await n.ok('POST', '/vendas/' + (await n.ok('POST', '/vendas', { ...direta, parcelas: pagar(hoje, 'Dinheiro') })).id + '/cancelar');
  await db.query('UPDATE cad_pessoas SET bloqueado = 0 WHERE id = ?', [cliente.id]);

  // Rotas só do Pro
  for (const c of ['/vendas/faturar', '/vendas/prevenda']) await n.recusa(404, 'POST', c, {});
  for (const c of ['/vendas/pendentes', '/estoque-link']) await n.recusa(404, 'GET', c);

  // Intermediadores: só leitura e recusa, porque não se excluem
  await n.ok('GET', '/intermediadores');
  await n.recusa(400, 'POST', '/intermediadores', { codigo: '999', nome_fantasia: 'LITE TESTE', cnpj: '1', identificacao: 'x' });

  // Emissão: só com o servidor apontando para o emissor de mentira
  const link = await fetch(`http://localhost:${porta}/api/abrir/nfe`, { redirect: 'manual', headers: { Cookie: n.cookie } });
  if (!link.headers.get('location')?.startsWith(`http://localhost:${PORTA_EMISSOR}/#sso=`)) {
    if (link.status === 503) {
      await n.recusa(503, 'POST', `/vendas/${v2.id}/emitir`);
      assert.equal((await n.ok('GET', `/vendas/${v2.id}`)).status, 'aberta', 'sem emissor configurado a venda não fica presa');
    }
    return void console.log(`Emissão da nota NÃO testada: o servidor não aponta para o emissor de mentira (${link.status}).`);
  }
  const e = emissor();
  await new Promise<void>((ok) => e.srv.listen(PORTA_EMISSOR, ok));
  try {
    await db.query('UPDATE ven_naturezas_operacao SET serie = ? WHERE id = ?', [SERIE, nat.id]);
    if (paf && inter) await db.query('UPDATE ven_venda_parcelas SET intermediador_id = ? WHERE venda_id = ? AND intermediador_id IS NULL', [inter, v2.id]);
    const situacao = async () => (await n.ok('GET', `/vendas/${v2.id}`)).status;
    e.responder('rejeitada');
    assert.equal((await n.ok('POST', `/vendas/${v2.id}/emitir`)).situacao, 'rejeitada');
    assert.deepEqual([await situacao(), await saldo(azul.id)], ['rejeitada', 10]);
    e.responder('autorizada');
    assert.equal((await n.ok('POST', `/vendas/${v2.id}/emitir`)).situacao, 'autorizada');
    await n.recusa(409, 'POST', `/vendas/${v2.id}/emitir`);
    const { documento, referencia } = e.recebidos.at(-1);
    assert.equal(referencia, `VENDA-${v2.id}`);
    assert.deepEqual(documento.itens.map((i: any) => [i.codigo, i.ean, i.descricao, i.cfop, i.quantidade]), [['7891000315507', '7891000315507', 'LITE TESTE camisa - Azul', '5102', 2], [codigoItem(prod.id, preto.id), 'SEM GTIN', 'LITE TESTE camisa - Preto', '5102', 1]]);
    assert.equal(await situacao(), 'faturada');
    assert.deepEqual([await saldo(azul.id), await saldo(preto.id)], [8, -1], 'a baixa é da variação');
    const titulo = async () => ((await db.query('SELECT id, status, valor_total FROM fin_receber_titulos WHERE empresa_id = ? AND venda_id = ?', [EMPRESA, v2.id])) as any)[0];
    let t = await titulo();
    assert.deepEqual(t.map((x: any) => [x.status, Number(x.valor_total)]), [['aberto', 155]]);
    const [ps]: any = await db.query('SELECT id, valor_original FROM fin_receber_parcelas WHERE titulo_id = ? ORDER BY numero', [t[0].id]);
    assert.deepEqual(ps.map((p: any) => Number(p.valor_original)), [77.5, 77.5]);

    // Parcela recebida impede cancelar a nota; estornada, cancela nota, título e estoque
    const conta = await n.ok('POST', '/financ/contas-financeiras', { nome: 'LITE TESTE caixa venda', tipo: 'caixa', saldo_inicial: '0', data_saldo_inicial: somarDias(hoje, -1), ativo: true, usuarios: [] });
    const baixa = await n.ok('POST', `/financ/receber/parcelas/${ps[0].id}/baixas`, { data_pagamento: hoje, valor_pago: '77.50', conta_financeira_id: conta.id });
    const motivo = { justificativa: 'Teste do BM-ERP Lite' };
    await n.recusa(409, 'POST', `/vendas/${v2.id}/cancelar-nota`, motivo);
    assert.equal(await situacao(), 'faturada');
    await n.ok('POST', `/financ/receber/baixas/${baixa.baixaId}/estornar`, { motivo: 'teste' });
    await n.ok('POST', `/vendas/${v2.id}/cancelar-nota`, motivo);
    t = await titulo();
    assert.deepEqual([await situacao(), t[0].status, await saldo(azul.id), await saldo(preto.id)], ['cancelada', 'cancelado', 10, 0]);
    assert.equal(await status(ped.id), paf ? 'baixado' : 'aberto');

    // NFC-e a consumidor não identificado: 2 × 50 − 10 = 90,00, pago com 100,00. A nota leva o troco; o título é de 90,00
    await db.query('UPDATE ven_naturezas_operacao SET serie = ? WHERE id = ?', [SERIE, cupom.id]);
    const balcao = (pessoa_id: number | null) => ({ ...doc, tipo: 'venda', natureza_id: cupom.id, pessoa_id, valor_frete: 0, itens: [item(azul, 2, 50, 10)], parcelas: [{ vencimento: hoje, forma_pagamento: 'Dinheiro', valor: 90, intermediador_id: inter }] });
    const ler = (id: number) => n.ok('GET', `/vendas/${id}`);
    const titulosDe = async (id: number) => ((await db.query('SELECT status, valor_total FROM fin_receber_titulos WHERE empresa_id = ? AND venda_id = ?', [EMPRESA, id])) as any)[0].map((x: any) => [x.status, Number(x.valor_total)]);
    const c1 = await n.ok('POST', '/vendas', { ...balcao(null), parcelas: [{ vencimento: hoje, forma_pagamento: 'Dinheiro', valor: 100, intermediador_id: inter }] });
    assert.equal((await n.ok('POST', `/vendas/${c1.id}/emitir`)).situacao, 'autorizada');
    const enviado = e.recebidos.at(-1);
    assert.deepEqual([String(enviado.documento.ide.modelo), enviado.contingencia, enviado.documento.itens.map((i: any) => [i.ean, i.quantidade])], ['65', true, [['7891000315507', 2]]]);
    assert.equal(enviado.documento.troco, 10);
    const lida = await ler(c1.id);
    assert.deepEqual([lida.status, lida.pessoa_id, await saldo(azul.id), await titulosDe(c1.id)], ['faturada', null, 8, [['aberto', 90]]]);
    const [p1] = (await n.ok('GET', '/financ/receber/parcelas')).filter((p: any) => p.pessoa_nome === 'Consumidor final' && p.documento === `${lida.numero}/1`);
    assert.equal(Number(p1.saldo), 90);
    assert.ok(!(await n.ok('GET', '/pesquisa/clientes?busca=Consumidor%20final&campos=nome')).some((p: any) => p.nome === 'Consumidor final'), 'não se escolhe como cliente da venda');
    // Recebido no caixa; cancelar a nota pede o estorno antes
    const b1 = await n.ok('POST', `/financ/receber/parcelas/${p1.id}/baixas`, { data_pagamento: hoje, valor_pago: '90.00', conta_financeira_id: conta.id });
    await n.recusa(409, 'POST', `/vendas/${c1.id}/cancelar-nota`, motivo);
    await n.ok('POST', `/financ/receber/baixas/${b1.baixaId}/estornar`, { motivo: 'teste' });
    await n.ok('POST', `/vendas/${c1.id}/cancelar-nota`, motivo);
    assert.deepEqual([(await ler(c1.id)).status, await saldo(azul.id), await titulosDe(c1.id)], ['cancelada', 10, [['cancelado', 90]]]);
    // A segunda venda usa o mesmo cadastro
    const c0 = await n.ok('POST', '/vendas', balcao(null));
    await n.ok('POST', `/vendas/${c0.id}/emitir`);
    const [donos]: any = await db.query('SELECT DISTINCT pessoa_id FROM fin_receber_titulos WHERE empresa_id = ? AND venda_id IN (?)', [EMPRESA, [c0.id, c1.id]]);
    assert.equal(donos.length, 1);
    await n.ok('POST', `/vendas/${c0.id}/cancelar-nota`, motivo);

    // CPF, sem comunicação com a SEFAZ: sai em contingência, com título e estoque, e não se cancela antes de autorizar
    const dcpf = (b: string) => { const s = [...b].reverse().reduce((t, d, i) => t + Number(d) * (i + 2), 0) % 11; return s < 2 ? 0 : 11 - s; };
    const base9 = String(crypto.randomInt(100_000_000, 999_999_999));
    const pf = await n.ok('POST', '/pessoas', { nome: 'LITE TESTE cliente CPF', tipo_pessoa: 'F', is_cliente: 1, cpf_cnpj: `${base9}${dcpf(base9)}${dcpf(`${base9}${dcpf(base9)}`)}` });
    const c2 = await n.ok('POST', '/vendas', balcao(pf.id));
    e.responder('contingencia');
    assert.equal((await n.ok('POST', `/vendas/${c2.id}/emitir`)).situacao, 'contingencia');
    const emDia = async () => [(await ler(c2.id)).status, await saldo(azul.id), await titulosDe(c2.id)];
    assert.deepEqual(await emDia(), ['faturada', 8, [['aberto', 90]]]);
    await n.recusa(400, 'POST', `/vendas/${c2.id}/cancelar-nota`, motivo);
    // A fila recusada devolve a venda para corrigir; emitida de novo, não repete título nem baixa
    e.responder('rejeitada');
    assert.equal((await n.ok('POST', '/nfce/contingencia')).estornos.length, 1);
    assert.equal((await ler(c2.id)).status, 'rejeitada');
    e.responder('contingencia');
    await n.ok('POST', `/vendas/${c2.id}/emitir`);
    assert.deepEqual(await emDia(), ['faturada', 8, [['aberto', 90]]]);
    e.responder('autorizada');
    await n.ok('POST', '/nfce/contingencia');
    assert.deepEqual(await emDia(), ['faturada', 8, [['aberto', 90]]]);
    await n.ok('POST', `/vendas/${c2.id}/cancelar-nota`, motivo);
    assert.deepEqual(await emDia(), ['cancelada', 10, [['cancelado', 90]]]);

    // Pedido de CPF: Faturar gera a venda de NFC-e
    const pc = await n.ok('POST', '/davs', { ...balcao(pf.id), tipo: 'pedido' });
    const c3 = await ler((await n.ok('POST', `/pedidos/${pc.id}/faturar`)).id);
    assert.deepEqual([c3.natureza_id, Number(c3.valor_total)], [cupom.id, 90]);

    if (!paf) return void (await n.recusa(403, 'GET', '/menu-fiscal/identificacao'));
    // PAF-NFC-e: a variação é a mercadoria nos arquivos do Menu Fiscal. No pedido, trocar a Azul pela Preta cancela um item e inclui outro
    const codPreto = codigoItem(prod.id, preto.id);
    assert.match(codPreto, /^9\d{10}$/);
    const troca = await n.ok('POST', '/davs', { ...balcao(pf.id), tipo: 'pedido' });
    const dt = await n.ok('GET', `/davs/${troca.id}`);
    await n.ok('PUT', `/davs/${troca.id}`, { ...balcao(pf.id), tipo: 'pedido', itens: [{ ...item(preto, 2, 50, 10), id: dt.itens[0].id }] });
    const menu = async (caminho: string, corpo: unknown) => {
      const r = await fetch(`http://localhost:${porta}/api/menu-fiscal/${caminho}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: n.cookie }, body: JSON.stringify(corpo) });
      const xml = await r.text();
      assert.equal(r.status, 200, xml);
      const [, nro, conteudo] = /nroArquivo="(\w+)"[^>]*><!\[CDATA\[(.*?)\]\]>/.exec(xml)!;
      return { nro, linhas: nro === '0' ? [conteudo] : Buffer.from(conteudo, 'base64').toString('latin1').split('\r\n') };
    };
    const dav = await menu('controle-dav', { inicio: hoje, fim: hoje, situacao: 'todos' });
    const doDav = (reg: string) => dav.linhas.filter((l) => l.startsWith(reg + String(dt.numero).padStart(10, '0')));
    assert.equal(dav.nro, 'III');
    // D5: código nas posições 27 a 40, cancelado no campo 18 (antes das 2 casas decimais); D6: código em 30 a 43, tipo no fim
    assert.deepEqual(doDav('D5').map((l) => [l.slice(26, 40).trim(), l.at(-3)]), [['7891000315507', 'S'], [codPreto, 'N']]);
    assert.deepEqual(doDav('D6').map((l) => [l.slice(29, 43).trim(), l.at(-1)]).slice(-2), [['7891000315507', 'E'], [codPreto, 'I']]);
    assert.deepEqual(await menu('controle-dav', { inicio: '1999-01-01', fim: '1999-01-01', situacao: 'todos' }), { nro: '0', linhas: ['SEM INFORMACOES'] });

    // Arquivo I: a demonstração tem produto sem tributação, e aí o arquivo não sai; aqui ele é completado só na leitura
    if (paf && inter) await n.ok('POST', `/vendas/${c3.id}/emitir`);
    // Na classe do pool: o db só repassa para o pool do banco atual (server/banco.ts)
    const classe = Object.getPrototypeOf(mysql.createPool({}));
    const original = classe.query;
    classe.query = async function (...a: any[]) {
      const x: any = await original.apply(this, a);
      if (Array.isArray(x[0])) for (const l of x[0]) if (l && 'cclass_trib' in l) Object.assign(l, { cst_icms: l.cst_icms ?? '00', cst_ibscbs: l.cst_ibscbs ?? '000', cclass_trib: l.cclass_trib ?? '000001' });
      return x;
    };
    const [[emit]]: any = await db.query('SELECT * FROM nfe_empresas WHERE id = ?', [EMPRESA]);
    const arq = async (f: any) => (await arquivoI(emit, EMPRESA, 0, { inicio: hoje, fim: hoje, estoque: 'total', ...f }))!.split('\r\n');
    const [total, parcial] = [await arq({}), await arq({ estoque: 'parcial', produtos: [codPreto] })];
    classe.query = original;
    const de = (linhas: string[], reg: string, cod: string) => linhas.filter((l) => l.startsWith(reg + cod.padEnd(14)) && l.includes('LITE TESTE camisa - ')); // o código de barras é também o da camiseta, excluída (inativa)
    for (const [cod, nome, preco] of [['7891000315507', 'Azul', 5000], [codPreto, 'Preto', 6000]] as const) {
      const [p2, ...mais] = de(total, 'P2', cod);
      assert.deepEqual([mais.length, p2.slice(31, 131).trim(), Number(p2.slice(-14))], [0, `LITE TESTE camisa - ${nome}`, preco]);
      assert.equal(de(total, 'E2', cod).length, 1);
    }
    assert.ok([0, 10].includes(Number(de(total, 'E2', '7891000315507')[0].slice(123, 135)) / 1000), 'estoque da Azul na abertura do dia');
    assert.deepEqual(parcial.filter((l) => l.startsWith('E2')), de(total, 'E2', codPreto));
    assert.equal(total.filter((l) => l.startsWith('J1') && l.includes(`42${'0'.repeat(32)}1${String(c3.id).padStart(9, '0')}`)).length, paf && inter ? 1 : 0);
    console.log(`PAF-NFC-e, P2 da variação sem código de barras:\n  ${de(total, 'P2', codPreto)[0]}`);

    await n.recusa(404, 'POST', '/menu-fiscal/requisicoes-externas', {});
    await n.ok('GET', '/menu-fiscal/identificacao');
    const zip = await fetch(`http://localhost:${porta}/api/menu-fiscal/xml`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: n.cookie }, body: JSON.stringify({ inicio: '1999-01-01', fim: '1999-01-01' }) });
    assert.match(await zip.text(), /nroArquivo="0".*SEM INFORMACOES/);
    await new Navegador().recusa(401, 'GET', '/cron/dav-180');
  } finally {
    e.srv.closeAllConnections();
    e.srv.close();
  }
}

/** Entradas dos fornecedores LITE TESTE, com os vínculos de produto. Depois do financeiro (o título aponta para a nota) */
async function limparCompras() {
  await db.query('DELETE FROM com_entradas WHERE empresa_id = ? AND emitente_nome LIKE ?', [EMPRESA, MARCA]);
  await db.query('DELETE v FROM com_produtos_fornecedores v JOIN cad_pessoas p ON p.id = v.pessoa_id WHERE v.grupo_id = ? AND p.grupo_id = ? AND p.nome LIKE ?', [GRUPO, GRUPO, MARCA]);
}

/** Fase 5: nota de entrada. Depois das vendas e do financeiro (usa a unidade, o atributo e o caixa deles). Nunca chama a SEFAZ */
async function compras(n: Navegador) {
  const [[emp]]: any = await db.query("SELECT cnpj, paf_uf, DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS hoje FROM sys_empresas WHERE id = ?", [EMPRESA]);
  const { hoje } = emp;
  const [[un]]: any = await db.query("SELECT id FROM cad_produtos_unidades_medida WHERE grupo_id = ? AND nome = 'LITE TESTE unidade venda'", [GRUPO]);
  const [[modelo]]: any = await db.query("SELECT ncm, grupo_tributario_id FROM cad_produtos WHERE grupo_id = ? AND nome = 'LITE TESTE camisa'", [GRUPO]);
  const cor = (await n.ok('GET', '/atributos')).find((a: any) => a.nome === 'LITE TESTE cor venda');
  const base = `789${crypto.randomInt(100_000_000, 999_999_999)}`;
  const gtin = base + ((10 - ([...base].reduce((t, d, i) => t + Number(d) * (i % 2 ? 3 : 1), 0) % 10)) % 10);
  const cadastro = { sku: '', descricao: '', categoria_id: null, marca_id: null, unidade_id: un.id, preco_custo: 0, preco_venda: 50, ativo: 1, controla_lote: 0, atributos_selecionados: [], codigo_barras: '', ncm: modelo.ncm, cest: '2800100', iat: 'A', ippt: 'T', servico: 0, sem_gtin: true, grupo_tributario_id: modelo.grupo_tributario_id };
  const blusa = await n.ok('POST', '/produtos', { ...cadastro, nome: 'LITE TESTE blusa', tipo_produto: 'variacao_atributo' });
  const meia = await n.ok('POST', '/produtos', { ...cadastro, nome: 'LITE TESTE meia', tipo_produto: 'simples' });
  await n.ok('PUT', `/produtos/${blusa.id}/variacoes`, { atributos: [cor.id], variacoes: [{ valores: [cor.valores[0].id], preco_venda: 50, codigo_barras: gtin }, { valores: [cor.valores[1].id], preco_venda: 60 }] });
  const [azul, preto] = (await n.ok('GET', `/produtos/${blusa.id}/variacoes`)).variacoes;
  await n.ok('POST', '/movimentos', { tipo: 'entrada', produto_id: blusa.id, variante_id: azul.id, quantidade: 10, custo_unitario: 10 });
  /** [saldo, custo médio] */
  const posicao = async (produto: number, variante: number | null) => {
    const [[s]]: any = await db.query('SELECT COALESCE(SUM(s.quantidade), 0) AS q FROM est_estoque_saldo s JOIN cad_produtos_lotes l ON l.id = s.lote_id WHERE l.produto_id = ? AND l.variante_id <=> ?', [produto, variante]);
    const [[m]]: any = await db.query('SELECT custo_medio FROM est_estoque_movimentacoes WHERE empresa_id = ? AND produto_id = ? AND variante_id <=> ? ORDER BY id DESC LIMIT 1', [EMPRESA, produto, variante]);
    return [Number(s.q), Number(m?.custo_medio ?? 0)];
  };
  const titulos = async (entrada: number) => ((await db.query(
    'SELECT t.status, t.valor_total, p.id, p.valor_original, p.vencimento FROM fin_pagar_titulos t JOIN fin_pagar_parcelas p ON p.titulo_id = t.id WHERE t.empresa_id = ? AND t.entrada_id = ? ORDER BY p.numero', [EMPRESA, entrada])) as any)[0];

  // XML: blusa azul pelo código de barras da variação, meia em caixa com 12 sem código
  const doc = `${crypto.randomInt(10_000_000, 99_999_999)}000100`;
  const xml = (numero: number, dest = emp.cnpj) => {
    const chave = `4226${hoje.slice(5, 7)}${doc}55001${String(numero).padStart(9, '0')}1000012345`.slice(0, 44);
    const item = (k: number, cod: string, ean: string, nome: string, u: string, q: number, v: number, frete: number) =>
      `<det nItem="${k}"><prod><cProd>${cod}</cProd><cEAN>${ean}</cEAN><xProd>${nome}</xProd><NCM>${modelo.ncm}</NCM><CFOP>5102</CFOP><uCom>${u}</uCom><qCom>${q}</qCom><vUnCom>${v}</vUnCom><vProd>${(q * v).toFixed(2)}</vProd>${frete ? `<vFrete>${frete.toFixed(2)}</vFrete>` : ''}<indTot>1</indTot></prod><imposto><ICMS><ICMS00><CST>00</CST></ICMS00></ICMS></imposto></det>`;
    return `<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><NFe><infNFe Id="NFe${chave}" versao="4.00"><ide><cUF>42</cUF><natOp>Venda</natOp><mod>55</mod><serie>1</serie><nNF>${numero}</nNF><dhEmi>${hoje}T00:01:00-03:00</dhEmi><tpNF>1</tpNF></ide>
<emit><CNPJ>${doc}</CNPJ><xNome>LITE TESTE fornecedor</xNome><enderEmit><xLgr>Rua A</xLgr><nro>1</nro><xBairro>Centro</xBairro><cMun>4205407</cMun><xMun>Florianopolis</xMun><UF>SC</UF><CEP>88010000</CEP></enderEmit><IE>255123456</IE><CRT>3</CRT></emit><dest><CNPJ>${dest}</CNPJ><xNome>X</xNome></dest>
${item(1, 'B-1', gtin, 'BLUSA AZUL', 'UN', 10, 12, 10)}${item(2, 'M-1', 'SEM GTIN', 'MEIA CX 12', 'CX', 2, 60, 0)}
<total><ICMSTot><vProd>240.00</vProd><vST>0.00</vST><vFrete>10.00</vFrete><vSeg>0.00</vSeg><vDesc>0.00</vDesc><vIPI>0.00</vIPI><vOutro>0.00</vOutro><vNF>250.00</vNF></ICMSTot></total>
<cobr><dup><nDup>001</nDup><dVenc>${somarDias(hoje, 30)}</dVenc><vDup>125.00</vDup></dup><dup><nDup>002</nDup><dVenc>${somarDias(hoje, 60)}</dVenc><vDup>125.00</vDup></dup></cobr></infNFe></NFe><protNFe versao="4.00"><infProt><chNFe>${chave}</chNFe><cStat>100</cStat></infProt></protNFe></nfeProc>`;
  };
  await n.recusa(400, 'POST', '/entradas/importar', { xml: xml(1, '11222333000181') }); // nota de outra empresa
  const e1 = await n.ok('POST', '/entradas/importar', { xml: xml(1) });
  await n.recusa(409, 'POST', '/entradas/importar', { xml: xml(1) });
  const E1 = `/entradas/${e1.id}`;
  await n.recusa(400, 'POST', `${E1}/lancar`); // sem fornecedor
  await n.ok('POST', `${E1}/fornecedor`);
  let d = await n.ok('GET', E1);
  assert.deepEqual(d.itens.map((i: any) => [i.produto_id, i.variante_id]), [[blusa.id, azul.id], [null, null]]);
  await n.recusa(400, 'POST', `${E1}/lancar`); // meia sem produto
  d.itens[1] = { ...d.itens[1], produto_id: meia.id, fator: 12 };
  await n.ok('PUT', E1, { ...d, itens: [{ ...d.itens[0], variante_id: null }, d.itens[1]] });
  await n.recusa(400, 'POST', `${E1}/lancar`); // blusa sem a variação
  await n.ok('PUT', E1, d);

  // Estoque e contas a pagar são uma coisa só: sem a conta padrão de compras, nada entra
  const [[par]]: any = await db.query('SELECT conta_compra_id, atualizado_em FROM fin_parametros WHERE empresa_id = ?', [EMPRESA]);
  try {
    await db.query('UPDATE fin_parametros SET conta_compra_id = NULL WHERE empresa_id = ?', [EMPRESA]);
    await n.recusa(400, 'POST', `${E1}/lancar`);
  } finally {
    await db.query('UPDATE fin_parametros SET conta_compra_id = ?, atualizado_em = ? WHERE empresa_id = ?', [par.conta_compra_id, par.atualizado_em, EMPRESA]);
  }
  assert.deepEqual(await posicao(blusa.id, azul.id), [10, 10]);
  assert.equal((await n.ok('GET', E1)).status, 'em_conferencia');

  // 10 a 10,00 + 10 a (120,00 + frete 10,00) ÷ 10 = 13,00 → médio 11,50; 2 caixas de 60,00 com 12 → 24 a 5,00
  await n.ok('POST', `${E1}/lancar`);
  assert.deepEqual([await posicao(blusa.id, azul.id), await posicao(blusa.id, preto.id), await posicao(meia.id, null)], [[20, 11.5], [0, 0], [24, 5]]);
  let t = await titulos(e1.id);
  assert.deepEqual(t.map((x: any) => [x.status, Number(x.valor_total), Number(x.valor_original), String(x.vencimento).slice(0, 10)]), [['aberto', 250, 125, somarDias(hoje, 30)], ['aberto', 250, 125, somarDias(hoje, 60)]]);
  console.log('Entrada: 10 a 10,00 + 10 a 13,00 (12,00 + frete) = custo médio 11,50; nota de 250,00 = 2 parcelas a pagar de 125,00');
  await n.ok('POST', `${E1}/lancar`); // repetir não duplica
  assert.equal((await titulos(e1.id)).length, 2);
  assert.deepEqual(await posicao(meia.id, null), [24, 5]);
  await n.recusa(409, 'DELETE', E1);

  // A próxima nota do fornecedor já vem com o produto e o fator
  const e2 = await n.ok('POST', '/entradas/importar', { xml: xml(2) });
  d = await n.ok('GET', `/entradas/${e2.id}`);
  assert.deepEqual(d.itens.map((i: any) => [i.produto_id, i.variante_id, Number(i.fator)]), [[blusa.id, azul.id, 1], [meia.id, null, 12]]);
  await n.ok('DELETE', `/entradas/${e2.id}`);

  // Parcela paga impede o estorno inteiro; sem ela, o estoque, o custo e o título voltam
  const [[cx]]: any = await db.query("SELECT id FROM fin_contas_financeiras WHERE empresa_id = ? AND nome = 'LITE TESTE caixa'", [EMPRESA]);
  const P = `/financ/pagar/parcelas/${t[0].id}`;
  const paga = await n.ok('POST', `${P}/baixas`, { data_pagamento: hoje, conta_financeira_id: cx.id, valor_pago: '125.00' });
  await n.recusa(400, 'POST', `${E1}/estornar`, {});
  await n.recusa(409, 'POST', `${E1}/estornar`, { motivo: 'teste' });
  assert.deepEqual(await posicao(blusa.id, azul.id), [20, 11.5]);
  const idBaixa = paga.baixa_id ?? paga.id ?? ((await db.query('SELECT id FROM fin_pagar_baixas WHERE parcela_id = ? ORDER BY id DESC LIMIT 1', [t[0].id])) as any)[0][0].id;
  await n.ok('POST', `/financ/pagar/baixas/${idBaixa}/estornar`, { motivo: 'teste' });
  await n.ok('POST', `${E1}/estornar`, { motivo: 'teste' });
  assert.deepEqual([await posicao(blusa.id, azul.id), (await posicao(meia.id, null))[0]], [[10, 10], 0]);
  assert.ok((await titulos(e1.id)).every((x: any) => x.status === 'cancelado'));

  // Nota digitada, sem parcelas: entra no estoque e não gera título
  const forn = (await n.ok('GET', E1)).pessoa_id;
  const cab = { pessoa_id: forn, modelo: '01', numero_nf: 77, serie: '1', data_emissao: hoje, chave: '' };
  const e3 = await n.ok('POST', '/entradas/manual', cab);
  await n.recusa(409, 'POST', '/entradas/manual', cab);
  const linha = { id: 0, produto_id: blusa.id, variante_id: preto.id, quantidade_xml: 5, preco_unitario_xml: 20, valor_desconto: 10 };
  d = await n.ok('GET', `/entradas/${e3.id}`);
  await n.ok('PUT', `/entradas/${e3.id}`, { ...d, itens: [linha] });
  await n.ok('POST', `/entradas/${e3.id}/lancar`);
  assert.deepEqual([await posicao(blusa.id, preto.id), (await titulos(e3.id)).length], [[5, 18], 0]);
  const lista = await n.ok('GET', `/entradas?de=${hoje}`);
  assert.deepEqual([e1.id, e3.id].map((id) => { const x = lista.find((l: any) => l.id === id); return [x.status, Number(x.valor_total), Number(x.parcelas)]; }), [['estornada', 250, 2], ['lancada', 90, 0]]);

  // Pré-cadastro: não vale com PAF
  const pre = await n.chamar('POST', '/produtos/pre-cadastro', { nome: 'LITE TESTE pré', unidade_id: un.id });
  assert.equal(pre.status, emp.paf_uf ? 400 : 200, pre.json?.error);

  // Só no Pro
  for (const c of ['/xmls/nfe?de=2026-01-01', '/xmls/cte?de=2026-01-01', '/xmls/nfe/1/xml', '/produtos-fornecedores', '/config']) await n.recusa(404, 'GET', c);
  for (const c of ['/xmls/cte/buscar', '/xmls/nfse/buscar', '/xmls/nfe/zip']) await n.recusa(404, 'POST', c);
}

const PORTA_BANCOS = 3997;
/** erp-bancos de mentira: grava boleto e ocorrência na conta LITE TESTE, como o de verdade, e guarda o que recebeu */
function bancosFalso(conta: number) {
  const recebidos: any[] = [];
  const pix = new Map<string, any>();
  const srv = http.createServer((req, res) => comBanco(BANCO, async () => {
    let corpo = '';
    for await (const p of req) corpo += p;
    const b = JSON.parse(corpo || '{}');
    const url = req.url!.replace(/^\/api/, '');
    recebidos.push({ url, ...b });
    const devolver = (x: object) => (res.setHeader('Content-Type', 'application/json'), res.end(JSON.stringify({ success: true, ...x })));
    const [corpoToken, assinatura] = String(req.headers.authorization).split(' ')[1].split('.');
    const tok = JSON.parse(Buffer.from(corpoToken, 'base64url').toString());
    if (tok.emp !== EMPRESA || lerRef(tok.uid).banco !== BANCO || !assinatura) return (res.statusCode = 403), devolver({ success: false, error: 'empresa errada' });
    if (url === '/boletos') {
      const [r]: any = await db.query('INSERT INTO ban_boletos SET ?, data_emissao = CURDATE(), criado_em = NOW()', [{
        empresa_id: EMPRESA, conta_id: conta, referencia: b.referencia, canal: 'api', situacao: 'registrado', seu_numero: 'TESTE', data_vencimento: b.dataVencimento, valor: b.valor,
        pagador_documento: b.pagador.documento, pagador_nome: b.pagador.nome, linha_digitavel: '0'.repeat(47), dados: JSON.stringify(b),
      }]);
      return devolver({ boleto: { id: r.insertId, referencia: b.referencia, situacao: 'registrado' } });
    }
    if (/^\/boletos\/\d+\/instrucoes$/.test(url)) return devolver({ local: false, boleto: { situacao: 'registrado' } });
    if (/^\/boletos\/\d+\/pdf$/.test(url)) return void res.end('%PDF-teste');
    if (url.startsWith('/ocorrencias?')) {
      const desde = Number(new URLSearchParams(url.split('?')[1]).get('desde'));
      const [l]: any = await db.query(
        `SELECT o.id, b.referencia, o.conta_id AS contaId, o.tipo, o.data_ocorrencia AS dataOcorrencia, o.data_credito AS dataCredito, o.valor_pago AS valorPago, o.valor_juros AS valorJuros, o.valor_tarifa AS valorTarifa
           FROM ban_ocorrencias o JOIN ban_boletos b ON b.id = o.boleto_id WHERE o.conta_id = ? AND o.id > ? ORDER BY o.id`, [conta, desde]);
      return devolver({ ocorrencias: l, ultimoId: l.at(-1)?.id ?? desde });
    }
    if (url === '/pix/cobrancas') {
      const txid = `LITETESTE${crypto.randomBytes(12).toString('hex')}`;
      pix.set(txid, { txid, status: 'ATIVA', valor: b.valor, pixCopiaECola: `PIX-${txid}` });
      return devolver({ contaId: conta, cobranca: pix.get(txid) });
    }
    const x = pix.get(url.split('/').pop()!);
    if (x) return devolver({ cobranca: x });
    res.statusCode = 404;
    devolver({ success: false, error: 'não existe' });
  }));
  return { srv, recebidos, pix };
}

/** Fila, Pix e boletos do teste. antes: o que aponta para as parcelas; depois: o que as baixas e as contas apontam */
async function limparBancos(quando: 'antes' | 'depois') {
  const CONTA = 'SELECT id FROM ban_contas WHERE empresa_id = ? AND descricao LIKE ?';
  if (quando === 'antes') {
    await db.query(`DELETE ev FROM fin_eventos ev JOIN ban_boletos b ON b.empresa_id = ev.empresa_id AND b.referencia = ev.payload->>'$.referencia' WHERE b.conta_id IN (${CONTA})`, [EMPRESA, MARCA]);
    await db.query("DELETE FROM fin_eventos WHERE empresa_id = ? AND tipo = 'pix.recebido' AND payload->>'$.txid' LIKE 'LITETESTE%'", [EMPRESA]);
    await db.query("DELETE FROM fin_pix_cobrancas WHERE empresa_id = ? AND txid LIKE 'LITETESTE%'", [EMPRESA]);
  } else {
    await db.query(`DELETE FROM ban_ocorrencias WHERE conta_id IN (${CONTA})`, [EMPRESA, MARCA]);
    await db.query(`DELETE FROM ban_boletos WHERE conta_id IN (${CONTA})`, [EMPRESA, MARCA]);
    await db.query('DELETE FROM ban_contas WHERE empresa_id = ? AND descricao LIKE ?', [EMPRESA, MARCA]);
  }
}

/** Fase 6: o ciclo inteiro (compra, estoque, pedido, nota, título, boleto, Pix e painel). Usa o fornecedor, o cliente e as naturezas dos testes anteriores */
async function ciclo(n: Navegador) {
  const [[emp]]: any = await db.query("SELECT paf_uf, DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS hoje FROM sys_empresas WHERE id = ?", [EMPRESA]);
  const { hoje } = emp;
  const umId = async (sql: string) => ((await db.query(sql, [GRUPO])) as any)[0][0]?.id as number;
  const cliente = await umId("SELECT p.id FROM cad_pessoas p WHERE p.grupo_id = ? AND p.nome = 'LITE TESTE cliente venda'");
  if (!cliente) return void console.log('Ciclo NÃO testado: o cliente dele nasce no teste da emissão, que não rodou.');
  const fornecedor = await umId("SELECT p.id FROM cad_pessoas p WHERE p.grupo_id = ? AND p.nome = 'LITE TESTE fornecedor'");
  const nat = await umId("SELECT id FROM ven_naturezas_operacao WHERE empresa_id = ? AND descricao = 'LITE TESTE venda'");
  const [[modelo]]: any = await db.query("SELECT ncm, grupo_tributario_id, unidade_id FROM cad_produtos WHERE grupo_id = ? AND nome = 'LITE TESTE camisa'", [GRUPO]);
  const painel = async () => {
    const [o, f] = [await n.ok('GET', '/painel'), await n.ok('GET', '/financ/painel')];
    return [o.vendas.hoje, o.vendas.mes, o.vendas.qtd_hoje, o.vendas.pendentes.pedidos, o.estoque.valor, o.estoque.com_estoque, f.receber.total, f.pagar.total].map(Number);
  };
  const antes = await painel();
  const mudou = async () => (await painel()).map((x, i) => Math.round((x - antes[i]) * 100) / 100);

  // Compra: 10 canecas a 8,00 = 80,00, uma parcela
  const caneca = await n.ok('POST', '/produtos', { nome: 'LITE TESTE caneca', tipo_produto: 'simples', sku: '', descricao: '', categoria_id: null, marca_id: null, preco_custo: 0, preco_venda: 25, ativo: 1, controla_lote: 0, atributos_selecionados: [], codigo_barras: '', cest: '2800100', iat: 'A', ippt: 'T', servico: 0, sem_gtin: true, ...modelo });
  const ent = await n.ok('POST', '/entradas/manual', { pessoa_id: fornecedor, modelo: '01', numero_nf: 78, serie: '1', data_emissao: hoje, chave: '' });
  const d = await n.ok('GET', `/entradas/${ent.id}`);
  await n.ok('PUT', `/entradas/${ent.id}`, { ...d, itens: [{ id: 0, produto_id: caneca.id, quantidade_xml: 10, preco_unitario_xml: 8, valor_desconto: 0 }], parcelas: [{ numero: '1', vencimento: somarDias(hoje, 30), valor: 80 }] });
  await n.ok('POST', `/entradas/${ent.id}/lancar`);
  assert.deepEqual(await mudou(), [0, 0, 0, 0, 80, 1, 0, 80]);

  // Pedido de 4 × 25,00 em 2 parcelas
  const ped = await n.ok('POST', '/davs', {
    tipo: 'pedido', natureza_id: nat, pessoa_id: cliente, data_emissao: hoje, modalidade_frete: 9, valor_frete: 0,
    itens: [{ produto_id: caneca.id, variante_id: null, descricao: '', unidade: 'UN', quantidade: 4, preco_unitario: 25, valor_desconto: 0 }],
    parcelas: [30, 60].map((x) => ({ vencimento: somarDias(hoje, x), forma_pagamento: 'Boleto', valor: 50 })),
  });
  assert.equal((await mudou())[3], 1);

  const link = await fetch(`http://localhost:${porta}/api/abrir/nfe`, { redirect: 'manual', headers: { Cookie: n.cookie } });
  if (!link.headers.get('location')?.startsWith(`http://localhost:${PORTA_EMISSOR}/#sso=`)) return void console.log('Ciclo completo, boleto e Pix NÃO testados: o servidor não aponta para o emissor de mentira.');
  const e = emissor();
  await new Promise<void>((ok) => e.srv.listen(PORTA_EMISSOR, ok));
  const [ban]: any = await db.query('INSERT INTO ban_contas SET ?, criado_em = NOW()', [{ empresa_id: EMPRESA, descricao: 'LITE TESTE conta', banco_codigo: '999', agencia: '1', conta: '1', ativo: 1 }]);
  const falso = bancosFalso(ban.insertId);
  await new Promise<void>((ok) => falso.srv.listen(PORTA_BANCOS, ok));
  const CURSOR = "empresa_id = ? AND tipo = 'bancos.cursor'";
  const [[cursor]]: any = await db.query(`SELECT * FROM fin_eventos WHERE ${CURSOR}`, [EMPRESA]);
  try {
    // Nota: baixa o estoque e gera o título
    const venda = await n.ok('POST', `/pedidos/${ped.id}/faturar`);
    const apoio = await n.ok('GET', '/apoio');
    const inter = apoio.intermediadorProprio ?? apoio.intermediadores.find((i: any) => i.tipo === 'P')?.id;
    if (emp.paf_uf && inter) await db.query('UPDATE ven_venda_parcelas SET intermediador_id = ? WHERE venda_id = ? AND intermediador_id IS NULL', [inter, venda.id]);
    assert.equal((await n.ok('POST', `/vendas/${venda.id}/emitir`)).situacao, 'autorizada');
    assert.deepEqual(await mudou(), [100, 100, 1, 0, 48, 1, 100, 80]);
    const [ps]: any = await db.query('SELECT p.id, p.numero FROM fin_receber_parcelas p JOIN fin_receber_titulos t ON t.id = p.titulo_id WHERE t.empresa_id = ? AND t.venda_id = ? ORDER BY p.numero', [EMPRESA, venda.id]);
    const P = (i: number) => `/financ/receber/parcelas/${ps[i].id}`;

    const conta = await n.ok('POST', '/financ/contas-financeiras', { nome: 'LITE TESTE banco boleto', tipo: 'banco', ban_conta_id: ban.insertId, saldo_inicial: '0', data_saldo_inicial: somarDias(hoje, -1), ativo: true, usuarios: [] });
    const solta = await n.ok('POST', '/financ/contas-financeiras', { nome: 'LITE TESTE sem boleto', tipo: 'banco', saldo_inicial: '0', data_saldo_inicial: somarDias(hoje, -1), ativo: true, usuarios: [] });
    const corpo = { conta_financeira_id: conta.id };
    const saldo = async () => Number((await n.ok('GET', '/financ/contas-financeiras')).find((c: any) => c.id === conta.id).saldo);
    await n.recusa(400, 'POST', `${P(0)}/boleto`, { conta_financeira_id: solta.id });

    // Sonda: uma consulta (só leitura) diz se o servidor fala com o banco de mentira, antes de emitir qualquer coisa
    const sonda = 'LITETESTESONDA';
    const [s]: any = await db.query("INSERT INTO fin_pix_cobrancas SET ?, expira_em = NOW()", [{ empresa_id: EMPRESA, parcela_id: ps[0].id, conta_financeira_id: conta.id, txid: sonda, tipo: 'cob', valor: 1, pix_emv: 'x', vencimento: hoje }]);
    const r = await n.chamar('POST', `/financ/pix/${s.insertId}/consultar`);
    await db.query('DELETE FROM fin_pix_cobrancas WHERE id = ?', [s.insertId]);
    if (!falso.recebidos.some((x) => x.url.endsWith(sonda))) return void console.log(`Boleto e Pix NÃO testados: o servidor não aponta para o banco de mentira (${r.status}).`);

    // Boleto: valor, vencimento, pagador e encargos da parcela. Prorrogar avisa o banco; reemitir baixa o anterior
    await n.ok('POST', `${P(0)}/boleto`, corpo);
    const pedido = falso.recebidos.at(-1);
    assert.deepEqual([pedido.referencia, pedido.contaId, pedido.valor, pedido.dataVencimento, pedido.multa.percentual, pedido.juros.percentualMensal, pedido.pagador.nome], [`FIN-P${ps[0].id}-1`, ban.insertId, 50, somarDias(hoje, 30), 2, 1, 'LITE TESTE cliente venda']);
    await n.ok('POST', `${P(0)}/prorrogar`, { vencimento: somarDias(hoje, 35), manter_encargos_original: false, motivo: null });
    assert.equal(falso.recebidos.at(-1).tipo, 'alterar_vencimento');
    await n.ok('POST', `${P(0)}/boleto`, corpo);
    assert.equal(falso.recebidos.at(-1).tipo, 'baixar');
    const { boletos } = await n.ok('GET', `${P(0)}/cobrancas`);
    assert.deepEqual(boletos.map((b: any) => [b.referencia, Number(b.ativo)]), [[`FIN-P${ps[0].id}-2`, 1], [`FIN-P${ps[0].id}-1`, 0]]);
    const pdf = await fetch(`http://localhost:${porta}/api/financ/boletos/${boletos[0].boleto_id}/pdf`, { headers: { Cookie: n.cookie } });
    assert.deepEqual([pdf.headers.get('content-type'), await pdf.text()], ['application/pdf', '%PDF-teste']);

    // Pago no banco com tarifa de 2,00: quita a parcela, entram 48,00, e ler de novo não baixa outra vez
    await db.query('INSERT INTO ban_ocorrencias SET ?, data_ocorrencia = CURDATE(), data_credito = CURDATE(), criado_em = NOW()', [{ empresa_id: EMPRESA, conta_id: ban.insertId, boleto_id: boletos[0].boleto_id, nosso_numero: '1', origem: 'api', tipo: 'liquidacao', valor_pago: 50, valor_juros: 0, valor_tarifa: 2 }]);
    const s1 = await n.ok('POST', '/financ/bancos/sincronizar');
    assert.deepEqual([s1.baixadas, s1.erros, await saldo()], [1, [], 48]);
    assert.equal((await n.ok('POST', '/financ/bancos/sincronizar')).baixadas, 0);
    await n.recusa(400, 'POST', `${P(0)}/boleto`, corpo); // quitada

    // Pix: a mesma cobrança enquanto vale; o pagamento baixa uma vez só
    const px = await n.ok('POST', `${P(1)}/pix`, corpo);
    assert.equal((await n.ok('POST', `${P(1)}/pix`, corpo)).txid, px.txid);
    assert.equal((await n.ok('POST', `/financ/pix/${px.id}/consultar`)).status, 'ATIVA');
    Object.assign(falso.pix.get(px.txid), { status: 'CONCLUIDA', endToEndId: `E${px.txid}`.slice(0, 32), pagoEm: new Date().toISOString() });
    const s2 = await n.ok('POST', '/financ/bancos/sincronizar');
    assert.deepEqual([s2.pix, s2.erros, await saldo()], [1, [], 98]);
    assert.equal((await n.ok('POST', '/financ/bancos/sincronizar')).pix, 0);
    const [cob] = (await n.ok('GET', `${P(1)}/cobrancas`)).pix;
    const [[agora]]: any = await db.query("SELECT DATE_FORMAT(NOW(), '%Y-%m-%d %H') AS h, DATE_FORMAT(NOW() - INTERVAL 1 MINUTE, '%Y-%m-%d %H') AS h1");
    assert.ok([agora.h, agora.h1].includes(String(cob.pago_em).slice(0, 13)), `hora de Brasília na tela: ${cob.pago_em}`);
    assert.deepEqual(await mudou(), [100, 100, 1, 0, 48, 1, 0, 80]);
    const [st]: any = await db.query('SELECT status FROM fin_receber_titulos WHERE empresa_id = ? AND venda_id = ?', [EMPRESA, venda.id]);
    assert.equal(st[0].status, 'quitado');
    console.log('Ciclo: compra de 10 × 8,00 = 80,00 a pagar; venda de 4 × 25,00 = 100,00; boleto de 50,00 − tarifa 2,00 + Pix de 50,00 = 98,00 na conta; restam 6 × 8,00 = 48,00 em estoque');
  } finally {
    await db.query(`DELETE FROM fin_eventos WHERE ${CURSOR}`, [EMPRESA]);
    if (cursor) await db.query('INSERT INTO fin_eventos SET ?', [{ ...cursor, payload: typeof cursor.payload === 'string' ? cursor.payload : JSON.stringify(cursor.payload) }]);
    for (const x of [e.srv, falso.srv]) x.closeAllConnections(), x.close();
  }
}

async function limpar() {
  await limparBancos('antes');
  await limparFinanceiro();
  await limparBancos('depois');
  await limparCompras();
  await limparVendas();
  await limparCadastros();
  await db.query("DELETE FROM bmsoft.login_banco WHERE login LIKE 'lite.teste.%' AND banco = ?", [BANCO]);
  const [l]: any = await db.query("SELECT id FROM sys_usuarios WHERE login LIKE 'lite.teste.%' AND empresa_id = ?", [EMPRESA]);
  const ids = l.map((x: any) => x.id);
  if (!ids.length) return;
  // rel_relatorios: os relatórios que o Pro grava por usuário (o banco de testes tem a chave estrangeira)
  for (const t of ['sys_usuarios_empresas', 'sys_usuarios_modulos', 'rel_relatorios']) await db.query(`DELETE FROM ${t} WHERE usuario_id IN (?)`, [ids]);
  await db.query('DELETE FROM sys_usuarios WHERE id IN (?)', [ids]);
}

/**
 * Banco pelo login (bmsoft.login_banco): o teste roda no BANCO e compara com um usuário do banco padrão (fora da tabela).
 * No padrão só lê: a sessão é montada aqui, sem a senha do usuário.
 */
async function bancoDoUsuario(admin: Navegador, novo: object) {
  const [[l]]: any = await db.query(
    "SELECT u.login, ? AS banco FROM ??.sys_usuarios u WHERE u.ativo = 1 AND COALESCE(u.nivel, 'user') <> 'super' AND NOT EXISTS (SELECT 1 FROM bmsoft.login_banco b WHERE b.login = u.login) ORDER BY u.login LIMIT 1",
    [BANCO_PADRAO, BANCO_PADRAO],
  );
  if (!l) return void console.log('Banco pelo login NÃO testado: nenhum usuário ativo no banco padrão.');
  await admin.recusa(409, 'POST', '/usuarios', { ...novo, login: l.login.toUpperCase() }); // já diz outro banco

  const [[u]]: any = await db.query(
    `SELECT u.id, u.login, u.nivel, u.senha_hash, e.id AS empresa, e.grupo_id, COALESCE(NULLIF(e.nome_fantasia, ''), e.razao_social) AS nome
       FROM ??.sys_usuarios u JOIN ??.sys_empresas e ON e.id = u.empresa_id WHERE u.login = ? AND u.ativo = 1`,
    [l.banco, l.banco, l.login],
  );
  assert.ok(u, `${l.login} está em login_banco mas não no ${l.banco}`);
  // Sem senha gravada, qualquer uma entraria (primeiro acesso): não tenta
  if (String(u.senha_hash ?? '').trim()) {
    const r = await new Navegador().chamar('POST', '/login', { login: ` ${l.login.toUpperCase()} `, senha: 'errada' });
    assert.deepEqual([r.status, r.json.error], [401, 'Usuário/senha inválido(s).'], 'o login procura o usuário no banco dele');
  }

  const outro = new Navegador();
  const sessao = { userId: u.id, userName: u.login, empresaId: u.empresa, empresaNome: u.nome, grupoId: u.grupo_id, role: u.nivel || 'user', isLoggedIn: true, dbConfig: { database: l.banco } };
  outro.cookie = `bm_lite_sessao=${await sealData(sessao, { password: process.env.SESSION_SECRET! })}`;
  const logins = async (banco: string, empresa: number) =>
    ((await db.query("SELECT login FROM ??.sys_usuarios WHERE empresa_id = ? AND COALESCE(nivel, 'user') <> 'super' ORDER BY login", [banco, empresa])) as any)[0].map((x: any) => x.login).sort();
  const [daqui, dela] = [await logins(BANCO, EMPRESA), await logins(l.banco, u.empresa)];
  assert.notDeepEqual(daqui, dela);
  // Chamadas ao mesmo tempo, cada uma no seu banco
  await Promise.all(Array.from({ length: 20 }, async (_, i) => {
    const lista = (await (i % 2 ? outro : admin).ok('GET', '/usuarios')).map((x: any) => x.login).sort();
    assert.deepEqual(lista, i % 2 ? dela : daqui);
  }));
  for (const c of ['/painel', '/financ/painel', '/produtos', '/vendas', '/entradas', '/financ/receber/parcelas']) await outro.ok('GET', c);
}

async function main() {
  assert.notEqual(BANCO, BANCO_PADRAO, `o MYSQL_DATABASE do .env é o banco de testes: o teste precisa do login pelo bmsoft.login_banco`);
  const grupo = await grupoDemonstracao();
  await limpar();
  // O admin nasce direto no banco: entra na tabela como o cadastro de usuários faria
  await db.query('INSERT INTO bmsoft.login_banco (login, banco) VALUES (?, ?)', ['lite.teste.admin', BANCO]);
  const [ins]: any = await db.query('INSERT INTO sys_usuarios SET ?', [
    { grupo_id: grupo, empresa_id: EMPRESA, login: 'lite.teste.admin', nome: 'Teste Lite', senha_hash: bcrypt.hashSync(senha, 10), nivel: 'admin', ativo: 1 },
  ]);
  const admin = new Navegador();
  const comum = new Navegador();

  // Login
  await admin.recusa(401, 'GET', '/user');
  await admin.recusa(401, 'POST', '/login', { login: 'lite.teste.admin', senha: 'errada' });
  await admin.ok('POST', '/login', { login: 'lite.teste.admin', senha });
  const eu = await admin.ok('GET', '/user');
  assert.equal(eu.admin, true);
  assert.deepEqual(Object.keys(eu).sort(), ['admin', 'empresaNome', 'grupoPaf', 'pafUf', 'userName']);

  // Usuários
  const novo = { nome: 'Comum', login: 'lite.teste.comum', senha, nivel: 'user', ativo: true };
  const { id } = await admin.ok('POST', '/usuarios', novo);
  await admin.recusa(409, 'POST', '/usuarios', novo);
  await admin.recusa(400, 'POST', '/usuarios', { ...novo, login: 'lite.teste.x', nivel: 'super' });
  await admin.recusa(400, 'PUT', `/usuarios/${ins.insertId}`, { ...novo, login: 'lite.teste.admin' }); // rebaixar a si mesmo
  await admin.recusa(400, 'DELETE', `/usuarios/${ins.insertId}`);
  const [[fora]]: any = await db.query('SELECT id FROM sys_usuarios WHERE empresa_id <> ? LIMIT 1', [EMPRESA]);
  if (fora) await admin.recusa(404, 'PUT', `/usuarios/${fora.id}`, { ...novo, login: 'lite.teste.invasao' });
  assert.ok((await admin.ok('GET', '/usuarios')).every((u: any) => u.nivel !== 'super' && !('senha_hash' in u)));

  await bancoDoUsuario(admin, novo);

  // Usuário comum: entra, mas não vê nem altera as configurações
  await comum.ok('POST', '/login', { login: novo.login, senha });
  assert.equal((await comum.ok('GET', '/user')).admin, false);
  for (const c of ['/usuarios', '/empresa', '/empresa/certificado', '/empresa/smtp']) await comum.recusa(403, 'GET', c);
  await comum.recusa(403, 'PUT', '/empresa', {});

  // Nível e inativação valem na hora, sem novo login
  await admin.ok('PUT', `/usuarios/${id}`, { ...novo, senha: '', nivel: 'admin' });
  await comum.ok('GET', '/empresa');
  await admin.ok('DELETE', `/usuarios/${id}`);
  await comum.recusa(401, 'GET', '/user');
  await comum.recusa(401, 'POST', '/login', { login: novo.login, senha });

  // Empresa: regravar o que está lá não muda nada; o CNPJ da tela é ignorado
  const antes = await admin.ok('GET', '/empresa');
  await admin.recusa(400, 'PUT', '/empresa', { ...antes, razao_social: ' ' });
  await admin.recusa(400, 'PUT', '/empresa', { ...antes, cep: '123' });
  await admin.ok('PUT', '/empresa', { ...antes, cnpj: '00000000000000' });
  assert.deepEqual(await admin.ok('GET', '/empresa'), antes);

  // Certificado: só leitura e recusa
  const { certificado } = await admin.ok('GET', '/empresa/certificado');
  assert.ok(!certificado || (!('arquivo' in certificado) && !('senha' in certificado)));
  await admin.recusa(400, 'PUT', '/empresa/certificado', { arquivo: Buffer.from('lixo').toString('base64'), nome: 'x.pfx', senha: 'x' });
  assert.deepEqual((await admin.ok('GET', '/empresa/certificado')).certificado, certificado);

  // E-mail
  if ((await admin.ok('GET', '/empresa/smtp')).smtp) console.log('E-mail: a empresa já tem conta, gravação não testada.');
  else {
    const conta = { host: 'smtp.exemplo.test', porta: '587', usuario: 'a@exemplo.test', senha: 'segredo', usa_ssl: false, usa_tls: true };
    try {
      await admin.ok('PUT', '/empresa/smtp', conta);
      await admin.ok('PUT', '/empresa/smtp', { ...conta, senha: '', remetente: 'Teste' });
      const { smtp } = await admin.ok('GET', '/empresa/smtp');
      assert.ok(smtp.tem_senha && !('senha' in smtp) && smtp.remetente === 'Teste');
      await admin.recusa(400, 'POST', '/empresa/smtp/testar', { ...conta, host: 'outro.exemplo.test', senha: '' });
    } finally {
      await admin.ok('DELETE', '/empresa/smtp');
    }
  }

  // Preferências de lista: não mexem nas dos outros módulos
  await db.query('UPDATE sys_usuarios SET config_listas = ? WHERE id = ?', ['{"financ_listas":{"a":1}}', ins.insertId]);
  await admin.ok('PUT', '/user/config-listas', { usuarios: { grade: 'ambas' } });
  const [[cfg]]: any = await db.query('SELECT config_listas FROM sys_usuarios WHERE id = ?', [ins.insertId]);
  assert.deepEqual(JSON.parse(cfg.config_listas), { financ_listas: { a: 1 }, lite_listas: { usuarios: { grade: 'ambas' } } });

  await cadastrosEEstoque(admin, grupo);
  await financeiro(admin);
  await vendas(admin);
  await compras(admin);
  await ciclo(admin);

  await admin.ok('POST', '/logout');
  await admin.recusa(401, 'GET', '/user');
  console.log('Teste do Lite: tudo certo.');
}

comBanco(BANCO, main)
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await comBanco(BANCO, limpar).catch((e) => console.error('Limpeza dos usuários de teste:', e));
    await db.end();
  });
