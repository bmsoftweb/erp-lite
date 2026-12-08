/**
 * Parcelas a partir do plano de pagamento (Cadastros › Planos de pagamento, ven_planos_pagamento).
 * Usado na tela (gera as parcelas) e no servidor (confere a soma e fatura). Teste: npx tsx lib/parcelas.test.ts
 * A mesma regra está no src/utils/parcelas.ts do erp-crm: mudar lá também.
 */

/**
 * Forma de pagamento → tPag, a tabela de meios de pagamento do Portal Nacional da NF-e (PAF-NFC-e, Requisito XI, § 1º).
 * O nome é o que fica gravado na parcela (até 30 caracteres); os 7 primeiros são os de antes, para as parcelas antigas.
 * A mesma tabela está no server/menuFiscal.ts do erp-pdv (TPAG_VENDAS, registro A2): mudar lá também.
 */
export const TPAG: Record<string, string> = {
  Boleto: '15', PIX: '17', 'Cartão de crédito': '03', 'Cartão de débito': '04', Transferência: '18', Dinheiro: '01', Cheque: '02',
  'Cartão da loja': '05', 'Vale alimentação': '10', 'Vale refeição': '11', 'Vale presente': '12', 'Vale combustível': '13',
  'Depósito bancário': '16', 'Fidelidade / cashback': '19', 'PIX estático': '20', 'Crédito em loja': '21',
  'Pagamento eletrônico': '22', Outros: '99',
  // Só a NFC-e automática dos 180 dias (vendas.ts); não aparece na escolha da tela
  'Sem pagamento': '90',
};
export const FORMAS_PAGAMENTO = Object.keys(TPAG).filter((f) => f !== 'Sem pagamento');
/** Formas recebidas pela própria loja: a venda já leva o intermediador "próprio estabelecimento" (o de CNPJ da empresa) */
export const FORMAS_PROPRIO = ['Dinheiro', 'Boleto', 'Crédito em loja'];

export interface Parcela {
  numero: number;
  /** "aaaa-mm-dd" */
  vencimento: string;
  forma_pagamento: string;
  valor: number;
}

/** "0/30/60" (ou separado por vírgula, ponto e vírgula ou espaço) → [0, 30, 60]; vazio = à vista */
export function prazosDe(texto: string | null | undefined): number[] {
  const dias = String(texto ?? '')
    .split(/[\/,; ]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map(Number)
    .filter((d) => Number.isInteger(d) && d >= 0);
  return dias.length ? dias : [0];
}

/** Data local + dias, em "aaaa-mm-dd" (sem passar por UTC) */
export function somarDias(iso: string, dias: number): string {
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number);
  const r = new Date(a, m - 1, d + dias);
  return `${r.getFullYear()}-${String(r.getMonth() + 1).padStart(2, '0')}-${String(r.getDate()).padStart(2, '0')}`;
}

/** Data + n meses no dia pedido (o da data, se não vier); dia que não existe no mês vira o último (31 → 28/02) */
export function somarMeses(iso: string, meses: number, dia?: number): string {
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number);
  const alvo = new Date(a, m - 1 + meses, 1);
  const ultimo = new Date(alvo.getFullYear(), alvo.getMonth() + 1, 0).getDate();
  return `${alvo.getFullYear()}-${String(alvo.getMonth() + 1).padStart(2, '0')}-${String(Math.min(dia ?? d, ultimo)).padStart(2, '0')}`;
}

/** Regra de vencimento do plano (colunas de ven_planos_pagamento; aceita 0/1 do banco) */
export interface RegraPlano {
  dia_fixo?: unknown;
  dia_vencimento?: unknown;
  carencia_dias?: unknown;
  mesmo_dia?: unknown;
}

/** Prazos de 30 em 30 dias (0/30/60, 30/60/90...): só neles vale o "mesmo dia do mês" */
export const de30em30 = (dias: number[]) => dias.every((d) => d % 30 === 0);

/**
 * Vencimento de cada prazo:
 * - dia fixo: entrada (prazo 0) na data da venda; a 1ª parcela a prazo no primeiro dia fixo que fique a pelo menos
 *   a carência da venda, e as seguintes no mesmo dia, nos meses que os prazos pedem (30/60/90 = 1 mês entre elas);
 * - mesmo dia (prazos de 30 em 30): o dia da venda, mês a mês (15/01 → 15/02, 15/03; 31/01 → 28/02);
 * - senão: data da venda + dias.
 */
export function vencimentos(dias: number[], baseIso: string, regra: RegraPlano = {}): string[] {
  const dia = Number(regra.dia_vencimento);
  if (Number(regra.dia_fixo) && dia >= 1 && dia <= 31) {
    const minimo = somarDias(baseIso, Number(regra.carencia_dias) || 0);
    const noMes = somarMeses(minimo, 0, dia);
    const primeira = noMes >= minimo ? noMes : somarMeses(minimo, 1, dia);
    const p0 = dias.find((d) => d > 0) ?? 0;
    return dias.map((d) => (d === 0 ? baseIso.slice(0, 10) : somarMeses(primeira, Math.round((d - p0) / 30), dia)));
  }
  if (Number(regra.mesmo_dia) && de30em30(dias)) return dias.map((d) => somarMeses(baseIso, d / 30));
  return dias.map((d) => somarDias(baseIso, d));
}

/** Divide o total em partes iguais (em centavos); a diferença do arredondamento vai na última */
export function dividirValor(total: number, partes: number): number[] {
  const cent = Math.round(total * 100);
  const cada = Math.floor(cent / partes);
  return Array.from({ length: partes }, (_, i) => (i === partes - 1 ? cent - cada * (partes - 1) : cada) / 100);
}

/** Uma parcela por prazo, com a forma padrão do plano; o vencimento segue a regra do plano (vencimentos) */
export function gerarParcelas(prazos: string | null | undefined, total: number, baseIso: string, forma: string, regra?: RegraPlano): Parcela[] {
  const dias = prazosDe(prazos);
  const valores = dividirValor(total, dias.length);
  const venc = vencimentos(dias, baseIso, regra);
  return dias.map((_, i) => ({ numero: i + 1, vencimento: venc[i], forma_pagamento: forma, valor: valores[i] }));
}

/** Soma em centavos (evita 0,1 + 0,2) */
export const somaParcelas = (valores: (number | string)[]) => valores.reduce<number>((s, v) => s + Math.round((Number(v) || 0) * 100), 0) / 100;

/**
 * Recalcular: as parcelas ajustadas à mão ficam como estão; o que falta para o total é dividido entre as outras.
 * Sem parcela livre, ou com as ajustadas já passando do total, devolve a lista sem mudar (a tela mostra a diferença).
 */
export function redistribuir<T extends { valor: number; ajustada: boolean }>(lista: T[], total: number): T[] {
  const livres = lista.filter((p) => !p.ajustada).length;
  const resto = Math.round((total - somaParcelas(lista.filter((p) => p.ajustada).map((p) => p.valor))) * 100) / 100;
  if (!livres || resto <= 0) return lista;
  const valores = dividirValor(resto, livres);
  let k = 0;
  return lista.map((p) => (p.ajustada ? p : { ...p, valor: valores[k++] }));
}
