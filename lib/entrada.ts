/**
 * Conta da entrada de nota, sem banco: conversão para a unidade de estoque, custo do item e divergências com o
 * pedido. O estoque é sempre na unidade menor do produto. Teste: npx tsx lib/entrada.test.ts
 */

const casas = (v: number, c: number) => Math.round(v * 10 ** c + (v >= 0 ? 1e-9 : -1e-9)) / 10 ** c;
const centavos = (v: unknown) => Math.round(Number(v || 0) * 100);

/** qCom × fator (unidades de estoque em 1 unidade do XML) */
export const quantidadeEstoque = (quantidadeXml: number | string, fator: number | string) => casas(Number(quantidadeXml) * Number(fator), 4);

export interface ValoresItem {
  valor_produto: number | string;
  valor_desconto?: number | string;
  valor_frete?: number | string;
  valor_seguro?: number | string;
  valor_outras?: number | string;
  valor_ipi?: number | string;
  valor_icms_st?: number | string;
}

/** Valor do item que vai para o estoque: produto − desconto + frete + seguro + outras + IPI + ST (ICMS-ST + FCP-ST, em reais) */
export function valorEstoque(v: ValoresItem) {
  // ponytail: custo cheio, sem tirar os créditos recuperáveis (ICMS, PIS/COFINS, IPI de quem é contribuinte); quando o
  // fiscal definir o regime da filial, os créditos saem daqui
  return (centavos(v.valor_produto) - centavos(v.valor_desconto) + centavos(v.valor_frete) + centavos(v.valor_seguro)
    + centavos(v.valor_outras) + centavos(v.valor_ipi) + centavos(v.valor_icms_st)) / 100;
}

/** Custo por unidade de estoque, com 6 casas (coluna custo_unitario) */
export const custoUnitario = (v: ValoresItem, qtdEstoque: number) => (qtdEstoque > 0 ? casas(valorEstoque(v) / qtdEstoque, 6) : 0);

/** Retenções da NFS-e (colunas de com_entradas), com o rótulo da tela */
export const RETENCOES = [
  ['valor_iss_retido', 'ISS'], ['valor_inss_retido', 'INSS'], ['valor_ir_retido', 'IR'],
  ['valor_pis_retido', 'PIS'], ['valor_cofins_retido', 'COFINS'], ['valor_csll_retido', 'CSLL'],
] as const;
export type CampoRetencao = (typeof RETENCOES)[number][0];

/** Soma das retenções, em reais */
export const totalRetido = (v: Partial<Record<CampoRetencao, number | string>>) => RETENCOES.reduce((s, [c]) => s + centavos(v[c]), 0) / 100;

/** Valor a pagar ao fornecedor: total da nota − retenções (sem retenção, o próprio total) */
export const aPagarDe = (v: { valor_total: number | string } & Partial<Record<CampoRetencao, number | string>>) => (centavos(v.valor_total) - Math.round(totalRetido(v) * 100)) / 100;

/** |real − previsto| cabe em pct% do previsto? */
export const dentroTolerancia = (previsto: number, real: number, pct: number) => Math.abs(real - previsto) <= Math.abs(previsto) * (Number(pct) || 0) / 100 + 1e-9;

export type Divergencia = 'quantidade' | 'preco' | 'sem_pedido' | 'produto';

export interface PedidoDoItem {
  /** Saldo do item do pedido, na unidade do pedido */
  saldo: number;
  /** Unidades de estoque em 1 unidade do pedido */
  fator: number;
  /** Preço líquido do pedido por unidade do pedido (valor_total ÷ quantidade) */
  preco: number;
}

export interface Regras {
  tolerancia_preco_pct: number | string;
  tolerancia_quantidade_pct: number | string;
  permite_entrada_sem_pedido: number | boolean;
}

const br = (v: number, c = 2) => v.toLocaleString('pt-BR', { minimumFractionDigits: c, maximumFractionDigits: c });

/**
 * Divergências do item (bloqueiam o lançamento sem liberação) e avisos (dentro da tolerância, só informam).
 * Quantidade e preço são comparados na unidade do pedido; o preço da nota é o líquido de desconto.
 */
export function avaliarItem(p: { produto: boolean; qtdEstoque: number; valorLiquido: number; pedido: PedidoDoItem | null; regras: Regras }) {
  const divergencia: Divergencia[] = [];
  const avisos: string[] = [];
  if (!p.produto) {
    divergencia.push('produto');
    avisos.push('Produto não associado.');
  }
  if (!p.pedido) {
    if (!Number(p.regras.permite_entrada_sem_pedido)) {
      divergencia.push('sem_pedido');
      avisos.push('Sem pedido: a filial não permite entrada sem pedido.');
    }
    return { divergencia, avisos, quantidadePedido: null as number | null };
  }
  const quantidadePedido = p.pedido.fator > 0 ? casas(p.qtdEstoque / p.pedido.fator, 4) : 0;
  if (quantidadePedido > p.pedido.saldo + 1e-9) {
    const fora = !dentroTolerancia(p.pedido.saldo, quantidadePedido, Number(p.regras.tolerancia_quantidade_pct));
    if (fora) divergencia.push('quantidade');
    avisos.push(`Quantidade ${br(quantidadePedido, 4)} passa o saldo do pedido (${br(p.pedido.saldo, 4)})${fora ? ' além da tolerância' : ', dentro da tolerância'}.`);
  }
  const precoNota = quantidadePedido > 0 ? p.valorLiquido / quantidadePedido : 0;
  if (Math.abs(precoNota - p.pedido.preco) >= 0.005) {
    const fora = !dentroTolerancia(p.pedido.preco, precoNota, Number(p.regras.tolerancia_preco_pct));
    if (fora) divergencia.push('preco');
    avisos.push(`Preço ${br(precoNota, 4)} diferente do pedido (${br(p.pedido.preco, 4)})${fora ? ' além da tolerância' : ', dentro da tolerância'}.`);
  }
  return { divergencia, avisos, quantidadePedido };
}

/**
 * Custo médio da filial depois de entrar q unidades a custo (por produto + variante). O valor anterior é sempre
 * qtdAntes × medioAntes: vendas e PDV gravam saídas sem estoque_valor. Saldo zerado ou negativo recomeça do custo da nota.
 */
export function medioEntrada(qtdAntes: number, medioAntes: number, q: number, custo: number) {
  const qtd = casas(qtdAntes + q, 4);
  const medio = qtdAntes <= 0 ? casas(custo, 6) : casas((qtdAntes * medioAntes + q * custo) / qtd, 6);
  return { custo_medio: medio, estoque_valor: casas(qtd * medio, 2) };
}

/**
 * Estorno: tira q unidades a custo do valor. Saldo que fica zerado ou negativo (o estoque já saiu), ou valor que não
 * fecha (vendido abaixo do médio), mantém o médio de agora.
 */
export function medioEstorno(qtdAntes: number, medioAntes: number, q: number, custo: number) {
  const qtd = casas(qtdAntes - q, 4);
  const valor = qtdAntes * medioAntes - q * custo;
  const medio = qtd > 0 && valor > 0 ? casas(valor / qtd, 6) : medioAntes;
  return { custo_medio: medio, estoque_valor: casas(qtd * medio, 2) };
}

/** Nota digitada: valor do produto = quantidade × preço unitário, em centavos */
export const valorProduto = (quantidade: number | string, preco: number | string) => casas(Number(quantidade) * Number(preco), 2);

/** Chave de acesso da NF-e: 44 dígitos, modelo 55 nas posições 21-22 e o dígito verificador (módulo 11, pesos 2 a 9) */
export function chaveNfeValida(chave: string) {
  if (!/^\d{44}$/.test(chave) || chave.slice(20, 22) !== '55') return false;
  let soma = 0;
  for (let i = 42, peso = 2; i >= 0; i--, peso = peso === 9 ? 2 : peso + 1) soma += Number(chave[i]) * peso;
  const dv = 11 - (soma % 11);
  return (dv >= 10 ? 0 : dv) === Number(chave[43]);
}
