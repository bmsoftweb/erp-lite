import type { PoolConnection } from 'mysql2/promise';
import { contaParam, parametros } from './comum.js';
import { falha } from './http.js';
import type { SessionData } from './session.js';
import { cancelarTitulo, criarTitulo } from './titulos.js';

/**
 * Contas a pagar da nota de entrada. No Pro é chamada HTTP ao erp-financ, depois de gravar; no Lite corre na mesma
 * transação do estoque: ou a nota entra com o título, ou não entra.
 */

/** Nota lançada: título a pagar com as parcelas dela (sem parcelas, não há o que pagar). Repetir não duplica */
export async function tituloDaEntrada(c: PoolConnection, s: SessionData, entradaId: number) {
  const [[p]]: any = await c.query('SELECT 1 FROM com_entrada_parcelas WHERE entrada_id = ? LIMIT 1', [entradaId]);
  if (!p) return;
  const par = await parametros(c, s.empresaId!);
  try {
    contaParam(par, 'conta_compra_id', 'Compras');
    contaParam(par, 'centro_custo_padrao_id', 'Centro de custo padrão');
  } catch {
    falha('Falta criar os cadastros padrão do financeiro antes de lançar: Cadastros › Contas e formas › Parâmetros.');
  }
  await criarTitulo(c, s, null, 'pagar', { entrada_id: entradaId });
}

/** Nota estornada: cancela o título. Parcela já paga impede o estorno inteiro, com a lista na mensagem */
export async function cancelarTituloDaEntrada(c: PoolConnection, s: SessionData, entradaId: number, motivo: string) {
  const [[t]]: any = await c.query("SELECT id FROM fin_pagar_titulos WHERE empresa_id = ? AND origem = 'compra' AND origem_id = ?", [s.empresaId, entradaId]);
  if (t) await cancelarTitulo(c, s, null, 'pagar', t.id, motivo.slice(0, 255));
}
