import { Router } from 'express';
import { createBaixasRouter } from './baixas.js';
import { createCadastrosRouter } from './cadastros.js';
import { createCaixaRouter } from './caixa.js';
import { empresaDe, parametros } from './comum.js';
import { masterPool as pool } from './db.js';
import { falha, responderErro } from './http.js';
import { createPainelRouter } from './painel.js';
import { createRecebimentoRouter } from './recebimento.js';
import { createRelatoriosRouter } from './relatorios.js';
import { createTitulosRouter } from './titulos.js';
import { getIronSession } from 'iron-session';
import { sessionOptions, type SessionData } from './session.js';

/**
 * Financeiro do Lite: os routers do erp-financ, só com as rotas abaixo. O que não está na lista (compensação,
 * renegociação, aprovação, permissões por perfil, caixa por computador…) é do Pro e responde 404.
 */
const ROTAS: [metodos: string, caminho: RegExp][] = [
  ['GET', /^\/(receber|pagar)\/(parcelas|titulos\/\d+)$/],
  ['POST', /^\/(receber|pagar)\/titulos(\/\d+\/cancelar)?$/],
  ['POST', /^\/(receber|pagar)\/parcelas\/\d+\/(simular-baixa|baixas|prorrogar)$/],
  ['POST', /^\/(receber|pagar)\/baixas\/(lote|\d+\/estornar)$/],
  ['GET POST', /^\/(plano-contas|contas-financeiras|formas-pagamento)$/],
  ['PATCH DELETE', /^\/(plano-contas|contas-financeiras|formas-pagamento)\/\d+$/],
  ['GET', /^\/(centros-custo|ban-contas|usuarios)$/],
  ['GET PUT', /^\/parametros$/],
  ['POST', /^\/parametros\/semear$/],
  ['GET POST', /^\/movimentos$/],
  ['POST', /^\/(movimentos\/\d+\/estornar|transferencias)$/],
  ['GET POST', /^\/caixa\/sessoes$/],
  ['GET', /^\/caixa\/sessoes\/\d+$/],
  ['POST', /^\/caixa\/sessoes\/\d+\/(suprimento|sangria|fechar)$/],
  ['GET', /^\/(painel|receber\/parcelas\/\d+\/cobrancas|boletos\/\d+\/pdf)$/],
  ['POST', /^\/(receber\/parcelas\/\d+\/(boleto|pix)|pix\/\d+\/consultar|bancos\/sincronizar)$/],
  ['GET', /^\/(fluxo-caixa|relatorios\/(dre|aging|extrato-pessoa|baixas))$/],
];

export function createFinanceiroRouter() {
  const r = Router();
  r.use((req, res, next) => (ROTAS.some(([m, c]) => m.split(' ').includes(req.method) && c.test(req.path)) ? next() : void res.status(404).json({ error: 'Rota não encontrada' })));

  /** O Lite não mostra centro de custo nem rateio: grava o centro padrão da empresa e uma conta do plano só */
  r.use(async (req, res, next) => {
    try {
      const titulo = req.method === 'POST' && /^\/(receber|pagar)\/titulos$/.test(req.path);
      const direto = req.method === 'POST' && req.path === '/movimentos';
      if (!titulo && !direto) return next();
      const s = await getIronSession<SessionData>(req, res, sessionOptions);
      const centro = (await parametros(pool, empresaDe(s))).centro_custo_padrao_id ?? falha('Falta criar os cadastros padrão do financeiro: Cadastros > Contas e formas > Parâmetros.');
      const b = req.body ?? {};
      if (direto) req.body = { ...b, centro_custo_id: centro };
      else {
        // Título de venda e de compra nasce da própria venda ou compra, nunca por aqui
        const { plano_conta_id, venda_id: _v, entrada_id: _e, origem_id: _o, ...resto } = b;
        if (!plano_conta_id) falha('Escolha a conta do plano.');
        req.body = { ...resto, origem: 'avulsa', rateios: [{ plano_conta_id, centro_custo_id: centro, percentual: '100' }] };
      }
      next();
    } catch (e) {
      responderErro(res, e);
    }
  });

  r.use(createCadastrosRouter());
  r.use(createTitulosRouter());
  r.use(createBaixasRouter());
  r.use(createCaixaRouter());
  r.use(createRelatoriosRouter());
  r.use(createPainelRouter());
  r.use(createRecebimentoRouter());
  return r;
}
