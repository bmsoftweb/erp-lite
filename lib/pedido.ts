/**
 * Saldo e situação do pedido de compra. Quantidades na unidade de compra do item (até 4 casas).
 * recebido = soma de com_entrada_itens.quantidade_pedido das entradas lançadas (calculado, nunca gravado).
 * Teste: npx tsx lib/pedido.test.ts
 */
export type StatusPedido = 'rascunho' | 'aguardando_aprovacao' | 'aprovado' | 'enviado' | 'parcial' | 'recebido' | 'encerrado' | 'cancelado';

export interface ItemSaldo {
  quantidade: number | string;
  recebido: number | string | null;
}

/** O que falta receber; o que veio a mais (dentro da tolerância) não deixa saldo negativo */
export const saldoItem = (i: ItemSaldo) => Math.max(0, Math.round((Number(i.quantidade || 0) - Number(i.recebido || 0)) * 10000) / 10000);

/**
 * Situação depois de lançar ou estornar uma entrada: nada recebido volta a aprovado/enviado, tudo recebido é
 * "recebido", o resto é "parcial". Rascunho, encerrado e cancelado não mudam por entrada.
 */
export function situacaoPedido(status: StatusPedido, enviado: boolean, itens: ItemSaldo[]): StatusPedido {
  if (!['aprovado', 'enviado', 'parcial', 'recebido'].includes(status)) return status;
  if (itens.every((i) => !(Number(i.recebido) > 0))) return enviado ? 'enviado' : 'aprovado';
  return itens.every((i) => saldoItem(i) === 0) ? 'recebido' : 'parcial';
}
