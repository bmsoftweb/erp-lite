import { contaParam, parametros } from './comum.js';
import { masterPool as pool, transacao } from './db.js';
import { ErroHttp, falha, idOuNull } from './http.js';
import type { SessionData } from './session.js';
import { cancelarPorOrigem, criarTitulo, situacaoPessoa } from './titulos.js';

/**
 * O que os arquivos do erp-vendas pedem ao financeiro. No Pro é chamada HTTP ao erp-financ; no Lite, função direta, com
 * as mesmas regras. Título que não saiu ou não foi cancelado na hora: a rodada agendada do erp-financ (mesmo banco) acerta,
 * menos o da venda sem cliente, que só o Lite gera.
 */

/** Mesma sessão da chamada entre módulos do Pro (rotaModulo), com quem fez a venda na auditoria */
const sistema = (empresa: number, usuario?: number | null): SessionData => ({ isLoggedIn: true, empresaId: empresa, userId: usuario ?? undefined, userName: 'sistema', role: 'sistema' });
const daVenda = async (empresa: number, vendaId: number) => {
  const [[v]]: any = await pool.query('SELECT usuario_id FROM ven_vendas WHERE id = ? AND empresa_id = ?', [vendaId, empresa]);
  return sistema(empresa, v?.usuario_id);
};

/** Banco do boleto (plano, pedido, venda): conta financeira do tipo banco, ativa e da empresa */
export async function contaBoleto(db: { query: (...a: any[]) => Promise<any> }, empresa: number, id: unknown): Promise<number | null> {
  const conta = idOuNull(id);
  if (!conta) return null;
  const [[c]] = await db.query("SELECT id FROM fin_contas_financeiras WHERE id = ? AND empresa_id = ? AND tipo = 'banco' AND ativo = 1", [conta, empresa]);
  return c ? conta : falha('Banco do boleto inválido ou inativo.');
}

/** Formas cobradas pela própria loja: são venda a prazo mesmo vencendo no dia (igual ao erp-vendas) */
const COBRADAS_PELA_LOJA = new Set(['Boleto', 'Cheque', 'Cartão da loja', 'Crédito em loja']);

/** Venda a prazo: cliente bloqueado, com parcela vencida ou sem limite não compra */
export async function conferirCredito(empresa: number, pessoaId: number | null, emissao: string, parcelas: any[]) {
  if (!pessoaId) return;
  const centavos = parcelas
    .filter((p) => COBRADAS_PELA_LOJA.has(p.forma_pagamento) || String(p.vencimento).slice(0, 10) > emissao)
    .reduce((s, p) => s + Math.round(Number(p.valor) * 100), 0);
  if (!centavos) return;
  const r = await situacaoPessoa(sistema(empresa), pessoaId, (centavos / 100).toFixed(2));
  if (!r.pode_vender_a_prazo) falha(`Venda a prazo bloqueada: ${r.motivos.join(' ')}`, 409);
}

/** Antes de emitir: sem as contas padrão o título a receber não nasceria, e a nota já teria saído */
export async function conferirFinanceiro(empresa: number) {
  const p = await parametros(pool, empresa);
  try {
    contaParam(p, 'conta_venda_id', 'Receita de vendas');
    contaParam(p, 'centro_custo_padrao_id', 'Centro de custo padrão');
  } catch {
    falha('Falta criar os cadastros padrão do financeiro antes de emitir: Cadastros › Contas e formas › Parâmetros.');
  }
}

/**
 * Pessoa do título da venda sem cliente (fin_receber_titulos exige uma): um cadastro por grupo, achado pelo código e criado na
 * primeira vez. Inativo, para não aparecer na escolha do cliente: a venda e a nota continuam sem destinatário.
 */
export async function consumidorFinal(db: { query: (...a: any[]) => Promise<any> }, empresa: number): Promise<number> {
  const [r] = await db.query(
    `INSERT INTO cad_pessoas (grupo_id, codigo, nome, tipo_pessoa, is_cliente, ativo, observacoes_internas)
     SELECT grupo_id, 'CONSUMIDOR', 'Consumidor final', 'F', 1, 0, 'Criado pelo sistema: recebe os títulos das vendas sem cliente.' FROM sys_empresas WHERE id = ?
     ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(cad_pessoas.id), date_delete = NULL`,
    [empresa],
  );
  return r.insertId;
}

/** Nota autorizada: título a receber da venda (com alguma parcela que não seja "Sem pagamento"). Não falha a venda */
export async function gerarTitulo(empresa: number, vendaId: number) {
  try {
    const [[v]]: any = await pool.query(
      "SELECT 1 AS ok FROM ven_vendas v WHERE v.id = ? AND EXISTS (SELECT 1 FROM ven_venda_parcelas p WHERE p.venda_id = v.id AND p.forma_pagamento <> 'Sem pagamento')",
      [vendaId],
    );
    if (!v) return;
    const s = await daVenda(empresa, vendaId);
    await transacao((c) => criarTitulo(c, s, null, 'receber', { venda_id: vendaId }));
  } catch (e: any) {
    console.error(`Venda ${vendaId} faturada, mas o título a receber não saiu: ${e?.message ?? e}`);
  }
}

const semTitulo = (e: unknown) => e instanceof ErroHttp && e.status === 404;

/** Antes de cancelar a nota: parcela já recebida (ou renegociada) impede, com a lista na mensagem */
export async function podeCancelarTitulo(empresa: number, vendaId: number) {
  try {
    await cancelarPorOrigem(await daVenda(empresa, vendaId), null, 'receber', 'venda', vendaId, 'Simulação', true);
  } catch (e) {
    if (!semTitulo(e)) throw e;
  }
}

/** Depois de cancelar a nota: cancela as parcelas. Não falha, porque a nota já está cancelada */
export async function cancelarTitulo(empresa: number, vendaId: number, motivo: string) {
  try {
    await cancelarPorOrigem(await daVenda(empresa, vendaId), null, 'receber', 'venda', vendaId, motivo.slice(0, 255));
  } catch (e: any) {
    if (!semTitulo(e)) console.error(`Venda ${vendaId} cancelada, mas o título não: ${e?.message ?? e}`);
  }
}
