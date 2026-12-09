import express from 'express';
import { conferirUsuario, createAuthRouter, createContaRouter } from './auth.js';
import { createApoioRouter } from './apoio.js';
import { createDav180Router } from './dav180.js';
import { createDavsRouter } from './davs.js';
import { createEmpresaRouter } from './empresaLite.js';
import { createEntradasRouter } from './entradas.js';
import { createEstoqueRouter as createEstoqueEntradaRouter } from './estoqueEntrada.js';
import { createFinanceiroRouter } from './financeiro.js';
import { createFiscalRouter } from './fiscal.js';
import { createImagensWebRouter } from './imagens-web.js';
import { createMenuFiscalRouter } from './menuFiscal.js';
import { createMovimentosRouter } from './movimentos.js';
import { createIntermediadoresRouter } from './intermediadores.js';
import { createNaturezasRouter } from './naturezas.js';
import { createNotasRouter } from './notas.js';
import { createPainelLiteRouter } from './painelLite.js';
import { createPesquisasRouter } from './pesquisas.js';
import { createPessoasRouter } from './pessoas.js';
import { createPlanosRouter } from './planos.js';
import { createProdutosRouter } from './produtos.js';
import { createProdutosFornecedoresRouter } from './produtosFornecedores.js';
import { bancoDaSessao } from './session.js';
import { createTabelasFiscaisRouter } from './tabelasFiscais.js';
import { createTabelasRouter } from './tabelas.js';
import { createUsuariosRouter } from './usuarios.js';
import { pesquisarPorVariacao } from './variacaoVenda.js';
import { createVariacoesRouter } from './variacoes.js';
import { createVendaLiteRouter } from './vendaLite.js';
import { createVendasRouter } from './vendas.js';
import { createVendedoresRouter } from './vendedores.js';
import { createXmlsRouter } from './xmls.js';

/**
 * Rotas dos arquivos sincronizados que ficam fora do Lite: as funções do Pro e as que aqui têm rota própria (variantes).
 * A carga das tabelas fiscais (NCM, CEST…) vale para todos os clientes: só a BMsoft faz, pelo erp-estoque.
 */
const SO_NO_PRO = [/^\/(produtos|movimento)\/[^/]+\/(b2b|composicao|embalagens|similares|sugestoes)(\/|$)/i, /^\/movimento(\/|$)/i, /^\/tabelas-fiscais(\/|$)/i,
  // Faturar parte, juntar pedidos e pré-venda
  /^\/vendas\/(faturar|prevenda|pendentes)(\/|$)/i, /^\/estoque-link(\/|$)/i,
  // Tela de produtos × fornecedores; da busca na SEFAZ só a de NF-e (a lista é a /entradas/distribuicao)
  /^\/produtos-fornecedores(\/|$)/i, /^\/xmls\/(?!nfe\/buscar\/?$)/i,
  // Requisição Externa é pedido do CRM e do B2B
  /^\/menu-fiscal\/requisicoes-externas(\/|$)/i];
const varianteDoPro = (metodo: string, caminho: string) => metodo !== 'GET' && /^\/produtos\/([^/]+\/variantes|variantes\/[^/]+)\/?$/i.test(caminho);

/** App Express só com a API. Usado pelo servidor local (server.ts) e pela função da Vercel (api/index.ts) */
export function createApp() {
  pesquisarPorVariacao();
  const app = express();
  app.use(express.json({ limit: '5mb' }));

  app.use('/api', bancoDaSessao);
  app.use('/api', createAuthRouter());
  app.use('/api', createDav180Router()); // cron: entra com o CRON_SECRET, sem usuário
  // Daqui para baixo, toda rota exige usuário logado e ativo
  app.use('/api', conferirUsuario);
  app.use('/api', createContaRouter());
  app.use('/api', createEmpresaRouter());
  app.use('/api', createUsuariosRouter());
  app.use('/api', (req, res, next) => (SO_NO_PRO.some((x) => x.test(req.path)) || varianteDoPro(req.method, req.path) ? void res.status(404).json({ error: 'Rota não encontrada' }) : next()));
  app.use('/api', createTabelasRouter());
  app.use('/api', createPessoasRouter());
  app.use('/api', createVendedoresRouter());
  app.use('/api', createPlanosRouter());
  app.use('/api', createFiscalRouter());
  app.use('/api', createTabelasFiscaisRouter());
  app.use('/api', createVariacoesRouter()); // antes do produtos: confere a troca de tipo
  app.use('/api', createProdutosFornecedoresRouter());
  app.use('/api', createProdutosRouter());
  app.use('/api', createImagensWebRouter());
  app.use('/api', createMovimentosRouter());
  app.use('/api', createPesquisasRouter());
  app.use('/api', createApoioRouter());
  app.use('/api', createNaturezasRouter());
  app.use('/api', createIntermediadoresRouter());
  app.use('/api', createDavsRouter());
  app.use('/api', createVendaLiteRouter());
  app.use('/api', createVendasRouter());
  app.use('/api', createNotasRouter());
  app.use('/api', createMenuFiscalRouter()); // sem nível de acesso: todo usuário abre (PAF-NFC-e, Requisito VI)
  app.use('/api', createEntradasRouter());
  app.use('/api', createEstoqueEntradaRouter());
  app.use('/api', createXmlsRouter());
  app.use('/api', createPainelLiteRouter());
  app.use('/api/financ', createFinanceiroRouter());

  // API desconhecida: 404 em JSON em vez de cair no index.html
  app.use('/api', (_req, res) => void res.status(404).json({ error: 'Rota não encontrada' }));
  return app;
}
