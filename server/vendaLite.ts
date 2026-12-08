import { Router } from 'express';
import { getIronSession } from 'iron-session';
import { transacao } from './davs.js';
import { empresaDa } from './empresa.js';
import { conferirFinanceiro } from './financ.js';
import { ErroHttp, falha, rota } from './http.js';
import { localFisico } from './movimentos.js';
import { emitenteDe, tokenPara } from './notas.js';
import { sessionOptions, type SessionData } from './session.js';
import { FATURADO, faturarItens } from './vendas.js';

/** O que a venda do Lite tem de próprio, em volta dos arquivos do erp-vendas */

/** Chamado pelo emitirVenda (ajustes.mjs) antes de mandar a nota: o que faria o título ou a baixa do estoque falhar depois dela */
export async function antesDeEmitir({ v, parcelas }: { v: any; parcelas: any[] }) {
  enderecoDo(v.documento === 'nfse' ? 'nfs' : 'nfe'); // sem ele a venda ficaria presa em "faturando"
  if (v.documento === 'nfse' && !parcelas.length) falha('Informe o pagamento da venda.');
  if (parcelas.some((p) => p.forma_pagamento !== 'Sem pagamento')) await conferirFinanceiro(v.empresa_id);
  // Empresa sem nenhum local físico: a baixa do Pro não movimentaria
  if (v.documento !== 'nfse' && Number(v.movimenta_estoque)) await transacao((c) => localFisico(c, v.empresa_id));
}

const EMISSOR = {
  nfe: { nome: 'emissor de NF-e', url: 'NFE_URL', segredo: 'NFE_SECRET' },
  nfs: { nome: 'emissor de NFS-e', url: 'NFS_URL', segredo: 'NFS_SECRET' },
} as const;

/** Endereço e segredo do emissor no .env, ou a falha que diz o que falta */
function enderecoDo(app: keyof typeof EMISSOR) {
  const { nome, url, segredo } = EMISSOR[app];
  const base = process.env[url];
  const chave = process.env[segredo] ?? '';
  return base && chave.length >= 32 ? { base: base.replace(/\/$/, ''), chave } : falha(`Integração com o ${nome} não configurada (${url} e ${segredo} no .env).`, 503);
}

export function createVendaLiteRouter() {
  const r = Router();

  /** Pedido → venda com todo o saldo. Faturar parte ou juntar pedidos é do Pro */
  r.post('/pedidos/:id/faturar', rota(async (req, _res, s) => {
    const empresa = empresaDa(s);
    return transacao(async (c) => {
      const [[d]]: any = await c.query("SELECT id, status FROM ven_davs WHERE id = ? AND empresa_id = ? AND tipo = 'pedido' FOR UPDATE", [req.params.id, empresa]);
      if (!d) falha('Pedido não encontrado.', 404);
      if (!['aberto', 'parcial'].includes(d.status)) falha(`O pedido está ${d.status}: não pode ser faturado.`, 409);
      const [saldos]: any = await c.query(
        `SELECT i.id, i.quantidade - COALESCE(f.q, 0) AS saldo FROM ven_dav_itens i LEFT JOIN (${FATURADO}) f ON f.dav_item_id = i.id
          WHERE i.dav_id = ? AND i.cancelado = 0 HAVING saldo > 0`,
        [d.id],
      );
      if (!saldos.length) falha('O pedido não tem saldo a faturar.', 409);
      return faturarItens(c, empresa, s.userId ?? null, new Map<number, number>(saldos.map((x: any) => [x.id, Number(x.saldo)])));
    });
  }));

  /** Menu Fiscal › NF-e e NFS-e: aba nova que cai no emissor já logado (token de 5 min no hash). O erro sai como texto, na própria aba */
  r.get('/abrir/:app(nfe|nfs)', async (req, res) => {
    const app = req.params.app as keyof typeof EMISSOR;
    const { nome } = EMISSOR[app];
    try {
      const s = await getIronSession<SessionData>(req, res, sessionOptions);
      const { base, chave } = enderecoDo(app);
      const emit = await emitenteDe(app, Number(s.userId), empresaDa(s));
      res.setHeader('Cache-Control', 'no-store');
      res.redirect(`${base}/#${new URLSearchParams({ sso: tokenPara(chave, Number(s.userId), emit.id) })}`);
    } catch (e) {
      if (!(e instanceof ErroHttp)) console.error(`Abrir o ${nome}:`, e);
      res.status(e instanceof ErroHttp ? e.status : 500).type('text/plain; charset=utf-8').send(e instanceof ErroHttp ? e.message : `Não foi possível abrir o ${nome} agora.`);
    }
  });

  return r;
}
