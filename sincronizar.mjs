/**
 * Liga o Lite ao Pro: traz dos módulos do ERP os arquivos comuns, iguais ou com os poucos ajustes do
 * ajustes.mjs (o Lite não muda mais nada neles). Roda sozinho antes do
 * `npm run dev` e do `npm run build`; `npm run sincronizar` roda à mão.
 *
 * Alterou no Pro, o Lite recebe na próxima rodada. Arquivo desta lista NUNCA se edita aqui: edite no módulo de origem.
 * Se alguém editou a cópia daqui, ela não é sobrescrita e a rodada para com o aviso.
 * Sem as pastas do Pro ao lado (Vercel), não faz nada: valem as cópias do repositório.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AJUSTES } from './ajustes.mjs';

const raiz = path.dirname(fileURLToPath(import.meta.url));
const projetos = path.resolve(raiz, '../..');

/** módulo do Pro → arquivos: 'caminho' (o mesmo aqui) ou ['caminho lá', 'caminho aqui'] */
const LISTA = {
  'erp-financ': [
    ...['AvisoErro', 'CampoPesquisa', 'ConfirmDialog', 'DateField', 'Dica', 'FormCrm', 'Janela', 'ListaCrm', 'MenuAcoes', 'NumberField', 'PesquisaCatalogo', 'TelaHeader', 'Toggle'].map((c) => `components/${c}.tsx`),
    ...['api.ts', 'config-listas-cliente.ts', 'exportar.ts', 'financ.tsx', 'lembrete.ts', 'link.tsx', 'nav.ts', 'numeroBancario.ts', 'useBusca.ts'].map((l) => `lib/${l}`),
    'context/ThemeContext.tsx',
    'app/globals.css',
    ...['db', 'empresa', 'http'].map((s) => `server/${s}.ts`),
    // Financeiro: cálculo, títulos, baixas, caixa e relatórios inteiros; o server/financeiro.ts diz quais rotas o Lite abre
    ...['baixas', 'bancos', 'cadastros', 'caixa', 'calculo', 'datas', 'eventos', 'painel', 'pesquisaCatalogo', 'pesquisas', 'rateio', 'recebimento', 'relatorios', 'semente', 'titulos'].map((s) => `server/${s}.ts`),
    // As permissões do Lite não são por perfil: server/comum.ts (daqui) troca só isso
    ['server/comum.ts', 'server/comumPro.ts'],
    'app/cadastros/Arvore.tsx',
    'app/cadastros/Contas.tsx',
    'app/parcelas/BaixaDialog.tsx',
    'app/parcelas/Cobranca.tsx',
    // Login: o do financeiro respeita sys_usuarios.nivel (o do estoque abre todo usuário como admin)
    ['server/acessoErp.ts', 'server/acessoLogin.ts'],
  ],
  'erp-estoque': [
    ...['ComboTabela', 'DadosFiscaisProduto', 'EstoqueProduto', 'GruposTributarios', 'ImagensProduto', 'QuadroIbsCbs'].map((c) => `components/${c}.tsx`),
    ...['gtin.ts', 'paf.tsx', 'tributacao.ts', 'utils.ts'].map((l) => `lib/${l}`),
    // acessoErp: só as consultas do PAF (grupoUsaPaf, pafUf), que o produtos.ts importa
    ...['acessoErp', 'config-grid', 'estoque', 'fiscal', 'imagens-web', 'produtos', 'produtos-relacionados', 'tabelasFiscais'].map((s) => `server/${s}.ts`),
  ],
  'erp-vendas': [
    ...['documento', 'modelo', 'naturezasPadrao', 'parcelas', 'totais'].map((l) => `lib/${l}.ts`),
    // requisicoes: só o que a nota usa; a rota (pedidos do CRM e do B2B) é do Pro e não é montada
    ...['apoio', 'dav180', 'davs', 'intermediadores', 'naturezas', 'notas', 'pessoas', 'planos', 'requisicoes', 'vendas', 'vendedores'].map((s) => `server/${s}.ts`),
    // O nome estoque.ts já é o do erp-estoque
    ['server/estoque.ts', 'server/estoqueVenda.ts'],
    'app/davs/ImprimirDav.tsx',
    'app/davs/TelaDav.tsx',
    'components/ProgressoModal.tsx',
    'app/intermediadores/page.tsx',
    'app/naturezas/page.tsx',
    'app/vendedores/page.tsx',
  ],
  'erp-compras': [
    ...['entrada', 'pedido'].map((l) => `lib/${l}.ts`),
    // adn, icpBrasil e zip: só porque o xmls.ts importa (a busca do Lite é só de NF-e)
    ...['adn', 'dfe', 'entradas', 'icpBrasil', 'produtosFornecedores', 'xmlNfe', 'xmlNfse', 'xmls', 'zip'].map((s) => `server/${s}.ts`),
    // Só o que a entrada usa; as rotas (pedido de compra e configurações) são do Pro e não são montadas
    ['server/config.ts', 'server/configCompras.ts'],
    ['server/pedidos.ts', 'server/pedidosCompra.ts'],
    ['server/estoque.ts', 'server/estoqueEntrada.ts'],
    'app/entradas/page.tsx',
  ],
  // Menu Fiscal do PAF-NFC-e, sem as mesas (a tela é daqui: components/MenuFiscal.tsx)
  'erp-pdv': ['lib/dataHora.ts', 'server/menuFiscal.ts'],
  // banco e banco.test: o banco do ERP de cada login (bmsoft.login_banco), igual em todos os módulos adaptados
  'erp-master': ['server/banco.ts', 'server/banco.test.ts', 'server/certificado.ts', ['src/utils/listas.ts', 'lib/listas.ts'], ['src/utils/cnpj.ts', 'lib/cnpj.ts']],
};

const REGISTRO = path.join(raiz, 'sincronizado.json'); // hash de cada cópia, para saber se alguém editou aqui
// Fim de linha não conta: o git pode trocar CRLF por LF
const ler = (arq) => fs.readFileSync(arq, 'utf8').replace(/\r\n/g, '\n');
const hash = (texto) => crypto.createHash('sha256').update(texto).digest('hex');
/** O arquivo do Pro com os ajustes do Lite; ajuste que não encaixa mais vira problema e o arquivo não é trazido */
function doPro(origem, aqui) {
  let texto = ler(origem);
  for (const [de, para, todas] of AJUSTES[aqui] ?? []) {
    const partes = texto.split(de);
    if (partes.length < 2 || (!todas && partes.length > 2)) {
      problemas.push(`${aqui}: o Pro mudou um trecho que o Lite ajusta (aparece ${partes.length - 1}x). Reveja no ajustes.mjs: ${String(de).trim().slice(0, 90)}`);
      return null;
    }
    texto = partes.join(para);
  }
  return texto;
}
const registro = fs.existsSync(REGISTRO) ? JSON.parse(fs.readFileSync(REGISTRO, 'utf8')) : {};
const trazidos = [];
const problemas = [];

for (const [modulo, arquivos] of Object.entries(LISTA)) {
  const base = path.join(projetos, modulo, 'code');
  if (!fs.existsSync(base)) continue;
  for (const item of arquivos) {
    const [la, aqui] = Array.isArray(item) ? item : [item, item];
    const origem = path.join(base, la);
    const destino = path.join(raiz, aqui);
    if (!fs.existsSync(origem)) {
      problemas.push(`${aqui}: não existe mais em ${modulo}/code/${la}`);
      continue;
    }
    const texto = doPro(origem, aqui);
    if (texto === null) continue;
    const novo = hash(texto);
    const atual = fs.existsSync(destino) ? hash(ler(destino)) : null;
    if (atual !== novo) {
      if (atual && atual !== registro[aqui]) {
        problemas.push(`${aqui}: editado aqui. Leve a mudança para ${modulo}/code/${la} e apague a cópia.`);
        continue;
      }
      fs.mkdirSync(path.dirname(destino), { recursive: true });
      fs.writeFileSync(destino, texto);
      trazidos.push(aqui);
    }
    registro[aqui] = novo;
  }
}

const texto = `${JSON.stringify(registro, Object.keys(registro).sort(), 2)}\n`;
if (!fs.existsSync(REGISTRO) || fs.readFileSync(REGISTRO, 'utf8') !== texto) fs.writeFileSync(REGISTRO, texto);
if (trazidos.length) console.log(`Trazidos do Pro (${trazidos.length}): ${trazidos.join(', ')}`);
if (problemas.length) {
  console.error(`Sincronização com o Pro parou:\n- ${problemas.join('\n- ')}`);
  process.exit(1);
}
