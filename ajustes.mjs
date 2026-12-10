/**
 * O que o Lite muda nos arquivos que vêm do Pro (sincronizar.mjs): caminho aqui → [trecho do Pro, trecho do Lite].
 * O trecho (texto, ou regex para tirar um bloco) tem de aparecer uma vez só no original; com 'todas' no fim, uma ou mais. Se o Pro mudar o trecho, a
 * sincronização para e diz qual ajuste rever. Só entra aqui o que não dá para fazer por fora do arquivo.
 */
export const AJUSTES = {
  // Chamados direto pelo server/financ.ts (no Pro, o erp-vendas chama por HTTP)
  'server/titulos.ts': [
    ['async function situacaoPessoa(', 'export async function situacaoPessoa('],
    ['async function cancelarPorOrigem(', 'export async function cancelarPorOrigem('],
    // Venda sem cliente também gera título
    ["import { instruirBoletos, processarAgora } from './eventos.js';", "import { instruirBoletos, processarAgora } from './eventos.js';\nimport { consumidorFinal } from './financ.js';"],
    ['if (!v.pessoa_id) falha(`Venda ${v.numero} sem cliente.`);', 'v.pessoa_id ??= await consumidorFinal(db, empresa);'],
  ],

  // ------------------------------------------------------------------ Boleto e Pix
  'server/bancos.ts': [
    ['Integração com o BM-Bancos não configurada (BANCOS_URL e BANCOS_SECRET no .env).', 'Boleto e Pix ainda não estão configurados neste sistema: fale com o suporte.'],
    ['O BM-Bancos recusou o acesso: o usuário precisa ser da empresa da sessão, e o BANCOS_SECRET igual ao SESSION_SECRET do BM-Bancos.', 'O emissor de boletos recusou o acesso: fale com o suporte.'],
    ['Sem resposta do BM-Bancos (', 'Sem resposta do emissor de boletos ('],
    ['`BM-Bancos: ', '`Emissor de boletos: ', 'todas'],
  ],
  'server/recebimento.ts': [
    ['não está ligada a uma conta do BM-Bancos (Cadastros › Contas financeiras).', 'não está ligada a uma conta do emissor de boletos (Cadastros › Contas e formas).'],
  ],
  'app/parcelas/Cobranca.tsx': [
    ["import { Copy, CreditCard, FileDown, MessageSquare, QrCode,", 'import { Copy, FileDown, QrCode,'],
    ["import { DateField } from '@/components/DateField';\nimport { CampoPesquisa } from '@/components/CampoPesquisa';\nimport { PesquisaCatalogo } from '@/components/PesquisaCatalogo';\n", ''],
    ['import { api, dataBr, hojeIso, moeda }', 'import { api, dataBr, moeda }'],
    ["import { MensagensParcela } from './Mensagens';\n", ''],
    // Cartão (recebível do adquirente) e mensagens (régua) são do Pro
    ["type Aba = 'boleto' | 'pix' | 'cartao' | 'mensagens';", "type Aba = 'boleto' | 'pix';"],
    ["['pix', 'Pix', QrCode], ['cartao', 'Cartão', CreditCard], ['mensagens', 'Mensagens', MessageSquare]]", "['pix', 'Pix', QrCode]]"],
    ["  const adquirentes = apoio.contas.filter((c) => c.tipo === 'adquirente');\n", ''],
    [/  const \[cartao, setCartao\] = [^\n]+\n  const \[pesquisa, setPesquisa\] = [^\n]+\n/, ''],
    [/  const mudaCartao = [^\n]+\n  const sel = [^\n]+\n/, ''],
    [/      \{aba === 'cartao' && \([\s\S]+?      \{aba === 'mensagens' [^\n]+\n/, ''],
    [' e venda no\n * cartão (parcela quitada, recebível contra o adquirente); Mensagens: envio avulso e histórico da régua.', '.'],
    ['Nenhuma conta ligada ao BM-Bancos', 'Nenhuma conta ligada (Cadastros › Contas e formas)'],
    ['rotulo="Conta (BM-Bancos)"', 'rotulo="Conta que recebe"'],
  ],

  'app/cadastros/Contas.tsx': [
    ['rotulo="Conta no erp-bancos" dica="Liga a conta à conciliação e aos boletos do erp-bancos"', 'rotulo="Conta do emissor de boletos" dica="Para cobrar por boleto e Pix nesta conta; quem libera é o suporte"'],
  ],

  // Login: no Pro, empresa do Lite não entra; aqui entra
  'server/acessoLogin.ts': [["todas.filter((f) => f.edicao !== 'lite')", 'todas']],

  // Venda com variação: obrigatória no produto que tem, conferida no servidor e com o nome dela na descrição
  'server/davs.ts': [
    ["import { ehVenda } from '../lib/modelo.js';", "import { ehVenda } from '../lib/modelo.js';\nimport { conferirVariacoes, nomeComVariacao, CODIGO_ITEM } from './variacaoVenda.js';"],
    ["  const servico = nat.documento === 'nfse';", "  const variacoes = await conferirVariacoes(c, itens, checarAtivo);\n  const servico = nat.documento === 'nfse';"],
    ["|| String(prod?.nome ?? '').trim();", "|| nomeComVariacao(prod?.nome, variacoes.get(Number(i.variante_id)));"],
    ["COALESCE(NULLIF(REGEXP_REPLACE(COALESCE(p.codigo_barras, ''), '[^0-9]', ''), ''), p.id) AS codigo", '${CODIGO_ITEM} AS codigo'],
    // Trocar a variação é trocar a mercadoria: sai um item e entra outro no log do PAF (D6). O log não tem a variação: ela vem do item de mesmo número
    ['`SELECT id, item, produto_id, descricao, unidade, quantidade, preco_unitario, valor_desconto,\n            DATE_FORMAT(incluido_em', '`SELECT id, item, produto_id, variante_id, descricao, unidade, quantidade, preco_unitario, valor_desconto,\n            DATE_FORMAT(incluido_em'],
    ['if (a.produto_id !== l.produto_id) return', 'if (a.produto_id !== l.produto_id || (a.variante_id ?? null) !== l.variante_id) return'],
  ],
  'server/naturezas.ts': [
    [' (atualize em Tabelas Fiscais no erp-nfe)', ': fale com o suporte'],
  ],

  // Código de barras: acha por parte dele, a partir de 4 caracteres (com menos, o código curto do produto traria muitos outros)
  'server/pesquisaCatalogo.ts': [
    ['const c = cat.campos[k];', "const c = k === 'codigo_barras' ? { ...cat.campos[k], busca: p.length < 4 ? 'igual' : 'contem' } : cat.campos[k];"],
  ],

  // O SQL próprio do grupo não conhece as variações
  'server/pesquisas.ts': [['const proprio = await sqlProprio(', "const proprio = req.params.tipo === 'produtos' ? null : await sqlProprio("]],

  'server/vendas.ts': [["from './estoque.js'", "from './estoqueVenda.js'"]],

  'server/notas.ts': [
    ["from './estoque.js'", "from './estoqueVenda.js'"],
    ["import { gerarTitulo, podeCancelarTitulo } from './financ.js';", "import { gerarTitulo, podeCancelarTitulo } from './financ.js';\nimport { codigoItem, GTIN_ITEM } from './variacaoVenda.js';"],
    ['SELECT vi.*, p.iat, p.codigo_barras,', 'SELECT vi.*, p.iat, ${GTIN_ITEM} AS codigo_barras,'],
    ['codigo: gtin || String(i.produto_id),', 'codigo: gtin || codigoItem(i.produto_id, i.variante_id),'],
    ["  const referencia = `VENDA-${d.v.id}`;\n\n", "  const referencia = `VENDA-${d.v.id}`;\n  await antesDeEmitir(d);\n\n"],
    ["import { baixarEstoque }", "import { antesDeEmitir } from './vendaLite.js';\nimport { baixarEstoque }"],
    [' (erp-estoque)', '', 'todas'],
    ['(erp-estoque › Dados Fiscais)', '(Fiscal › Grupos tributários)'],
    ['pelo erp-nfs (menu Fiscal › NFS-e)', 'em Fiscal › NFS-e'],
    ['do erp-vendas', 'do BM-ERP Lite', 'todas'],
    ['erp-nfe', 'emissor de NF-e', 'todas'],
    ['erp-nfs', 'emissor de NFS-e', 'todas'],
  ],

  // ------------------------------------------------------------------ PAF-NFC-e de SC
  // NFC-e dos DAV com mais de 180 dias: aqui só os grupos do Lite (a do erp-vendas deixa esses de fora)
  'server/dav180.ts': [
    ["'$.edicao')), '') <> 'lite'`", "'$.edicao')), '') = 'lite'`"],
    ["    if (e?.code === 'ER_BAD_FIELD_ERROR') return null;\n", ''],
    [' * null = todas (antes do script extras/2026-11-29_sys_empresas_paf_uf.sql do erp-pdv, como era).\n * Grupo do BM-ERP Lite fica de fora: a rotina dele é a do erp-lite, que conhece as variações (código e GTIN da nota).\n', ' * Só as dos grupos do Lite: as outras são da rotina do erp-vendas.\n'],
  ],
  'server/menuFiscal.ts': [
    ["import { pool } from './db.js';\nimport { empresaDa, grupoDa } from './auth.js';\nimport { ehRestaurante, pafUf } from './acessoErp.js';\nimport { contasAbertas, itensAbertos, transferenciasAbertas } from './contas.js';\nimport { emitenteDe, falha, mensagemDe, postar, rota, versaoPaf } from './notas.js';",
      "import { masterPool as pool } from './db.js';\nimport { empresaDa, grupoDa } from './empresa.js';\nimport { pafUf } from './acessoErp.js';\nimport { digitos } from './campos.js';\nimport { falha, rota } from './http.js';\nimport { emitenteDe, mensagemDe, PAF, postar, versaoPaf } from './notas.js';\nimport { CODIGO_ITEM, CODIGO_MERCADORIA, codigoItem, mercadorias } from './variacaoVenda.js';"],
    ["import { digitos, PAF } from '../lib/fiscal.js';\n", ''],
    ["from './estoque.js'", "from './estoqueVenda.js'"],
    // Sessão e emissor, como no resto do Lite
    ["  r.use('/menu-fiscal', async (_req, res, next) => {\n    try {\n      if (!(await pafUf(empresaDa(res))))", "  r.use('/menu-fiscal', async (req, res, next) => {\n    try {\n      if (!(await pafUf(empresaDa(await getIronSession<SessionData>(req, res, sessionOptions)))))"],
    ["import { Router } from 'express';\n", "import { Router } from 'express';\nimport { getIronSession } from 'iron-session';\nimport { sessionOptions, type SessionData } from './session.js';\n"],
    ['    return {\n      desenvolvedor: {', '    return {\n      nome: PAF.nome,\n      desenvolvedor: {'],
    // Sem mesas nem contas de cliente (Bloco II: bar e restaurante)
    [/\/\*\* Casas do Arquivo V:[\s\S]+?(?=\/\*\* DF-e da exportação XML)/, ''],
    [/  \/\*\* Mesas Abertas e Transferências[\s\S]+?(?=  \/\*\* Exportação de arquivos XML)/, ''],
    [" Mesas Abertas e Transferências entre Mesas (Arquivo V) só na filial de restaurante; combustível não se aplica.", ' Mesas (restaurante) e combustível não se aplicam.'],
    ["cabecalho(letra: 'U' | 'D' | 'W' | 'S',", "cabecalho(letra: 'U' | 'D' | 'W',"],
    ['empresaDa(res)', 'empresaDa(s)', 'todas'],
    ['grupoDa(res)', 'grupoDa(s)'],
    ['await emitenteDe(', "await emitenteDe('nfe', ", 'todas'],
    ['await postar(emit.id,', "await postar('nfe', emit.id,"],
    ['Complete o grupo tributário no erp-estoque (', 'Complete em Fiscal › Grupos tributários e nos dados fiscais do produto ('],
    // Cada variação é uma mercadoria, com o código, o nome, o preço e o estoque dela
    ['digitos(p.codigo_barras) || String(p.id);', 'digitos(p.codigo_barras) || codigoItem(p.id, p.variante_id);'],
    [/const CODIGO_SQL = "[^\n]+\n/, 'const CODIGO_SQL = CODIGO_ITEM;\n'],
    ['`(${CODIGO_SQL} = ? OR p.id', '`(${CODIGO_MERCADORIA} = ? OR p.id'],
    ['SELECT p.id, p.codigo_barras, p.nome,', 'SELECT p.id, p.variante_id, p.codigo_barras, p.nome,', 'todas'],
    ['       FROM cad_produtos p\n', '       FROM ${mercadorias(grupo)} p\n', 'todas'],
    ['WHERE l.produto_id = p.id AND', 'WHERE l.produto_id = p.id AND COALESCE(l.variante_id, 0) = COALESCE(p.variante_id, 0) AND', 'todas'],
    ['FROM ven_dav_itens_log l JOIN ven_davs d ON d.id = l.dav_id\n', 'FROM ven_dav_itens_log l JOIN ven_davs d ON d.id = l.dav_id\n       LEFT JOIN ven_dav_itens i ON i.dav_id = l.dav_id AND i.item = l.item AND i.produto_id = l.produto_id\n'],
  ],

  'app/davs/TelaDav.tsx': [
    // Variação: a pesquisa devolve o id "produto-variação"
    ['pedido?: number; iat?: string | null; produto_id: number;', 'pedido?: number; variante_id?: number | null; iat?: string | null; produto_id: number;'],
    ['              setPesquisa(null);\n              muda(', "              setPesquisa(null);\n              const [produto_id, variante_id = null] = String(p.id).split('-').map(Number);\n              muda("],
    ['{ produto_id: p.id, iat: p.iat,', '{ produto_id, variante_id, iat: p.iat,'],

    // Pedido: Faturar abre a venda com todo o saldo
    ["import { useSearchParams } from 'react-router-dom';", "import { useNavigate, useSearchParams } from 'react-router-dom';"],
    ['  const [params, setParams] = useSearchParams();', '  const [params, setParams] = useSearchParams();\n  const navegar = useNavigate();'],
    ["acoesEmMenu={tipo === 'orcamento'}", "acoesEmMenu={tipo !== 'venda'}"],
    ["            // Posições fixas: Imprimir, Duplicar, Baixar | Editar/Consultar (a que não vale vira espaço). Pedido não se exclui (pode ter venda e nota)\n            <>\n",
      `            // Posições fixas: Faturar, Imprimir, Duplicar, Baixar | Editar/Consultar. Pedido não se exclui (pode ter venda e nota)
            <>
              {['aberto', 'parcial'].includes(r.status) ? <BotaoAcao icone={FileCheck2} titulo="Faturar" descricao="Gera a venda com o saldo do pedido e abre para emitir a nota" tom="verde" onClick={() => executar('Faturar pedido', \`Faturar o pedido \${num(r.numero)}? A venda abre em seguida, para conferir e emitir a nota.\`, 'Faturar', \`/api/pedidos/\${r.id}/faturar\`, 'POST', false, (v) => navegar(\`/vendas?abrir=\${v.id}\`))} /> : <Vazio icone={FileCheck2} titulo="Faturar" />}
`],

    // Sem pré-venda (só mostra a que veio do Pro)
    ["prevenda: tipo === 'pedido' && apoio.prevendaPadrao,", 'prevenda: false,'],
    ["{tipo === 'pedido' && (\n                  <Campo rotulo=\"Pré-venda\">", "{tipo === 'pedido' && form.prevenda_senha && (\n                  <Campo rotulo=\"Pré-venda\">"],
    ["...(tipo === 'pedido' ? [{ key: 'prevenda_senha'", "...(tipo === 'pedido' && linhas.some((l) => l.prevenda_senha) ? [{ key: 'prevenda_senha'"],
    ["            { key: 'operador', label: 'Caixa', largura: 130, render: (r: any) => (r.documento === 'nfce' ? r.operador ?? '' : '') },\n", ''],
    ['            // Venda do erp-vendas não passa por um caixa do PDV (pdv_caixas): o caixa é quem faturou a NFC-e\n', ''],

    // Total e situação cabem em 1366 px: o vendedor e o caixa vão para depois deles; a situação só alarga com o selo da nota
    ["          { key: 'vendedor', label: 'Vendedor', largura: 140 },\n", ''],
    ["          tipo === 'orcamento' ? { key: 'pedido_numero'", "          { key: 'vendedor', label: 'Vendedor', largura: 140 },\n          ...(tipo === 'venda' ? [{ key: 'operador', label: 'Caixa', largura: 130, render: (r: any) => (r.documento === 'nfce' ? r.operador ?? '' : '') }] : []),\n          tipo === 'orcamento' ? { key: 'pedido_numero'"],
    ['largura: fem ? 190 : 100,', "largura: !fem ? 100 : linhas.some((l) => l.situacao_nota === 'contingencia' || (l.status === 'faturada' && l.situacao_nota === 'cancelada')) ? 190 : 110,"],
    ["label: 'Cliente', largura: 240,", "label: 'Cliente', largura: fem ? 210 : 240,"],
    ["label: 'Natureza', largura: 160 }", "label: 'Natureza', largura: fem ? 140 : 160 }"],

    // Intermediador, bandeira e CNPJ do pagamento: só para quem usa o PAF ou tem intermediador cadastrado
    ["  const interPag = apoio?.intermediadores.filter((i) => i.tipo === 'P') ?? [];", "  const interPag = apoio?.intermediadores.filter((i) => i.tipo === 'P') ?? [];\n  const comInter = tipo === 'venda' && (pafUf !== null || interPag.length > 0);"],
    ["${tipo === 'venda' ? '' : 'max-w-2xl'}", "${comInter ? '' : 'max-w-2xl'}"],
    ["${tipo === 'venda' ? 'min-w-[64rem]' : ''}", "${comInter ? 'min-w-[64rem]' : ''}"],
    ["{tipo === 'venda' && <><th", '{comInter && <><th'],
    ["{tipo === 'venda' && (() => {", '{comInter && (() => {'],

    // Clicar em Novo antes de o apoio chegar não é falta de natureza
    ['onNovo={apoio?.naturezas.length ? novo :', 'onNovo={!apoio || apoio.naturezas.length ? novo :'],

    // Nomes dos módulos do Pro
    ['(Cadastros › Naturezas de operação)', '(Fiscal › Naturezas de operação)'],
    ['Conta do erp-financ em que', 'Conta em que'],
    ['(cadastro de intermediadores do erp-pdv)', '(Fiscal › Intermediadores)'],
    ['cadastrado (erp-pdv).', 'cadastrado (Fiscal › Intermediadores).'],
    ["' (sem BM-Bancos)'", "' (ainda sem boleto)'"],
    ['Calcular pelo erp-nfe', 'Calcular'],
    ['erp-nfe', 'emissor de NF-e', 'todas'],
    ['erp-nfs', 'emissor de NFS-e', 'todas'],
  ],

  // ------------------------------------------------------------------ Compras
  // Nota de entrada sem pedido de compra nem tolerâncias; da configuração do Pro vale só a localização padrão
  'server/entradas.ts': [
    ["from './config.js'", "from './configCompras.js'"],
    ["from './pedidos.js'", "from './pedidosCompra.js'"],
    ['  return cfg ?? PADRAO;', '  return { ...PADRAO, localizacao_padrao_id: cfg?.localizacao_padrao_id ?? null };'],
    ['const numero = Number(digitos(it.pedido_xml));', 'const numero = 0;'],
    ['pedidos: pedidos.map((p: any) => ({ ...p, saldo: saldoItem(p) })),', 'pedidos: [],'],
    // No Pro está desligada para teste ("religar antes de publicar"). Religada lá, tirar este ajuste
    [`  // TEMPORÁRIO (teste): conferência do destinatário desligada; religar antes de publicar.
  // const [[emp]]: any = await c.query('SELECT cnpj FROM sys_empresas WHERE id = ?', [empresa]);
  // if (digitos(emp?.cnpj) !== n.destinatario_doc) falha(\`A nota não é para esta filial: o`, `  const [[emp]]: any = await c.query('SELECT cnpj FROM sys_empresas WHERE id = ?', [empresa]);
  if (digitos(emp?.cnpj) !== n.destinatario_doc) falha(\`A nota não é para esta empresa: o`],
    // A lista avisa no lançamento da nota sem parcelas
    ['e.emitente_cnpj, e.finalidade,\n', 'e.emitente_cnpj, e.finalidade,\n              (SELECT COUNT(*) FROM com_entrada_parcelas x WHERE x.entrada_id = e.id) AS parcelas,\n'],
    // O pré-cadastro está pendente enquanto faltar a tributação: ninguém desmarca pre_cadastro
    ['pr.controla_lote, pr.pre_cadastro,', 'pr.controla_lote, (pr.pre_cadastro = 1 AND pr.grupo_tributario_id IS NULL) AS pre_cadastro,'],
    ["'Escolha a variante.'", "'Escolha a variação.'"],
    ['a variante não é deste produto', 'a variação não é deste produto'],
    ['manifeste a ciência no erp-nfe para baixar o XML completo.', 'manifeste a ciência em Fiscal › NF-e e NFC-e e busque de novo na SEFAZ.'],
    ['Nota não encontrada na distribuição desta filial.', 'Nota não encontrada nas baixadas da SEFAZ.'],
  ],
  'server/estoqueEntrada.ts': [
    ["from './config.js'", "from './configCompras.js'"],
    ["from './pedidos.js'", "from './pedidosCompra.js'"],
    ["import { cancelarTitulo, gerarTitulo, podeCancelarTitulo } from './financ.js';", "import { cancelarTituloDaEntrada, tituloDaEntrada } from './financCompra.js';\nimport { localFisico } from './movimentos.js';"],
    ['(await regrasDa(c, empresa)).localizacao_padrao_id;', '(await regrasDa(c, empresa)).localizacao_padrao_id ?? (await localFisico(c, empresa));'],
    ['escolha a variante.', 'escolha a variação.'],
    // Estoque e contas a pagar na mesma transação
    [`  // Contas a pagar no erp-financ depois de gravar (ele lê a entrada lançada); fora do ar, a rodada dele cria depois
`, ''],
    [`    const x = await transacao((c) => lancarEntrada(c, s, req.params.id, req.body?.motivo));
    await gerarTitulo(empresaDa(s), Number(req.params.id));
    return x;
`, `    return transacao(async (c) => {
      const x = await lancarEntrada(c, s, req.params.id, req.body?.motivo);
      await tituloDaEntrada(c, s, Number(req.params.id));
      return x;
    });
`],
    [`    await podeCancelarTitulo(empresaDa(s), Number(req.params.id));
    const x = await transacao((c) => estornarEntrada(c, s, req.params.id, req.body?.motivo, req.body?.confirmar === true));
    if (!('ja_estornada' in x)) await cancelarTitulo(empresaDa(s), Number(req.params.id), \`Entrada \${x.numero} estornada: \${String(req.body?.motivo ?? '').trim()}\`);
    return x;
`, `    return transacao(async (c) => {
      const x = await estornarEntrada(c, s, req.params.id, req.body?.motivo, req.body?.confirmar === true);
      if (!('ja_estornada' in x)) await cancelarTituloDaEntrada(c, s, Number(req.params.id), \`Entrada \${x.numero} estornada: \${String(req.body?.motivo ?? '').trim()}\`);
      return x;
    });
`],
  ],
  'server/produtosFornecedores.ts': [
    ['Cadastre no BM-Estoque e depois', 'Cadastre em Cadastros › Produtos e depois'],
    ['pr.controla_lote, pr.pre_cadastro,', 'pr.controla_lote, (pr.pre_cadastro = 1 AND pr.grupo_tributario_id IS NULL) AS pre_cadastro,'],
  ],
  'server/xmls.ts': [
    ['Grave o arquivo .pfx no BM-Master (Grupos › Empresas › Configurações).', 'Grave o arquivo .pfx em Configurações › Empresa.'],
    ['A filial está sem CNPJ no cadastro (BM-Master).', 'A empresa está sem CNPJ no cadastro.'],
    ['A filial está sem UF no cadastro (BM-Master).', 'A empresa está sem UF: preencha em Configurações › Empresa.'],
    ['O BM-NFe consultou a SEFAZ há pouco', 'O emissor de NF-e consultou a SEFAZ há pouco'],
  ],
  'app/entradas/page.tsx': [
    // Variação: a pesquisa devolve o id "produto-variação"; com ela, só ela (e o vínculo dela) serve
    ['      const d = await api(`/api/produtos/${p.id}/compra${form!.pessoa_id', "      const [produto, variacao] = String(p.id).split('-').map(Number);\n      const d = await api(`/api/produtos/${produto}/compra${form!.pessoa_id"],
    ['      const it = form!.itens[k];\n      if (form!.origem', '      if (variacao) d.variantes = d.variantes.filter((v: any) => v.id === variacao);\n      const it = form!.itens[k];\n      if (form!.origem'],
    ['Variante…', 'Variação…', 'todas'],

    // Sem pedido de compra, sem escolha de localização; lote só se o produto vier com ele do Pro
    ['                        <th className="w-72 min-w-72 text-left">Pedido</th>\n', '', 'todas'],
    ['                            {celPedido(it, k)}\n', '', 'todas'],
    ['<th className="w-44 text-left">Lote</th>', '{comLote && <th className="w-44 text-left">Lote</th>}', 'todas'],
    ['{celLote(it, k)}', '{comLote && celLote(it, k)}', 'todas'],
    ["    const digitada = form.origem === 'manual';\n", "    const digitada = form.origem === 'manual';\n    const comLote = form.itens.some((i) => Number(i.controla_lote));\n"],
    ['min-w-[109rem]', 'min-w-[82rem]'],
    ['min-w-[89rem]', 'min-w-[60rem]'],
    ['<th className="w-44 text-left">Embalagem / fator</th>', '<th className="w-36 text-left" title="Quantas unidades de estoque vêm em 1 unidade da nota (caixa com 12 = 12)">Fator</th>'],
    [`                {form.finalidade !== 'uso_consumo' && (
                  <Campo rotulo="Localização de destino">
                    <select value={form.localizacao_id} onChange={(e) => muda('localizacao_id', Number(e.target.value) || '')} className={INPUT_CLASS}>
                      <option value="">Escolha…</option>
                      {form.localizacoes.map((l) => <option key={l.id} value={l.id}>{l.descricao ? \`\${l.codigo} — \${l.descricao}\` : l.codigo}</option>)}
                    </select>
                  </Campo>
                )}
`, ''],
    ['              <Toggle checked={pre.controla_lote} onChange={(v) => setPre({ ...pre, controla_lote: v })} label="Controla lote" />\n', ''],
    ["import { Toggle } from '@/components/Toggle';\n", ''],
    ['controla_lote: !!it.lote_xml,', 'controla_lote: false,'],
    ["{ key: 'divergencias', label: 'Divergências',", "{ key: 'divergencias', label: 'Sem produto',"],
    ['Divergências e avisos são refeitos ao salvar.', 'Os avisos são refeitos ao salvar.', 'todas'],
    ['o de-para pelo código dele e o vínculo com o pedido não funcionam', 'a próxima nota dele não vem com os produtos associados'],
    ['para associar os produtos e conferir com o pedido', 'para associar os produtos e conferir'],
    ['e devolve o saldo ao pedido (pede o motivo)', 'e cancela as parcelas a pagar (pede o motivo)', 'todas'],
    ['o estoque não muda, só o saldo volta ao pedido.', 'o estoque não muda, só as parcelas a pagar são canceladas.'],
    ['o custo médio é desfeito e o saldo volta ao pedido.', 'o custo médio é desfeito e as parcelas a pagar são canceladas.'],
    ['As quantidades entram na localização de destino e o custo médio é recalculado.', 'As quantidades entram no estoque e o custo médio é recalculado.'],
    // Contas a pagar no lançamento
    ['type Lancavel = { id: number; numero: number; finalidade?: Finalidade };', 'type Lancavel = { id: number; numero: number; finalidade?: Finalidade; parcelas?: number | string | unknown[] };\nconst aPagarNoLancamento = (r: Lancavel) => ((Array.isArray(r.parcelas) ? r.parcelas.length : Number(r.parcelas)) ? \' As parcelas vão para o contas a pagar.\' : \' A nota está sem parcelas: nada vai para o contas a pagar.\');'],
    [' Depois, só estornando.`', '${aPagarNoLancamento(r)} Depois, só estornando.`', 'todas'],

    // Busca na SEFAZ no próprio diálogo (no Pro é a tela Baixar XMLs)
    ['  const abrirSefaz = async () => {', `  /** Lê a SEFAZ em trechos (o servidor para em ~35 s e devolve pendente) até acabar */
  const [buscando, setBuscando] = useState('');
  const buscarSefaz = async () => {
    let novos = 0;
    try {
      for (let pendente = true; pendente;) {
        setBuscando(novos ? \`Buscando… \${novos} novos\` : 'Buscando…');
        const r = await api('/api/xmls/nfe/buscar', 'POST');
        novos += r.novos;
        pendente = r.pendente;
      }
      novos ? setOk(\`\${novos} \${novos === 1 ? 'documento novo baixado' : 'documentos novos baixados'} da SEFAZ.\`) : setAviso('Nenhum documento novo na SEFAZ.');
    } catch (e: any) {
      e.codigo === 'espera' ? setAviso(e.message) : setErro(e.message);
    } finally {
      setBuscando('');
      await abrirSefaz();
    }
  };
  const abrirSefaz = async () => {`],
    ['              <h2 className="text-sm font-bold">Notas da SEFAZ sem entrada</h2>\n', `              <h2 className="text-sm font-bold">Notas da SEFAZ sem entrada</h2>
              <button type="button" onClick={buscarSefaz} disabled={!!buscando} title="Baixa da SEFAZ as notas emitidas contra o CNPJ da empresa (usa o certificado digital)"
                className="ml-auto mr-2 flex items-center gap-1.5 h-[34px] px-3 rounded-lg text-xs font-semibold text-white bg-cyan-600 hover:bg-cyan-700 cursor-pointer disabled:opacity-50 disabled:cursor-default">
                <CloudDownload className="w-3.5 h-3.5" /> {buscando || 'Buscar na SEFAZ'}
              </button>
`],
    // A barra e a situação cabem em 1366 px
    ['<span className="w-36 shrink-0"><DateField value={filtro.', '<span className="w-28 shrink-0"><DateField value={filtro.', 'todas'],
    ["INPUT_CLASS + ' !w-36 shrink-0'", "INPUT_CLASS + ' !w-28 shrink-0'"],
    ['/> Notas da SEFAZ\n', '/> SEFAZ\n'],
    ['/> Digitar nota\n', '/> Digitar\n'],
    ["label: 'Fornecedor', largura: 260 }", "label: 'Fornecedor', largura: 230 }"],
    ["          { key: 'finalidade', label: 'Finalidade', largura: 120, render: (r) => FINALIDADES[r.finalidade as Finalidade] ?? '' },\n", ''],
    ["{SITUACAO[r.status]?.[0] ?? r.status}</span> },\n        ]}", "{SITUACAO[r.status]?.[0] ?? r.status}</span> },\n          { key: 'finalidade', label: 'Finalidade', largura: 170, render: (r) => FINALIDADES[r.finalidade as Finalidade] ?? '' },\n        ]}"],
    ['Notas da filial baixadas pelo erp-nfe (distribuição DF-e) ainda sem entrada', 'Notas emitidas contra o CNPJ da empresa ainda sem entrada'],
    ['<span className="text-[11px] text-stone-500" title="Manifeste a ciência no erp-nfe para baixar o XML completo">Só o resumo</span>', '<a href="/api/abrir/nfe" target="_blank" rel="noreferrer" className="text-[11px] font-semibold text-blue-600 hover:underline" title="A SEFAZ só entregou o resumo: manifeste a ciência no emissor e busque de novo para vir o XML completo">Manifestar</a>'],
    ['Nenhuma nota baixada pelo erp-nfe está sem entrada. A consulta à SEFAZ (distribuição DF-e) e a manifestação são feitas no erp-nfe.', 'Nenhuma nota baixada está sem entrada. Use “Buscar na SEFAZ”.'],
  ],
};
