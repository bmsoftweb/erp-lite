import React, { useEffect, useRef, useState } from 'react';
import { ChevronUp, FileText } from 'lucide-react';
import { AvisoErro } from '@/components/AvisoErro';
import { DateField } from '@/components/DateField';
import { INPUT_CLASS, LABEL_CLASS } from '@/components/FormCrm';
import { Info, Janela } from '@/components/Janela';
import { api, docBr, foneBr } from '@/lib/api';
import { SoComPaf } from '@/lib/paf';

/**
 * Menu Fiscal do PAF-NFC-e de SC (Ato DIAT 54/2026, Requisito VI): no rodapé de todas as telas, por cima dos diálogos, para
 * qualquer usuário. Sem Requisições Externas, mesas e combustível, que o Lite não tem. O servidor é o do erp-pdv.
 */
type Funcao = 'identificacao' | 'registros' | 'dav' | 'xml';
const FUNCOES: [Funcao, string][] = [
  ['identificacao', 'Identificação do PAF-NFC-e'],
  ['registros', 'Registros do PAF-NFC-e'],
  ['dav', 'Controle dos DAV'],
  ['xml', 'Exportação de arquivos XML'],
];
/** Função que gera arquivo: rota, botão e a escolha além do período */
const ARQUIVOS: Record<Exclude<Funcao, 'identificacao'>, { rota: string; botao: string; campo: string; rotulo: string; dica?: string; opcoes: [string, string][] }> = {
  registros: {
    rota: 'registros', botao: 'Gerar e assinar', campo: 'estoque', rotulo: 'Estoque', dica: 'Posição na abertura do dia (antes do primeiro documento fiscal da data).',
    opcoes: [['total', 'ESTOQUE TOTAL'], ['parcial', 'ESTOQUE PARCIAL']],
  },
  dav: {
    rota: 'controle-dav', botao: 'Gerar e assinar', campo: 'situacao', rotulo: 'Situação',
    opcoes: [['todos', 'Totalidade dos DAV'], ['aberto', 'DAV em aberto'], ['df', 'DAV associados a um DF-e'], ['baixado', 'DAV baixados']],
  },
  xml: {
    rota: 'xml', botao: 'Exportar', campo: 'modelo', rotulo: 'Modelo', dica: 'Inclui as emitidas em contingência.',
    opcoes: [['todos', 'Todos (NFC-e e NF-e)'], ['65', 'NFC-e'], ['55', 'NF-e']],
  },
};

const salvar = (dados: Blob, nome: string) => {
  const url = URL.createObjectURL(dados);
  Object.assign(document.createElement('a'), { href: url, download: nome }).click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
};

/** Baixa o arquivo e, do XML assinado (Requisito XII), também o texto que vai nele em Base64. Devolve os nomes */
async function gerar(rota: string, corpo: unknown): Promise<string[]> {
  const r = await fetch(`/api/menu-fiscal/${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error || `Erro ${r.status}`);
  const nome = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || '')?.[1] || `${rota}.xml`;
  const dados = await r.blob();
  salvar(dados, nome);
  // nroArquivo "0" = "SEM INFORMACOES" (Requisito VI, § 8º): não há texto
  const m = nome.endsWith('.xml') ? /<arquivo nroArquivo="([^"]*)"[^>]*>(?:<!\[CDATA\[)?([A-Za-z0-9+/=\s]+)/.exec(await dados.text()) : null;
  if (!m || m[1] === '0') return [nome];
  const txt = nome.replace(/\.xml$/, '.txt');
  // Base64 do texto em latin1: cada caractere do atob é um byte
  salvar(new Blob([Uint8Array.from(atob(m[2].replace(/\s/g, '')), (c) => c.charCodeAt(0))], { type: 'text/plain' }), txt);
  return [nome, txt];
}

const Arquivo: React.FC<{ funcao: keyof typeof ARQUIVOS; titulo: string; onFechar: () => void; onGerado: (m: string) => void }> = ({ funcao, titulo, onFechar, onGerado }) => {
  const a = ARQUIVOS[funcao];
  const [inicio, setInicio] = useState('');
  const [fim, setFim] = useState('');
  const [escolha, setEscolha] = useState(a.opcoes[0][0]);
  const [produtos, setProdutos] = useState('');
  const confirmar = async () => {
    const nomes = await gerar(a.rota, { inicio, fim, [a.campo]: escolha, produtos: produtos.split('\n') });
    onGerado(`Gerado${nomes.length > 1 ? 's' : ''} ${nomes.join(' e ')} na pasta Downloads do navegador.`);
  };
  return (
    <Janela titulo={titulo} largura="max-w-lg" onFechar={onFechar} onConfirmar={confirmar} confirmar={a.botao}>
      <div className="space-y-4">
        <div>
          <div className="grid grid-cols-2 gap-3">
            <div><label className={LABEL_CLASS}>De</label><DateField value={inicio} onChange={setInicio} /></div>
            <div><label className={LABEL_CLASS}>Até</label><DateField value={fim} onChange={setFim} /></div>
          </div>
          <p className="text-[11px] text-stone-400 mt-1">Sem datas, considera todo o período do banco de dados.</p>
        </div>
        <div>
          <label className={LABEL_CLASS}>{a.rotulo}</label>
          <select required value={escolha} onChange={(e) => setEscolha(e.target.value)} className={INPUT_CLASS}>
            {a.opcoes.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
          </select>
          {a.dica && <p className="text-[11px] text-stone-400 mt-1">{a.dica}</p>}
        </div>
        {escolha === 'parcial' && (
          <div>
            <label className={LABEL_CLASS}>Mercadorias (código ou descrição, uma por linha)</label>
            <textarea required value={produtos} onChange={(e) => setProdutos(e.target.value)} className={`${INPUT_CLASS} !h-28`} />
          </div>
        )}
      </div>
    </Janela>
  );
};

const Identificacao: React.FC<{ titulo: string; onFechar: () => void }> = ({ titulo, onFechar }) => {
  const [d, setD] = useState<any>(null);
  const [erro, setErro] = useState('');
  useEffect(() => void api('/api/menu-fiscal/identificacao').then(setD, (e) => setErro(e.message)), []);
  const SUB = 'text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400 mb-1';
  return (
    <Janela titulo={titulo} largura="max-w-lg" onFechar={onFechar}>
      {d && (
        <div className="space-y-5">
          <section>
            <h3 className={SUB}>Empresa desenvolvedora</h3>
            <Info rotulo="CNPJ">{docBr(d.desenvolvedor.cnpj)}</Info>
            <Info rotulo="Razão social">{d.desenvolvedor.razaoSocial}</Info>
            <Info rotulo="Endereço">{d.desenvolvedor.endereco}</Info>
            <Info rotulo="Telefone">{foneBr(d.desenvolvedor.telefone)}</Info>
            <Info rotulo="Responsável">{d.desenvolvedor.responsavel}</Info>
          </section>
          <section>
            <h3 className={SUB}>PAF-NFC-e</h3>
            <Info rotulo="Nome comercial">{d.nome}</Info>
            <Info rotulo="Versão">{d.versao}</Info>
            <Info rotulo="Última atualização">{d.atualizadoEm}</Info>
            <Info rotulo="Banco de dados">{d.arqBD}</Info>
            <Info rotulo="Sistema">{d.arqSist}</Info>
          </section>
        </div>
      )}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </Janela>
  );
};

/** Camada acima de todos os diálogos e da pesquisa (z-120), abaixo dos menus das listas e dos avisos */
const CAMADA = 'relative z-[125]';

export const MenuFiscal: React.FC = () => {
  const [aberto, setAberto] = useState(false);
  const [funcao, setFuncao] = useState<Funcao | null>(null);
  const [gerado, setGerado] = useState('');

  // Esc fecha só o Menu Fiscal, não o diálogo que estiver por baixo. O ouvinte entra uma vez só, com a casca do sistema, para
  // chegar antes do da pesquisa, que também é de captura
  const ativo = useRef(false);
  ativo.current = aberto || !!funcao;
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !ativo.current) return;
      e.stopImmediatePropagation();
      setAberto(false);
      setFuncao(null);
    };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, []);

  const fechar = () => setFuncao(null);
  const titulo = FUNCOES.find(([f]) => f === funcao)?.[1] ?? '';
  return (
    <SoComPaf>
      <div className={`${CAMADA} ml-auto shrink-0`}>
        {aberto && <div className="fixed inset-0" onClick={() => setAberto(false)} aria-hidden="true" />}
        <button type="button" aria-haspopup="menu" aria-expanded={aberto} onClick={() => setAberto(!aberto)}
          className="relative h-5 px-2 flex items-center gap-1 rounded border border-stone-300 dark:border-stone-600 bg-white dark:bg-stone-800 text-[10px] font-bold text-stone-700 dark:text-stone-200 hover:bg-blue-50 hover:text-blue-700 dark:hover:bg-stone-700 cursor-pointer">
          MENU FISCAL <ChevronUp className={`w-3 h-3 ${aberto ? 'rotate-180' : ''}`} />
        </button>
        {aberto && (
          <div role="menu" className="fixed bottom-7 right-4 w-64 py-1 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 shadow-xl">
            {FUNCOES.map(([f, nome]) => (
              <button key={f} type="button" role="menuitem" onClick={() => { setAberto(false); setFuncao(f); }}
                className="w-full px-3 py-2 flex items-center gap-2.5 text-xs text-left text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer">
                <FileText className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" /> {nome}
              </button>
            ))}
          </div>
        )}
        {funcao && (
          <div className="whitespace-normal text-sm text-stone-900 dark:text-stone-100">
            {/* Calendário e dica, que ficam soltos no body com z-100 */}
            <style>{'body > [class~="z-[100]"] { z-index: 126 !important }'}</style>
            {funcao === 'identificacao' ? <Identificacao titulo={titulo} onFechar={fechar} /> : <Arquivo key={funcao} funcao={funcao} titulo={titulo} onFechar={fechar} onGerado={setGerado} />}
          </div>
        )}
        {gerado && <AvisoErro tom="sucesso" mensagem={gerado} onFechar={() => setGerado('')} />}
      </div>
    </SoComPaf>
  );
};

/** Aviso exigido nas telas sem o Menu Fiscal (Requisito VI, § 1º): login e impressão do orçamento e do pedido */
export const MenuFiscalInacessivel: React.FC = () => (
  <SoComPaf>
    <p className="print:hidden fixed bottom-1 inset-x-0 z-10 text-center text-[10px] font-bold tracking-wider text-stone-500 pointer-events-none">MENU FISCAL INACESSÍVEL NESTA TELA</p>
  </SoComPaf>
);
