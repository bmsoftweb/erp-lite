import { Router } from 'express';
import { masterPool as pool } from './db.js';
import { empresaDa } from './empresa.js';
import { falha, rota } from './http.js';
import { de30em30, FORMAS_PAGAMENTO } from '../lib/parcelas.js';
import { contaBoleto } from './financ.js';

/** Corpo da tela → colunas de ven_planos_pagamento, validado */
function lerPlano(b: any) {
  const nome = String(b?.nome ?? '').trim();
  if (!nome) falha('Informe o nome.');
  if (nome.length > 100) falha('Nome com mais de 100 caracteres.');
  const partes = String(b?.prazos ?? '').split(/[\/,; ]+/).map((s) => s.trim()).filter(Boolean);
  const dias = partes.map(Number);
  if (!dias.length) falha('Informe os prazos em dias (ex.: 30/60/90; 0 = entrada, à vista = 0).');
  if (dias.some((d) => !Number.isInteger(d) || d < 0 || d > 3650)) falha('Prazos inválidos: só dias inteiros, separados por barra (ex.: 0/30/60).');
  if (dias.some((d, i) => i && d <= dias[i - 1])) falha('Os prazos precisam ir em ordem crescente (ex.: 30/60/90).');
  const prazos = dias.join('/');
  if (prazos.length > 100) falha('Prazos com mais de 100 caracteres.');
  const forma = String(b?.forma_pagamento ?? '');
  if (!FORMAS_PAGAMENTO.includes(forma)) falha('Forma de pagamento inválida.');
  const sim = (v: unknown) => v === true || Number(v) === 1;
  const diaFixo = sim(b?.dia_fixo);
  const dia = Number(b?.dia_vencimento);
  const carencia = Number(b?.carencia_dias);
  if (diaFixo) {
    if (!Number.isInteger(dia) || dia < 1 || dia > 31) falha('Dia fixo: informe o dia do mês, de 1 a 31.');
    if (b?.carencia_dias === '' || b?.carencia_dias == null || !Number.isInteger(carencia) || carencia < 0 || carencia > 365)
      falha('Dia fixo: informe a carência em dias (0 a 365).');
  }
  const mesmoDia = !diaFixo && sim(b?.mesmo_dia);
  if (mesmoDia && !de30em30(dias)) falha('"Mesmo dia" só vale para prazos de 30 em 30 dias (ex.: 30/60/90).');
  return {
    nome,
    prazos,
    forma_pagamento: forma,
    dia_fixo: diaFixo ? 1 : 0,
    dia_vencimento: diaFixo ? dia : null,
    carencia_dias: diaFixo ? carencia : 0,
    mesmo_dia: mesmoDia ? 1 : 0,
    ativo: b?.ativo === false || b?.ativo === 0 ? 0 : 1,
  };
}

/** Plano validado + banco do boleto (só nos planos em Boleto) */
async function planoDaTela(b: any, empresa: number) {
  const p = lerPlano(b);
  return { ...p, conta_boleto_id: p.forma_pagamento === 'Boleto' ? await contaBoleto(pool, empresa, b?.conta_boleto_id) : null };
}

const nomeRepetido = (e: any) => (e?.code === 'ER_DUP_ENTRY' ? falha('Já existe um plano com esse nome.') : Promise.reject(e));

/** Cadastro dos planos de pagamento (saiu do erp-crm; o CRM e o portal B2B só leem) */
export function createPlanosRouter() {
  const r = Router();

  r.get('/planos', rota(async (_req, _res, s) => {
    const [linhas] = await pool.query('SELECT * FROM ven_planos_pagamento WHERE empresa_id = ? ORDER BY nome', [empresaDa(s)]);
    return linhas;
  }));

  r.post('/planos', rota(async (req, _res, s) => {
    const [res]: any = await pool.query('INSERT INTO ven_planos_pagamento SET ?', [{ ...(await planoDaTela(req.body, empresaDa(s))), empresa_id: empresaDa(s) }]).catch(nomeRepetido);
    return { id: res.insertId };
  }));

  r.patch('/planos/:id', rota(async (req, _res, s) => {
    const [res]: any = await pool.query('UPDATE ven_planos_pagamento SET ? WHERE id = ? AND empresa_id = ?', [await planoDaTela(req.body, empresaDa(s)), req.params.id, empresaDa(s)]).catch(nomeRepetido);
    if (!res.affectedRows) falha('Plano não encontrado.', 404);
  }));

  r.delete('/planos/:id', rota(async (req, _res, s) => {
    // A FK zeraria o plano dos documentos (ON DELETE SET NULL): quem já foi usado só pode ser inativado
    const [[uso]]: any = await pool.query(
      'SELECT EXISTS(SELECT 1 FROM ven_davs WHERE condicao_pagamento_id = ?) OR EXISTS(SELECT 1 FROM ven_vendas WHERE condicao_pagamento_id = ?) AS usado',
      [req.params.id, req.params.id],
    );
    if (Number(uso.usado)) falha('Plano já usado em orçamentos, pedidos ou vendas: inative-o em vez de excluir.');
    const [res]: any = await pool.query('DELETE FROM ven_planos_pagamento WHERE id = ? AND empresa_id = ?', [req.params.id, empresaDa(s)]);
    if (!res.affectedRows) falha('Plano não encontrado.', 404);
  }));

  return r;
}
