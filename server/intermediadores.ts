import { Router } from 'express';
import { masterPool as pool } from './db.js';
import { empresaDa } from './empresa.js';
import { falha, rota } from './http.js';
import { documentoValido } from '../lib/documento.js';

/**
 * Tabela de intermediadores de pagamento e de transação (PAF-NFC-e, Requisito XI, § 2º), a mesma cad_intermediadores
 * do erp-pdv (Mais › Intermediadores): as regras são as do server/notas.ts de lá, mudar nos dois.
 * Sem exclusão: a venda e o Registros do PAF (A2) apontam para o intermediador; quem não vale mais é inativado.
 */
function lerIntermediador(b: any) {
  const nome_fantasia = String(b?.nome_fantasia ?? '').trim().slice(0, 60);
  const cnpj = String(b?.cnpj ?? '').replace(/\D/g, '');
  const identificacao = String(b?.identificacao ?? '').trim().slice(0, 60);
  if (!nome_fantasia) falha('Informe o nome fantasia.');
  if (cnpj.length !== 14 || !documentoValido(cnpj)) falha('CNPJ inválido.');
  if (!identificacao) falha('Informe a identificação do estabelecimento no intermediador.');
  return { tipo: b?.tipo === 'T' ? 'T' : 'P', nome_fantasia, cnpj, identificacao, ativo: b?.ativo === false || b?.ativo === 0 ? 0 : 1 };
}

export function createIntermediadoresRouter() {
  const r = Router();

  r.get('/intermediadores', rota(async (_req, _res, s) => {
    const [linhas] = await pool.query(
      'SELECT id, codigo, tipo, nome_fantasia, cnpj, identificacao, ativo FROM cad_intermediadores WHERE empresa_id = ? ORDER BY codigo',
      [empresaDa(s)],
    );
    return linhas;
  }));

  /** CNPJ da empresa: o intermediador de pagamento com ele é o "próprio estabelecimento" (botão da tela) */
  r.get('/intermediadores/empresa', rota(async (_req, _res, s) => {
    const [[e]]: any = await pool.query('SELECT cnpj FROM sys_empresas WHERE id = ?', [empresaDa(s)]);
    return { cnpj: String(e?.cnpj ?? '').replace(/\D/g, '') };
  }));

  r.post('/intermediadores', rota(async (req, _res, s) => {
    // Código de 3 dígitos de livre escolha da loja (Requisito X, § 3º); o índice único recusa o repetido
    const codigo = String(req.body?.codigo ?? '').replace(/\D/g, '');
    if (!/^\d{3}$/.test(codigo)) falha('Informe o código do intermediador com 3 dígitos.');
    const [res]: any = await pool
      .query('INSERT INTO cad_intermediadores SET ?, criado_em = NOW()', [{ ...lerIntermediador(req.body), codigo, empresa_id: empresaDa(s) }])
      .catch((e: any) => (e?.code === 'ER_DUP_ENTRY' ? falha(`O código ${codigo} já é de outro intermediador.`, 409) : Promise.reject(e)));
    return { id: res.insertId };
  }));

  // O código não muda depois de incluído: o Registros do PAF (A2 do Arquivo I) usa ele
  r.patch('/intermediadores/:id', rota(async (req, _res, s) => {
    const [res]: any = await pool.query('UPDATE cad_intermediadores SET ?, atualizado_em = NOW() WHERE id = ? AND empresa_id = ?', [
      lerIntermediador(req.body),
      req.params.id,
      empresaDa(s),
    ]);
    if (!res.affectedRows) falha('Intermediador não encontrado.', 404);
  }));

  return r;
}
