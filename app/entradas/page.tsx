import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ClipboardList, CloudDownload, Eye, Keyboard, PackageCheck, Pencil, Plus, Save, Trash2, Undo2, UserPlus, X } from 'lucide-react';
import { useRefreshDaTela } from '@/components/LayoutApp';
import { ListaCrm } from '@/components/ListaCrm';
import { TelaCheia, SecaoCrm, GradeCampos, Campo, INPUT_CLASS } from '@/components/FormCrm';
import { BotaoAcao, Vazio } from '@/components/MenuAcoes';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { AvisoErro } from '@/components/AvisoErro';
import { PesquisaCatalogo } from '@/components/PesquisaCatalogo';
import { CampoPesquisa } from '@/components/CampoPesquisa';
import { NumberField } from '@/components/NumberField';
import { DateField } from '@/components/DateField';
import { api, dataBr, docBr, hojeIso, moeda, qtd } from '@/lib/api';
import { aPagarDe, custoUnitario, quantidadeEstoque, RETENCOES, totalRetido, valorEstoque, valorProduto } from '@/lib/entrada';
import { FORMAS_PAGAMENTO, gerarParcelas, somaParcelas, somarDias } from '@/lib/parcelas';

interface Embalagem { id: number; sigla: string; fator: string | number }
interface Item {
  id: number; item: number; codigo_fornecedor: string; gtin: string | null; descricao_xml: string; unidade_xml: string;
  quantidade_xml: string; preco_unitario_xml: string; valor_produto: string; valor_desconto: string; valor_frete: string;
  valor_seguro: string; valor_outras: string; valor_ipi: string; valor_icms_st: string;
  pedido_xml: string | null; item_pedido_xml: number | null; lote_xml: string | null; validade_xml: string | null;
  produto_id: number | null; produto_nome: string | null; unidade_produto: string | null; controla_lote: number | null;
  variante_id: number | ''; embalagem_id: number | ''; fator: string | number; pedido_item_id: number | '';
  lote_numero: string; lote_validade: string; divergencia: string | null; avisos: string[]; pedido_numero: number | null; pedido_item: number | null;
  variantes: { id: number; nome_adicional: string | null; ativo?: number }[]; embalagens: Embalagem[];
  ncm?: string | null; cest?: string | null;
  /** Produto pré-cadastrado na entrada, ainda sem a revisão do cadastro */
  pre_cadastro?: number | null;
  /** Pedido escolhido pela tela (o usuário confirma ao salvar) */
  sugerido?: boolean;
}
interface PedidoAberto {
  id: number; item: number; numero: number; produto_id: number; variante_id: number | null; embalagem_id: number | null; unidade: string; saldo: number;
  quantidade: string; preco_unitario: string; valor_desconto: string; prazos: string | null; forma_pagamento: string | null; condicao: string | null }
interface Parcela { documento: string | null; vencimento: string; forma_pagamento: string | null; valor: string | number }
/** Cabeçalho da nota digitada (sem XML) */
interface Cabecalho { pessoa_id: number | null; fornecedor: string | null; modelo: string; numero_nf: number | string; serie: string; data_emissao: string; chave: string }
interface Entrada {
  id: number; numero: number; status: string; origem: string; modelo: string; chave: string | null; numero_nf: number | string; serie: string; natureza: string | null; finalidade: Finalidade;
  data_emissao: string; data_entrada: string; emitente_cnpj: string; emitente_nome: string; pessoa_id: number | null; fornecedor: string | null;
  emitente_cadastrado: { id: number; nome: string } | null; localizacao_id: number | ''; observacoes: string; motivo_estorno: string | null;
  valor_produtos: string; valor_desconto: string; valor_frete: string; valor_seguro: string; valor_outras: string; valor_ipi: string; valor_icms_st: string; valor_total: string;
  valor_iss_retido: string; valor_inss_retido: string; valor_ir_retido: string; valor_pis_retido: string; valor_cofins_retido: string; valor_csll_retido: string;
  itens: Item[]; pedidos: PedidoAberto[]; parcelas: Parcela[]; localizacoes: { id: number; codigo: string; descricao: string | null }[];
}

const SITUACAO: Record<string, [string, string]> = {
  pendente: ['Pendente', 'bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300'],
  em_conferencia: ['Em conferência', 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'],
  lancada: ['Lançada', 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'],
  estornada: ['Estornada', 'bg-stone-100 text-stone-600 dark:bg-stone-800 dark:text-stone-300'],
  recusada: ['Recusada', 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300'],
};
/** Revenda/industrialização movimenta o estoque; uso e consumo só fecha a nota (produto opcional) */
type Finalidade = 'revenda' | 'uso_consumo';
const FINALIDADES: Record<Finalidade, string> = { revenda: 'Revenda / industrialização', uso_consumo: 'Uso e consumo' };
/** Entrada que se lança ou estorna, da lista ou da tela */
type Lancavel = { id: number; numero: number; finalidade?: Finalidade; parcelas?: number | string | unknown[] };
const aPagarNoLancamento = (r: Lancavel) => ((Array.isArray(r.parcelas) ? r.parcelas.length : Number(r.parcelas)) ? ' As parcelas vão para o contas a pagar.' : ' A nota está sem parcelas: nada vai para o contas a pagar.');
const DIVERGENCIA: Record<string, string> = { produto: 'Produto', sem_pedido: 'Sem pedido', quantidade: 'Quantidade', preco: 'Preço' };
const MODELOS: [string, string][] = [['55', 'NF-e (sem o XML)'], ['01', 'Nota fiscal modelo 1/1A'], ['04', 'Nota de produtor'], ['SE', 'NFS-e (nota de serviço)']];
/** NFS-e: serviço sem estoque (uso e consumo), produto opcional, com retenções */
const NFSE = 'SE';
/** Valores do item digitado que entram no total (produto vem de quantidade × preço) */
const VALORES_ITEM = [['valor_desconto', 'Desconto'], ['valor_frete', 'Frete'], ['valor_ipi', 'IPI'], ['valor_icms_st', 'ICMS ST'], ['valor_outras', 'Outras']] as const;
/** Item digitado com o valor do produto refeito na hora (quantidade × preço) */
const comValor = (it: Item): Item => ({ ...it, valor_produto: String(valorProduto(it.quantidade_xml || 0, it.preco_unitario_xml || 0)) });
const ITEM_NOVO: Omit<Item, 'item'> = {
  id: 0, codigo_fornecedor: '', gtin: null, descricao_xml: '', unidade_xml: '', quantidade_xml: '', preco_unitario_xml: '', valor_produto: '0',
  valor_desconto: '0', valor_frete: '0', valor_seguro: '0', valor_outras: '0', valor_ipi: '0', valor_icms_st: '0', pedido_xml: null, item_pedido_xml: null,
  lote_xml: null, validade_xml: null, produto_id: null, produto_nome: null, unidade_produto: null, controla_lote: null, variante_id: '', embalagem_id: '',
  fator: 1, pedido_item_id: '', lote_numero: '', lote_validade: '', divergencia: null, avisos: [], pedido_numero: null, pedido_item: null, variantes: [], embalagens: [],
};
const ABERTAS = ['pendente', 'em_conferencia'];
const TH = '[&>th]:px-2 [&>th]:py-2 [&>th]:font-semibold [&>th]:border-b [&>th]:border-r [&>th]:border-stone-200 dark:[&>th]:border-stone-800';
const TD = '[&>td]:px-2 [&>td]:py-1 [&>td]:border-b [&>td]:border-r [&>td]:border-stone-200 dark:[&>td]:border-stone-800 align-top';

/** Itens em aberto de pedido que servem ao item da nota (mesmo produto/variante; com saldo ou o já escolhido) */
const candidatos = (e: Entrada, it: Item) =>
  e.pedidos.filter((p) => p.produto_id === it.produto_id && (p.variante_id ?? '') === (it.variante_id || '') && (p.saldo > 0 || p.id === it.pedido_item_id));

export default function EntradasPage() {
  const [linhas, setLinhas] = useState<any[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [filtro, setFiltro] = useState({ de: somarDias(hojeIso(), -90), ate: '', status: '' });
  const [form, setForm] = useState<Entrada | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [ok, setOk] = useState('');
  const [confirma, setConfirma] = useState<{ titulo: string; mensagem: string; rotulo: string; perigo?: boolean; acao: () => Promise<void> } | null>(null);
  const [motivo, setMotivo] = useState<{ tipo: 'liberacao' | 'estorno'; r: { id: number; numero: number }; texto: string; mensagem: string } | null>(null);
  const [linhaProduto, setLinhaProduto] = useState<number | null>(null);
  /** Pré-cadastro do produto do item k (diálogo), com os dados da nota */
  const [pre, setPre] = useState<{ k: number; sku: string; nome: string; unidade_id: number | ''; codigo_barras: string; ncm: string; cest: string; controla_lote: boolean; preco_custo: string } | null>(null);
  const [unidades, setUnidades] = useState<{ id: number; sigla: string; nome: string }[]>([]);
  const [sefaz, setSefaz] = useState<any[] | null>(null);
  /** Diálogo "Digitar nota" (cabeçalho da nota sem XML) */
  const [nova, setNova] = useState<Cabecalho | null>(null);
  /** Pesquisa de fornecedor aberta: para o diálogo da nota nova ou para a nota digitada aberta */
  const [pesquisaForn, setPesquisaForn] = useState<'nova' | 'form' | null>(null);
  /** Diálogo "Trazer itens do pedido" da nota digitada: número do pedido escolhido ('' = nenhum ainda) */
  const [trazer, setTrazer] = useState<number | '' | null>(null);
  const arquivo = useRef<HTMLInputElement>(null);

  const carregar = useCallback(async () => {
    try {
      setLinhas(await api(`/api/entradas?${new URLSearchParams(Object.entries(filtro).filter(([, v]) => v))}`));
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setCarregando(false);
    }
  }, [filtro]);
  useEffect(() => void carregar(), [carregar]);
  useRefreshDaTela(carregar);

  const abrir = async (id: number) => {
    try {
      const d: Entrada = await api(`/api/entradas/${id}`);
      const pendente = d.status === 'pendente';
      setForm({
        ...d, localizacao_id: d.localizacao_id ?? '', observacoes: d.observacoes ?? '',
        itens: d.itens.map((i: any) => {
          const it: Item = { ...i, variante_id: i.variante_id ?? '', embalagem_id: i.embalagem_id ?? '', pedido_item_id: i.pedido_item_id ?? '', lote_numero: i.numero_lote ?? '', lote_validade: i.lote_validade ?? '' };
          // Nota recém-importada sem xPed: sugere o primeiro pedido em aberto do mesmo produto
          if (pendente && it.produto_id && !it.pedido_item_id) {
            const c = candidatos(d, it).find((p) => p.saldo > 0);
            if (c) Object.assign(it, { pedido_item_id: c.id, sugerido: true });
          }
          return it;
        }),
      });
    } catch (e: any) {
      setErro(e.message);
    }
  };

  // Vindo de outra tela (Baixar XMLs) com ?abrir=<id>: abre a entrada e limpa o parâmetro
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    const id = Number(params.get('abrir'));
    if (!id) return;
    setParams({}, { replace: true });
    void abrir(id);
  }, [params]);

  const importar = async (corpo: { xml?: string; distribuicao_id?: number }) => {
    try {
      const r = await api('/api/entradas/importar', 'POST', corpo);
      setSefaz(null);
      await carregar();
      setOk(`Nota importada na entrada ${r.numero}.`);
      await abrir(r.id);
    } catch (e: any) {
      setErro(e.message);
    }
  };

  const escolherArquivo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) await importar({ xml: await f.text() });
  };

  /** Nota sem XML: grava o cabeçalho e abre a entrada para digitar os itens */
  const criarDigitada = async () => {
    const r = await api('/api/entradas/manual', 'POST', nova);
    setNova(null);
    await carregar();
    setOk(`Entrada ${r.numero} criada: inclua os itens da nota.`);
    await abrir(r.id);
  };

  const escolherFornecedor = (p: any) => {
    const alvo = pesquisaForn;
    setPesquisaForn(null);
    const nome = p.nome_fantasia || p.nome;
    if (alvo === 'nova') return setNova((n) => (n ? { ...n, pessoa_id: p.id, fornecedor: nome } : n));
    // Outro fornecedor: os pedidos em aberto mudam (aparecem depois de salvar) e o vínculo com os do anterior sai
    setForm((f) => (f ? {
      ...f, pessoa_id: p.id, fornecedor: nome, emitente_cnpj: p.cpf_cnpj ?? '', pedidos: f.pessoa_id === p.id ? f.pedidos : [],
      itens: f.pessoa_id === p.id ? f.itens : f.itens.map((it) => ({ ...it, pedido_item_id: '', sugerido: false })),
    } : f));
  };

  /** Lê a SEFAZ em trechos (o servidor para em ~35 s e devolve pendente) até acabar */
  const [buscando, setBuscando] = useState('');
  const buscarSefaz = async () => {
    let novos = 0;
    try {
      for (let pendente = true; pendente;) {
        setBuscando(novos ? `Buscando… ${novos} novos` : 'Buscando…');
        const r = await api('/api/xmls/nfe/buscar', 'POST');
        novos += r.novos;
        pendente = r.pendente;
      }
      novos ? setOk(`${novos} ${novos === 1 ? 'documento novo baixado' : 'documentos novos baixados'} da SEFAZ.`) : setAviso('Nenhum documento novo na SEFAZ.');
    } catch (e: any) {
      e.codigo === 'espera' ? setAviso(e.message) : setErro(e.message);
    } finally {
      setBuscando('');
      await abrirSefaz();
    }
  };
  const abrirSefaz = async () => {
    try {
      setSefaz(await api('/api/entradas/distribuicao'));
    } catch (e: any) {
      setErro(e.message);
    }
  };

  const muda = <K extends keyof Entrada>(campo: K, valor: Entrada[K]) => setForm((f) => (f ? { ...f, [campo]: valor } : f));
  const mudaItem = (k: number, campos: Partial<Item>) => setForm((f) => (f ? { ...f, itens: f.itens.map((it, j) => (j === k ? { ...it, ...campos } : it)) } : f));
  const mudaParcela = (k: number, campo: keyof Parcela, valor: string) =>
    setForm((f) => (f ? { ...f, parcelas: f.parcelas.map((p, j) => (j === k ? { ...p, [campo]: valor } : p)) } : f));

  /** Produto escolhido na linha: a embalagem com a sigla da unidade do XML já traz o fator; o pedido em aberto é sugerido */
  const escolherProduto = async (k: number, p: any) => {
    setLinhaProduto(null);
    try {
      const [produto, variacao] = String(p.id).split('-').map(Number);
      const d = await api(`/api/produtos/${produto}/compra${form!.pessoa_id ? `?pessoa_id=${form!.pessoa_id}` : ''}`);
      if (variacao) d.variantes = d.variantes.filter((v: any) => v.id === variacao);
      const it = form!.itens[k];
      if (form!.origem === 'manual') {
        // Digitada: unidade e preço da última compra deste fornecedor (vínculo); sem ela, a unidade do produto e o custo do cadastro
        const v = d.vinculos.find((x: any) => !x.variante_id || d.variantes.some((y: any) => y.id === x.variante_id));
        const emb = d.embalagens.find((e: Embalagem) => e.id === v?.embalagem_id);
        // NFS-e: a descrição e o valor já digitados do serviço ficam
        const servico = form!.modelo === NFSE;
        const novo: Item = {
          ...it, produto_id: d.id, produto_nome: d.nome, descricao_xml: servico && it.descricao_xml ? it.descricao_xml : d.nome, unidade_produto: d.unidade, controla_lote: d.controla_lote, pre_cadastro: d.pre_cadastro,
          variante_id: v?.variante_id ?? (d.variantes.length === 1 ? d.variantes[0].id : ''), embalagem_id: emb?.id ?? '', fator: emb ? emb.fator : 1,
          unidade_xml: emb?.sigla ?? d.unidade,
          preco_unitario_xml: servico && Number(it.preco_unitario_xml) ? it.preco_unitario_xml : String(Math.round(Number(v?.ultimo_preco ?? Number(d.preco_custo) * Number(emb?.fator ?? 1)) * 100) / 100 || ''),
          variantes: d.variantes, embalagens: d.embalagens, lote_numero: '', lote_validade: '', pedido_item_id: '', sugerido: false,
        };
        const c = candidatos(form!, novo).find((x) => x.saldo > 0);
        if (c) Object.assign(novo, { pedido_item_id: c.id, sugerido: true });
        return mudaItem(k, novo);
      }
      const un = it.unidade_xml.trim().toUpperCase();
      const emb = d.embalagens.find((e: Embalagem) => e.sigla.trim().toUpperCase() === un);
      const fator = emb ? emb.fator : String(d.unidade).toUpperCase() === un ? 1 : '';
      const novo: Item = {
        ...it, produto_id: d.id, produto_nome: d.nome, unidade_produto: d.unidade, controla_lote: d.controla_lote, pre_cadastro: d.pre_cadastro,
        variante_id: d.variantes.length === 1 ? d.variantes[0].id : '', embalagem_id: emb?.id ?? '', fator,
        variantes: d.variantes, embalagens: d.embalagens, lote_numero: '', lote_validade: '', pedido_item_id: '', sugerido: false,
      };
      const c = candidatos(form!, novo).find((x) => x.saldo > 0);
      if (c) Object.assign(novo, { pedido_item_id: c.id, sugerido: true });
      mudaItem(k, novo);
      if (fator === '') setAviso(`Item ${it.item}: a nota vem em ${it.unidade_xml}. Escolha a embalagem ou digite o fator (unidades de ${d.unidade} em 1 ${it.unidade_xml}).`);
    } catch (e: any) {
      setErro(e.message);
    }
  };

  /** Produto que não existe: pré-cadastro com o que a nota traz (unidade pela sigla da nota, custo por unidade da nota) */
  const abrirPre = async (k: number) => {
    try {
      const un = unidades.length ? unidades : await api('/api/produtos/unidades');
      setUnidades(un);
      const it = form!.itens[k];
      const q = Number(it.quantidade_xml);
      setPre({
        k, sku: '', nome: it.descricao_xml, codigo_barras: it.gtin ?? '', ncm: it.ncm ?? '', cest: it.cest ?? '', controla_lote: false,
        unidade_id: un.find((u: any) => u.sigla.trim().toUpperCase() === it.unidade_xml.trim().toUpperCase())?.id ?? '',
        preco_custo: q > 0 ? String(Math.round(custoUnitario(it, q) * 100) / 100) : '',
      });
    } catch (e: any) {
      setErro(e.message);
    }
  };
  const gravarPre = async () => {
    const { k, ...corpo } = pre!;
    const r = await api('/api/produtos/pre-cadastro', 'POST', corpo);
    setPre(null);
    setOk(`Produto pré-cadastrado e associado ao item ${k + 1}. Falta a revisão no cadastro de produtos.`);
    await escolherProduto(k, { id: r.id });
  };

  /** Itens do pedido que faltam receber e ainda não estão na nota: entram ligados a ele, com a embalagem, o saldo,
   *  o preço e o desconto proporcional ao saldo; as linhas sem produto saem */
  const trazerPedido = async () => {
    if (!trazer) throw new Error('Escolha o pedido.');
    const usados = new Set(form!.itens.map((i) => i.pedido_item_id));
    const abertos = form!.pedidos.filter((p) => p.numero === trazer && p.saldo > 0 && !usados.has(p.id));
    const prods: any[] = await Promise.all([...new Set(abertos.map((p) => p.produto_id))].map((id) => api(`/api/produtos/${id}/compra`)));
    const novos: Item[] = abertos.map((p) => {
      const d = prods.find((x) => x.id === p.produto_id);
      const emb = d.embalagens.find((e: Embalagem) => e.id === p.embalagem_id);
      const desconto = Number(p.valor_desconto) * p.saldo / Number(p.quantidade);
      return {
        ...ITEM_NOVO, item: 0, produto_id: d.id, produto_nome: d.nome, descricao_xml: d.nome, unidade_produto: d.unidade, controla_lote: d.controla_lote,
        variante_id: p.variante_id ?? '', embalagem_id: emb?.id ?? '', fator: emb ? emb.fator : 1, unidade_xml: emb?.sigla ?? d.unidade,
        quantidade_xml: String(p.saldo), preco_unitario_xml: String(Math.round(Number(p.preco_unitario) * 100) / 100),
        valor_desconto: String(Math.round(desconto * 100) / 100), variantes: d.variantes, embalagens: d.embalagens, pedido_item_id: p.id,
      };
    });
    setForm((f) => (f ? { ...f, itens: [...f.itens.filter((i) => i.produto_id || (f.modelo === NFSE && i.descricao_xml.trim())), ...novos].map((it, j) => ({ ...it, item: j + 1 })) } : f));
    setTrazer(null);
  };

  const salvar = async () => {
    if (!form) return;
    setSalvando(true);
    try {
      await api(`/api/entradas/${form.id}`, 'PUT', form);
      await abrir(form.id);
      await carregar();
      setOk('Conferência gravada.');
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setSalvando(false);
    }
  };

  const fornecedor = () => {
    const e = form!;
    setConfirma({
      titulo: e.emitente_cadastrado ? 'Marcar como fornecedor' : 'Cadastrar fornecedor',
      mensagem: e.emitente_cadastrado
        ? `${e.emitente_cadastrado.nome} (${docBr(e.emitente_cnpj)}) já está cadastrado: marcar como fornecedor?`
        : `Cadastrar ${e.emitente_nome} (${docBr(e.emitente_cnpj)}) como fornecedor, com o endereço e a IE do XML?`,
      rotulo: e.emitente_cadastrado ? 'Marcar' : 'Cadastrar',
      acao: async () => {
        await api(`/api/entradas/${e.id}/fornecedor`, 'POST');
        setConfirma(null);
        await abrir(e.id);
        setOk('Fornecedor associado à nota.');
      },
    });
  };

  const excluir = (r: any) =>
    setConfirma({
      titulo: 'Excluir entrada', perigo: true, rotulo: 'Excluir',
      mensagem: `Excluir a entrada ${r.numero} (NF ${r.numero_nf} de ${r.fornecedor})? ${r.origem === 'manual' ? 'Os itens digitados se perdem.' : 'A conferência se perde; o XML pode ser importado de novo.'}`,
      acao: async () => {
        await api(`/api/entradas/${r.id}`, 'DELETE');
        setConfirma(null);
        setForm(null);
        await carregar();
        setOk(`Entrada ${r.numero} excluída.`);
      },
    });

  const lancado = async (r: Lancavel, corpo: { motivo?: string }) => {
    await api(`/api/entradas/${r.id}/lancar`, 'POST', corpo);
    setConfirma(null);
    setMotivo(null);
    setOk(`Entrada ${r.numero} lançada${usoConsumo(r) ? ' como uso e consumo (sem estoque)' : ' no estoque'}.`);
    await carregar();
    if (form?.id === r.id) await abrir(r.id);
  };

  /** Na tela vale a finalidade escolhida agora (ainda não gravada); na lista, a gravada */
  const usoConsumo = (r: Lancavel) => (form?.id === r.id ? form.finalidade : r.finalidade) === 'uso_consumo';

  /** Lança no estoque (na tela, grava a conferência antes); divergência fora da tolerância pede o motivo da liberação */
  const lancar = (r: Lancavel) =>
    setConfirma({
      titulo: usoConsumo(r) ? 'Lançar uso e consumo' : 'Lançar no estoque', rotulo: 'Lançar',
      mensagem: usoConsumo(r)
        ? `Lançar a entrada ${r.numero} como uso e consumo? A nota é fechada sem mexer no estoque (nem saldo, nem custo médio).${aPagarNoLancamento(r)} Depois, só estornando.`
        : `Lançar a entrada ${r.numero} no estoque? As quantidades entram no estoque e o custo médio é recalculado.${aPagarNoLancamento(r)} Depois, só estornando.`,
      acao: async () => {
        if (form?.id === r.id) await api(`/api/entradas/${r.id}`, 'PUT', form);
        try {
          await lancado(r, {});
        } catch (e: any) {
          if (e.codigo !== 'liberacao') throw e;
          setConfirma(null);
          setMotivo({ tipo: 'liberacao', r, texto: '', mensagem: e.message });
        }
      },
    });

  const estornado = async (r: { id: number; numero: number }, corpo: { motivo: string; confirmar?: boolean }) => {
    await api(`/api/entradas/${r.id}/estornar`, 'POST', corpo);
    setConfirma(null);
    setMotivo(null);
    setOk(`Entrada ${r.numero} estornada.`);
    await carregar();
    if (form?.id === r.id) await abrir(r.id);
  };

  const estornar = (r: Lancavel) =>
    setMotivo({
      tipo: 'estorno', r, texto: '',
      mensagem: usoConsumo(r)
        ? `Estornar a entrada ${r.numero}? É de uso e consumo: o estoque não muda, só as parcelas a pagar são canceladas. A entrada fica na lista como estornada.`
        : `Estornar a entrada ${r.numero}? Sai do estoque o que esta nota pôs, o custo médio é desfeito e as parcelas a pagar são canceladas. A entrada fica na lista como estornada.`,
    });

  const confirmarMotivo = async () => {
    const m = motivo!;
    const texto = m.texto.trim();
    if (!texto) throw new Error(m.tipo === 'estorno' ? 'Informe o motivo do estorno.' : 'Informe o motivo da liberação.');
    if (m.tipo === 'liberacao') return lancado(m.r, { motivo: texto });
    try {
      await estornado(m.r, { motivo: texto });
    } catch (e: any) {
      if (e.codigo !== 'saldo_negativo') throw e;
      setMotivo(null);
      setConfirma({ titulo: 'Saldo negativo', perigo: true, rotulo: 'Estornar assim mesmo', mensagem: e.message, acao: () => estornado(m.r, { motivo: texto, confirmar: true }) });
    }
  };

  const sel = (e: React.FocusEvent<HTMLInputElement>) => e.target.select();
  const avisos = (
    <>
      {pesquisaForn && <PesquisaCatalogo tipo="fornecedores" titulo="Fornecedor da nota" onEscolher={escolherFornecedor} onFechar={() => setPesquisaForn(null)} />}
      {confirma && <ConfirmDialog titulo={confirma.titulo} mensagem={confirma.mensagem} confirmar={confirma.rotulo} tom={confirma.perigo ? 'perigo' : 'normal'} onConfirmar={confirma.acao} onCancelar={() => setConfirma(null)} />}
      {motivo && (
        <ConfirmDialog
          titulo={motivo.tipo === 'estorno' ? 'Estornar entrada' : 'Liberar divergência'}
          mensagem={motivo.mensagem}
          confirmar={motivo.tipo === 'estorno' ? 'Estornar' : 'Liberar e lançar'}
          tom={motivo.tipo === 'estorno' ? 'perigo' : 'normal'}
          onConfirmar={confirmarMotivo}
          onCancelar={() => setMotivo(null)}
        >
          <Campo rotulo={motivo.tipo === 'estorno' ? 'Motivo do estorno' : 'Motivo da liberação (fica registrado com o seu usuário)'}>
            <input autoFocus required maxLength={200} value={motivo.texto} onFocus={sel} onChange={(e) => setMotivo({ ...motivo, texto: e.target.value })} className={INPUT_CLASS} />
          </Campo>
        </ConfirmDialog>
      )}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
      {aviso && <AvisoErro tom="alerta" mensagem={aviso} onFechar={() => setAviso('')} />}
      {ok && <AvisoErro tom="sucesso" mensagem={ok} onFechar={() => setOk('')} />}
    </>
  );

  if (form) {
    const editavel = ABERTAS.includes(form.status);
    const digitada = form.origem === 'manual';
    const comLote = form.itens.some((i) => Number(i.controla_lote));
    const titulo = `Entrada ${form.numero} · ${form.modelo === NFSE ? 'NFS-e' : 'NF'} ${form.numero_nf}${form.serie ? `/${form.serie}` : ''}`;
    // Digitada: totais refeitos na hora pelos itens da tela (o servidor grava os mesmos ao salvar)
    const itensValor = digitada ? form.itens.map(comValor) : form.itens;
    const soma = (campo: keyof Item) => Math.round(itensValor.reduce((t, it) => t + Number(it[campo] || 0) * 100, 0)) / 100;
    const total = digitada ? Math.round(itensValor.reduce((t, it) => t + valorEstoque(it) * 100, 0)) / 100 : Number(form.valor_total);
    const totais = digitada
      ? { valor_produtos: soma('valor_produto'), valor_desconto: soma('valor_desconto'), valor_frete: soma('valor_frete'), valor_seguro: soma('valor_seguro'), valor_outras: soma('valor_outras'), valor_ipi: soma('valor_ipi'), valor_icms_st: soma('valor_icms_st') }
      : form;
    const servico = form.modelo === NFSE;
    // NFS-e: as parcelas pagam o total menos as retenções
    const retido = servico ? totalRetido(form) : 0;
    const aPagar = servico ? aPagarDe({ ...form, valor_total: total }) : total;
    const somaParc = somaParcelas(form.parcelas.map((p) => p.valor));
    const difParcelas = form.parcelas.length ? Math.round((aPagar - somaParc) * 100) / 100 : 0;
    // Pedidos do fornecedor com item a receber que ainda não está na nota: [número, itens, condição]
    const pedidosAbertos = Object.values(form.pedidos.reduce<Record<number, [number, number, string | null]>>((acc, p) => {
      if (p.saldo > 0 && !form.itens.some((i) => i.pedido_item_id === p.id)) (acc[p.numero] ??= [p.numero, 0, p.condicao])[1]++;
      return acc;
    }, {}));
    const novoItem = () => {
      const k = form.itens.length;
      muda('itens', [...form.itens, { ...ITEM_NOVO, item: k + 1, ...(servico && { quantidade_xml: '1' }) }]);
      // NFS-e: o serviço vai pela descrição; o produto é opcional
      if (!servico) setLinhaProduto(k);
    };
    const removerItem = (k: number) => setConfirma({
      titulo: 'Remover item', perigo: true, rotulo: 'Remover',
      mensagem: `Remover o item ${k + 1}${form.itens[k].produto_nome ? ` (${form.itens[k].produto_nome})` : ''} da nota?`,
      acao: async () => (setConfirma(null), muda('itens', form.itens.filter((_, j) => j !== k).map((it, j) => ({ ...it, item: j + 1 })))),
    });
    // Colunas da conferência, iguais na nota do XML e na digitada
    const celEstoque = (it: Item, q: number) => (
      <td className="text-right tabular-nums pt-2">
        {q > 0 && (
          <>
            <p className="font-semibold">{qtd(q)} {it.unidade_produto}</p>
            <p className="text-[11px] text-stone-500" title="Custo por unidade de estoque: produto − desconto + frete + seguro + outras + IPI + ST">
              {custoUnitario(it, q).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 6 })}
            </p>
          </>
        )}
      </td>
    );
    /** Embaixo do produto: botão de pré-cadastro (item sem produto) ou o aviso de que falta revisar o cadastro */
    const preCadastro = (it: Item, k: number) =>
      !it.produto_id ? editavel && (
        <button type="button" onClick={() => abrirPre(k)} title="O produto não existe: cadastra o básico com os dados da nota para alguém do cadastro revisar depois"
          className="flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:underline cursor-pointer">
          <Plus className="w-3 h-3" /> Pré-cadastrar produto
        </button>
      ) : Number(it.pre_cadastro) ? <p className="text-[11px] text-amber-700 dark:text-amber-400">Pré-cadastro: falta a revisão do cadastro</p> : null;
    const celPedido = (it: Item, k: number) => (
      <td>
        {it.produto_id && !editavel ? (
          // Lançada/estornada: o pedido pode já estar recebido (fora da lista dos em aberto)
          <p className="pt-1">{it.pedido_item_id ? `Pedido ${it.pedido_numero} item ${it.pedido_item}` : 'Sem pedido'}</p>
        ) : it.produto_id && (
          <>
            <select value={it.pedido_item_id} onChange={(e) => mudaItem(k, { pedido_item_id: Number(e.target.value) || '', sugerido: false })} className={INPUT_CLASS} disabled={!form.pessoa_id}>
              <option value="">— sem pedido —</option>
              {candidatos(form, it).map((p) => <option key={p.id} value={p.id}>Pedido {p.numero} item {p.item} · saldo {qtd(p.saldo)} {p.unidade}</option>)}
            </select>
            {it.sugerido && <p className="text-[11px] text-cyan-700 dark:text-cyan-400 mt-0.5">Sugerido: confirme ao salvar</p>}
          </>
        )}
      </td>
    );
    const celLote = (it: Item, k: number) => (
      <td className="space-y-1">
        {form.finalidade === 'uso_consumo' ? null : it.produto_id && !Number(it.controla_lote) ? (
          <p className="pt-1 text-stone-500" title="Produto sem controle de lote: entra no lote 0, mesmo com lote no XML">Lote 0</p>
        ) : it.lote_xml ? (
          <p className="pt-1">{it.lote_xml}{it.validade_xml ? <span className="text-stone-500"> · val. {dataBr(it.validade_xml)}</span> : ''}</p>
        ) : it.produto_id ? (
          <>
            <input value={it.lote_numero} maxLength={80} placeholder="Número do lote" onFocus={sel} onChange={(e) => mudaItem(k, { lote_numero: e.target.value })} className={INPUT_CLASS} data-obrigatorio="" />
            <DateField value={it.lote_validade} onChange={(v) => mudaItem(k, { lote_validade: v })} placeholder="Validade" />
          </>
        ) : null}
      </td>
    );
    const celConferencia = (it: Item) => (
      <td>
        <div className="flex flex-wrap gap-1">
          {(it.divergencia ?? '').split(',').filter(Boolean).map((d) => (
            <span key={d} className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">{DIVERGENCIA[d] ?? d}</span>
          ))}
        </div>
        {it.avisos.map((a, j) => <p key={j} className="text-[11px] text-amber-700 dark:text-amber-400">{a}</p>)}
        {editavel && !it.divergencia && !it.avisos.length && it.produto_id && it.id > 0 && <p className="text-[11px] text-emerald-700 dark:text-emerald-400 pt-1">Conferido</p>}
      </td>
    );
    const condicao = form.itens.map((i) => form.pedidos.find((p) => p.id === i.pedido_item_id)).find((p) => p?.prazos);
    return (
      <>
        <TelaCheia
          larga
          rodape={`${titulo} • ${SITUACAO[form.status]?.[0] ?? form.status}`}
          onVoltar={() => setForm(null)}
          rotuloVoltar="Voltar para a Lista"
          onSubmit={editavel ? () => void salvar() : undefined}
          rotuloPrincipal="Salvar conferência"
          iconePrincipal={<Save className="w-4 h-4" />}
          salvando={salvando}
          acoes={
            editavel ? (
              <button type="button" onClick={() => lancar(form)} disabled={salvando}
                title={form.finalidade === 'uso_consumo' ? 'Grava a conferência e fecha a nota de uso e consumo, sem mexer no estoque' : 'Grava a conferência e lança as quantidades no estoque, com o custo médio'}
                className="flex items-center gap-1.5 px-4 py-2.5 rounded-lg text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 transition-colors cursor-pointer disabled:opacity-40">
                <PackageCheck className="w-3.5 h-3.5" /><span>{form.finalidade === 'uso_consumo' ? 'Lançar (uso e consumo)' : 'Lançar no estoque'}</span>
              </button>
            ) : form.status === 'lancada' ? (
              <button type="button" onClick={() => estornar(form)} title="Tira do estoque o que a nota pôs e cancela as parcelas a pagar (pede o motivo)"
                className="flex items-center gap-1.5 px-4 py-2.5 rounded-lg text-xs font-semibold text-rose-600 border border-rose-300 dark:border-rose-900 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer">
                <Undo2 className="w-3.5 h-3.5" /><span>Estornar</span>
              </button>
            ) : null
          }
        >
          {!editavel && (
            <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
              {titulo} está <b>{SITUACAO[form.status]?.[0].toLowerCase()}</b>: só consulta.
              {form.motivo_estorno && <> Motivo do estorno: {form.motivo_estorno}</>}
            </div>
          )}
          <fieldset disabled={!editavel} className="space-y-5 min-w-0">
            <SecaoCrm titulo={titulo}>
              <GradeCampos>
                <Campo rotulo="Fornecedor" span={2}>
                  {digitada && editavel ? (
                    <CampoPesquisa obrigatorio texto={form.fornecedor ? `${form.fornecedor}${form.emitente_cnpj ? ` • ${docBr(form.emitente_cnpj)}` : ''}` : ''} vazio="Escolher fornecedor…" onAbrir={() => setPesquisaForn('form')} />
                  ) : form.pessoa_id ? (
                    <input disabled value={`${form.fornecedor} • ${docBr(form.emitente_cnpj)}`} className={INPUT_CLASS} />
                  ) : (
                    <div className="flex items-center gap-2">
                      <input disabled value={`${form.emitente_nome} • ${docBr(form.emitente_cnpj)}`} title="Emitente da nota, sem cadastro de fornecedor" className={INPUT_CLASS} />
                      <button type="button" onClick={fornecedor} title="Sem fornecedor, a próxima nota dele não vem com os produtos associados" className="shrink-0 flex items-center gap-1.5 h-[34px] px-3 rounded-lg text-xs font-semibold text-white bg-cyan-600 hover:bg-cyan-700 cursor-pointer">
                        <UserPlus className="w-3.5 h-3.5" /> {form.emitente_cadastrado ? 'Marcar como fornecedor' : 'Cadastrar fornecedor'}
                      </button>
                    </div>
                  )}
                </Campo>
                {digitada && editavel ? (
                  <>
                    <Campo rotulo="Modelo">
                      <select required value={form.modelo} onChange={(e) => setForm({ ...form, modelo: e.target.value, chave: e.target.value === '55' ? form.chave : '' })} className={INPUT_CLASS}>
                        {MODELOS.map(([v, r]) => <option key={v} value={v}>{r}</option>)}
                      </select>
                    </Campo>
                    <Campo rotulo="Número / série">
                      <div className="flex gap-2">
                        <NumberField required value={form.numero_nf} onChange={(v) => muda('numero_nf', v)} className={INPUT_CLASS} />
                        <input value={form.serie ?? ''} maxLength={3} placeholder="Série" onFocus={sel} onChange={(e) => muda('serie', e.target.value)} className={INPUT_CLASS + ' !w-20 shrink-0'} />
                      </div>
                    </Campo>
                    <Campo rotulo="Emissão"><DateField required value={form.data_emissao} onChange={(v) => muda('data_emissao', v)} /></Campo>
                  </>
                ) : (
                  <Campo rotulo="Emissão"><input disabled value={dataBr(form.data_emissao)} className={INPUT_CLASS} /></Campo>
                )}
                <Campo rotulo="Data de entrada">
                  <DateField required value={form.data_entrada} onChange={(v) => muda('data_entrada', v)} />
                </Campo>
                {digitada && editavel ? (
                  form.modelo === '55' && (
                    <Campo rotulo="Chave de acesso (opcional)" span={2}>
                      <input value={form.chave ?? ''} maxLength={54} inputMode="numeric" onFocus={sel} onChange={(e) => muda('chave', e.target.value.replace(/\D/g, '').slice(0, 44))} className={INPUT_CLASS + ' font-mono'} />
                    </Campo>
                  )
                ) : (
                  <>
                    {form.chave && <Campo rotulo="Chave de acesso" span={2}><input disabled value={form.chave.replace(/(\d{4})(?=\d)/g, '$1 ')} className={INPUT_CLASS + ' font-mono'} /></Campo>}
                    {digitada
                      ? <Campo rotulo="Modelo"><input disabled value={MODELOS.find(([v]) => v === form.modelo)?.[1] ?? form.modelo} className={INPUT_CLASS} /></Campo>
                      : <Campo rotulo="Natureza"><input disabled value={form.natureza ?? ''} className={INPUT_CLASS} /></Campo>}
                  </>
                )}
                <Campo rotulo="Finalidade">
                  <select required value={form.finalidade} onChange={(e) => muda('finalidade', e.target.value as Finalidade)} className={INPUT_CLASS} disabled={servico}
                    title={servico ? 'NFS-e é serviço: não entra no estoque' : 'Uso e consumo não movimenta o estoque: o lançamento só fecha a nota e associar o produto é opcional'}>
                    {Object.entries(FINALIDADES).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
                  </select>
                </Campo>
              </GradeCampos>
            </SecaoCrm>

            <SecaoCrm
              titulo="Itens"
              direita={digitada && editavel && (
                <div className="flex gap-1">
                  {pedidosAbertos.length > 0 && (
                    <button type="button" onClick={() => setTrazer(pedidosAbertos.length === 1 ? pedidosAbertos[0][0] : '')} title="Traz os itens que faltam receber de um pedido deste fornecedor" className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer">
                      <ClipboardList className="w-3.5 h-3.5" /> Do pedido
                    </button>
                  )}
                  <button type="button" onClick={novoItem} title="Inclui um item e abre a pesquisa de produto" className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer">
                    <Plus className="w-3.5 h-3.5" /> Item
                  </button>
                </div>
              )}
            >
              <fieldset disabled={!editavel} className="overflow-x-auto rounded-lg border border-stone-200 dark:border-stone-800 min-w-0">
                {digitada ? (
                  <table className="planilha w-full text-xs border-collapse min-w-[82rem]">
                    <thead className="bg-stone-50 dark:bg-stone-950 text-stone-600 dark:text-stone-300">
                      <tr className={TH}>
                        <th className="w-8 text-center">#</th>
                        <th className="min-w-64 text-left">Produto</th>
                        <th className="w-32 text-left">Unidade</th>
                        <th className="w-28 text-right">Quantidade</th>
                        <th className="w-28 text-right">Preço unit.</th>
                        {VALORES_ITEM.map(([c, r]) => <th key={c} className="w-24 text-right">{r}</th>)}
                        <th className="w-28 text-right">Valor</th>
                        <th className="w-28 text-right">Estoque</th>
                        {comLote && <th className="w-44 text-left">Lote</th>}
                        <th className="w-48 text-left">Conferência</th>
                        {editavel && <th className="w-10" />}
                      </tr>
                    </thead>
                    <tbody>
                      {itensValor.map((it, k) => {
                        const q = it.produto_id && Number(it.fator) > 0 ? quantidadeEstoque(it.quantidade_xml || 0, it.fator) : 0;
                        return (
                          <tr key={it.id || `novo-${k}`} className={TD}>
                            <td className="text-center !align-middle text-stone-500">{k + 1}</td>
                            <td className="space-y-1">
                              {servico && (
                                <input required value={it.descricao_xml} maxLength={120} placeholder="Descrição do serviço" onFocus={sel} onChange={(e) => mudaItem(k, { descricao_xml: e.target.value })} className={INPUT_CLASS} />
                              )}
                              <CampoPesquisa obrigatorio={!servico} texto={it.produto_nome ?? ''} vazio={servico ? 'Produto (opcional)…' : 'Escolher produto…'} onAbrir={() => editavel && setLinhaProduto(k)} />
                              {!servico && preCadastro(it, k)}
                              {it.produto_id && it.variantes.length > 0 && (
                                <select value={it.variante_id} onChange={(e) => mudaItem(k, { variante_id: Number(e.target.value) || '', pedido_item_id: '', sugerido: false })} className={INPUT_CLASS}>
                                  <option value="">Variação…</option>
                                  {it.variantes.map((v) => <option key={v.id} value={v.id}>{v.nome_adicional || `#${v.id}`}</option>)}
                                </select>
                              )}
                            </td>
                            <td>
                              {it.produto_id && (
                                <select value={it.embalagem_id} onChange={(e) => {
                                  const emb = it.embalagens.find((x) => x.id === Number(e.target.value));
                                  mudaItem(k, { embalagem_id: emb?.id ?? '', fator: emb ? emb.fator : 1, unidade_xml: emb?.sigla ?? it.unidade_produto ?? '' });
                                }} className={INPUT_CLASS} title={`Unidade em que a nota vem; a embalagem converte para ${it.unidade_produto}`}>
                                  <option value="">{it.unidade_produto}</option>
                                  {it.embalagens.map((x) => <option key={x.id} value={x.id}>{x.sigla} ×{qtd(x.fator)}</option>)}
                                </select>
                              )}
                            </td>
                            <td><NumberField required value={it.quantidade_xml} scale={4} onChange={(v) => mudaItem(k, { quantidade_xml: v })} className={INPUT_CLASS} /></td>
                            <td><NumberField required value={it.preco_unitario_xml} scale={2} onChange={(v) => mudaItem(k, { preco_unitario_xml: v })} className={INPUT_CLASS} /></td>
                            {VALORES_ITEM.map(([c]) => (
                              <td key={c}><NumberField value={it[c]} scale={2} onChange={(v) => mudaItem(k, { [c]: v })} className={INPUT_CLASS} /></td>
                            ))}
                            <td className="text-right tabular-nums pt-2 font-semibold">{moeda(valorEstoque(it))}</td>
                            {celEstoque(it, q)}
                            {comLote && celLote(it, k)}
                            {celConferencia(it)}
                            {editavel && (
                              <td className="text-center">
                                <button type="button" title="Remover item" onClick={() => removerItem(k)} className="p-1 rounded text-stone-400 hover:text-rose-600 cursor-pointer">
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                      {!form.itens.length && (
                        <tr><td colSpan={17} className="px-3 py-4 text-center text-stone-500">Nenhum item. Use “Item” para incluir os produtos da nota.</td></tr>
                      )}
                    </tbody>
                  </table>
                ) : (
                  <table className="planilha w-full text-xs border-collapse min-w-[60rem]">
                    <thead className="bg-stone-50 dark:bg-stone-950 text-stone-600 dark:text-stone-300">
                      <tr className={TH}>
                        <th className="w-8 text-center">#</th>
                        <th className="text-left min-w-56">Na nota</th>
                        <th className="w-64 text-left">Produto</th>
                        <th className="w-36 text-left" title="Quantas unidades de estoque vêm em 1 unidade da nota (caixa com 12 = 12)">Fator</th>
                        <th className="w-28 text-right">Estoque</th>
                        {comLote && <th className="w-44 text-left">Lote</th>}
                        <th className="w-56 text-left">Conferência</th>
                      </tr>
                    </thead>
                    <tbody>
                      {form.itens.map((it, k) => {
                        const q = it.produto_id && Number(it.fator) > 0 ? quantidadeEstoque(it.quantidade_xml, it.fator) : 0;
                        return (
                          <tr key={it.id} className={TD}>
                            <td className="text-center !align-middle text-stone-500">{it.item}</td>
                            <td>
                              <p className="font-semibold">{it.descricao_xml}</p>
                              <p className="text-[11px] text-stone-500">
                                Cód. {it.codigo_fornecedor}{it.gtin ? ` · GTIN ${it.gtin}` : ''}{it.pedido_xml ? ` · xPed ${it.pedido_xml}${it.item_pedido_xml ? `/${it.item_pedido_xml}` : ''}` : ''}
                              </p>
                              <p className="tabular-nums">{qtd(it.quantidade_xml)} {it.unidade_xml} × {Number(it.preco_unitario_xml).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })} = <b>{moeda(it.valor_produto)}</b></p>
                            </td>
                            <td className="space-y-1">
                              <CampoPesquisa obrigatorio={form.finalidade !== 'uso_consumo'} texto={it.produto_nome ?? ''} vazio={form.finalidade === 'uso_consumo' ? 'Produto (opcional)…' : 'Associar produto…'} onAbrir={() => editavel && setLinhaProduto(k)} />
                              {preCadastro(it, k)}
                              {it.produto_id && it.variantes.length > 0 && (
                                <select value={it.variante_id} onChange={(e) => mudaItem(k, { variante_id: Number(e.target.value) || '', pedido_item_id: '', sugerido: false })} className={INPUT_CLASS}>
                                  <option value="">Variação…</option>
                                  {it.variantes.map((v) => <option key={v.id} value={v.id}>{v.nome_adicional || `#${v.id}`}</option>)}
                                </select>
                              )}
                            </td>
                            <td className="space-y-1">
                              {it.produto_id && (
                                <>
                                  <select value={it.embalagem_id} onChange={(e) => {
                                    const emb = it.embalagens.find((x) => x.id === Number(e.target.value));
                                    mudaItem(k, { embalagem_id: emb?.id ?? '', fator: emb ? emb.fator : it.fator });
                                  }} className={INPUT_CLASS} title={`Quantas unidades de ${it.unidade_produto} vêm em 1 ${it.unidade_xml} da nota`}>
                                    <option value="">Fator digitado</option>
                                    {it.embalagens.map((x) => <option key={x.id} value={x.id}>{x.sigla} ×{qtd(x.fator)}</option>)}
                                  </select>
                                  {it.embalagem_id === '' && <NumberField value={it.fator} scale={4} onChange={(v) => mudaItem(k, { fator: v })} className={INPUT_CLASS} />}
                                </>
                              )}
                            </td>
                            {celEstoque(it, q)}
                            {comLote && celLote(it, k)}
                            {celConferencia(it)}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </fieldset>
              {editavel && (
                <p className="mt-2 text-[11px] text-stone-500">
                  {digitada
                    ? 'Valor = quantidade × preço − desconto + frete + IPI + ST + outras. Os avisos são refeitos ao salvar.'
                    : 'Os avisos são refeitos ao salvar. Cada produto associado vira o vínculo do fornecedor: a próxima nota dele já vem associada.'}
                </p>
              )}
              <div className="mt-3 flex flex-wrap justify-end gap-x-6 gap-y-2 text-xs">
                {([['Produtos', totais.valor_produtos], ['Descontos', totais.valor_desconto], ['Frete', totais.valor_frete], ['Seguro', totais.valor_seguro], ['Outras', totais.valor_outras], ['IPI', totais.valor_ipi], ['ICMS ST', totais.valor_icms_st]] as const)
                  .filter(([, v]) => Number(v)).map(([r, v]) => <span key={r}>{r} <b className="tabular-nums">{moeda(v)}</b></span>)}
                <span className="text-sm">Total da nota <b className="tabular-nums">{moeda(total)}</b></span>
              </div>
            </SecaoCrm>

            {servico && (
              <SecaoCrm titulo="Retenções">
                <GradeCampos>
                  {RETENCOES.map(([campo, rot]) => (
                    <Campo key={campo} rotulo={`${rot} retido`}>
                      <NumberField value={form[campo]} scale={2} onChange={(v) => muda(campo, v)} className={INPUT_CLASS} disabled={!digitada} />
                    </Campo>
                  ))}
                </GradeCampos>
                <div className="mt-3 flex flex-wrap justify-end gap-x-6 gap-y-2 text-xs">
                  <span>Total retido <b className="tabular-nums">{moeda(retido)}</b></span>
                  <span className="text-sm" title="Total da nota menos as retenções: é o que se paga ao prestador; as retenções o tomador recolhe">A pagar ao prestador <b className="tabular-nums">{moeda(aPagar)}</b></span>
                </div>
                {aPagar < 0 && <p className="mt-2 text-xs text-rose-600">As retenções passam o total da nota.</p>}
              </SecaoCrm>
            )}

            <SecaoCrm
              titulo="Parcelas"
              direita={editavel && (
                <div className="flex gap-1">
                  {condicao && (
                    <button type="button" onClick={() => muda('parcelas', gerarParcelas(condicao.prazos, aPagar, form.data_emissao, condicao.forma_pagamento || 'Boleto').map((p) => ({ ...p, documento: null })))} title={`Condição do pedido ${condicao.numero}: ${condicao.condicao}`} className="px-3 py-1.5 rounded-lg text-xs font-semibold text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer">
                      Gerar pela condição do pedido
                    </button>
                  )}
                  <button type="button" onClick={() => muda('parcelas', [...form.parcelas, { documento: null, vencimento: form.data_emissao, forma_pagamento: 'Boleto', valor: Math.max(aPagar - somaParc, 0) }])} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer">
                    <Plus className="w-3.5 h-3.5" /> Parcela
                  </button>
                </div>
              )}
            >
              {form.parcelas.length ? (
                <div className="overflow-x-auto rounded-lg border border-stone-200 dark:border-stone-800 max-w-3xl">
                  <table className="planilha w-full text-xs border-collapse">
                    <thead className="bg-stone-50 dark:bg-stone-950 text-stone-600 dark:text-stone-300">
                      <tr className={TH}>
                        <th className="w-10 text-center">#</th><th className="w-36 text-left">Duplicata</th><th className="w-40 text-center">Vencimento</th><th className="min-w-40 text-left">Forma</th><th className="w-32 text-right">Valor</th>
                        {editavel && <th className="w-10" />}
                      </tr>
                    </thead>
                    <tbody>
                      {form.parcelas.map((p, k) => (
                        <tr key={k} className={TD}>
                          <td className="text-center !align-middle text-stone-500">{k + 1}</td>
                          <td><input value={p.documento ?? ''} maxLength={60} onFocus={sel} onChange={(e) => mudaParcela(k, 'documento', e.target.value)} className={INPUT_CLASS} /></td>
                          <td><DateField required value={p.vencimento} onChange={(v) => mudaParcela(k, 'vencimento', v)} /></td>
                          <td>
                            <select value={p.forma_pagamento ?? ''} onChange={(e) => mudaParcela(k, 'forma_pagamento', e.target.value)} className={INPUT_CLASS}>
                              <option value="">—</option>
                              {FORMAS_PAGAMENTO.map((f) => <option key={f}>{f}</option>)}
                            </select>
                          </td>
                          <td><NumberField value={p.valor} scale={2} onChange={(v) => mudaParcela(k, 'valor', v)} className={INPUT_CLASS} /></td>
                          {editavel && (
                            <td className="text-center">
                              <button type="button" title="Remover parcela" onClick={() => setConfirma({ titulo: 'Remover parcela', mensagem: `Remover a parcela ${k + 1}?`, rotulo: 'Remover', perigo: true, acao: async () => (setConfirma(null), muda('parcelas', form.parcelas.filter((_, j) => j !== k))) })} className="p-1 rounded text-stone-400 hover:text-rose-600 cursor-pointer">
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-xs text-stone-500">{digitada ? 'Sem parcelas.' : 'A nota não trouxe duplicatas.'}{condicao ? ' Use “Gerar pela condição do pedido”.' : ' Use “Parcela” para incluir.'}</p>
              )}
              {difParcelas !== 0 && (
                <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">
                  As parcelas somam {moeda(somaParc)}; {difParcelas > 0 ? `faltam ${moeda(difParcelas)}` : `passam ${moeda(-difParcelas)}`} {servico ? `do valor a pagar (${moeda(aPagar)}: total menos as retenções)` : `do total da nota (${moeda(total)})`}.
                </p>
              )}
            </SecaoCrm>

            <SecaoCrm titulo="Observações">
              <GradeCampos>
                <Campo rotulo="Observações" span={4}>
                  <textarea rows={2} value={form.observacoes} onChange={(e) => muda('observacoes', e.target.value)} className={INPUT_CLASS} />
                </Campo>
              </GradeCampos>
            </SecaoCrm>
          </fieldset>
        </TelaCheia>

        {linhaProduto !== null && (
          <PesquisaCatalogo tipo="produtos" titulo={digitada ? `Produto do item ${linhaProduto + 1}` : `Associar: ${form.itens[linhaProduto].descricao_xml}`} onEscolher={(p) => escolherProduto(linhaProduto, p)} onFechar={() => setLinhaProduto(null)} />
        )}
        {pre && (
          <ConfirmDialog titulo="Pré-cadastrar produto" tom="normal" confirmar="Pré-cadastrar e associar" onConfirmar={gravarPre} onCancelar={() => setPre(null)}
            mensagem="Cadastra o básico com os dados da nota e associa ao item. O produto fica marcado para revisão: grupo tributário, preço de venda e o resto do cadastro ficam para quem cuida do cadastro de produtos.">
            <div className="space-y-3">
              <div className="grid grid-cols-[9rem_1fr] gap-2">
                <Campo rotulo="SKU">
                  <input autoFocus={!pre.sku} value={pre.sku} maxLength={60} placeholder="Automático" title="Em branco, o sistema gera SKU-000123 (123 = código do produto)" onFocus={sel} onChange={(e) => setPre({ ...pre, sku: e.target.value })} className={INPUT_CLASS} />
                </Campo>
                <Campo rotulo="Nome">
                  <input autoFocus={!!pre.sku && !pre.nome} required value={pre.nome} maxLength={200} onFocus={sel} onChange={(e) => setPre({ ...pre, nome: e.target.value })} className={INPUT_CLASS} data-obrigatorio="" />
                </Campo>
              </div>
              <div className="grid grid-cols-[9rem_1fr] gap-2">
                <Campo rotulo="Unidade">
                  <select required value={pre.unidade_id} onChange={(e) => setPre({ ...pre, unidade_id: Number(e.target.value) || '' })} className={INPUT_CLASS} title="Unidade de estoque; se a nota vem em caixa, cadastre a embalagem no estoque">
                    <option value="">Escolha…</option>
                    {unidades.map((u) => <option key={u.id} value={u.id}>{u.sigla} · {u.nome}</option>)}
                  </select>
                </Campo>
                <Campo rotulo="Código de barras (GTIN)">
                  <input value={pre.codigo_barras} inputMode="numeric" maxLength={14} placeholder="Sem GTIN" onFocus={sel} onChange={(e) => setPre({ ...pre, codigo_barras: e.target.value.replace(/\D/g, '') })} className={INPUT_CLASS} />
                </Campo>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <Campo rotulo="NCM">
                  <input value={pre.ncm} inputMode="numeric" maxLength={8} onFocus={sel} onChange={(e) => setPre({ ...pre, ncm: e.target.value.replace(/\D/g, '') })} className={INPUT_CLASS} />
                </Campo>
                <Campo rotulo="CEST">
                  <input value={pre.cest} inputMode="numeric" maxLength={7} onFocus={sel} onChange={(e) => setPre({ ...pre, cest: e.target.value.replace(/\D/g, '') })} className={INPUT_CLASS} />
                </Campo>
                <Campo rotulo="Custo">
                  <NumberField value={pre.preco_custo} scale={2} onChange={(v) => setPre({ ...pre, preco_custo: v })} className={INPUT_CLASS} />
                </Campo>
              </div>
            </div>
          </ConfirmDialog>
        )}
        {trazer !== null && (
          <ConfirmDialog titulo="Trazer itens do pedido" mensagem="Entram os itens que faltam receber, já ligados ao pedido, com a quantidade do saldo e o preço do pedido. Confira e ajuste pela nota." confirmar="Trazer" tom="normal" onConfirmar={trazerPedido} onCancelar={() => setTrazer(null)}>
            <Campo rotulo="Pedido">
              <select autoFocus required value={trazer} onChange={(e) => setTrazer(Number(e.target.value) || '')} className={INPUT_CLASS}>
                <option value="">Escolha…</option>
                {pedidosAbertos.map(([n, itens, condicao]) => (
                  <option key={n} value={n}>{`Pedido ${n} · ${itens} ${itens === 1 ? 'item' : 'itens'} a receber${condicao ? ` · ${condicao}` : ''}`}</option>
                ))}
              </select>
            </Campo>
          </ConfirmDialog>
        )}
        {avisos}
      </>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      <input ref={arquivo} type="file" accept=".xml,text/xml,application/xml" hidden onChange={escolherArquivo} />
      <ListaCrm
        className="flex-1"
        id="entradas"
        linhas={linhas}
        carregando={carregando}
        chave={(r) => r.id}
        onNovo={() => arquivo.current?.click()}
        rotuloNovo="Importar XML"
        onEditar={(r) => abrir(r.id)}
        vazio="Nenhuma entrada no período."
        barraExtra={
          <div className="flex items-center gap-2 text-xs">
            <span className="w-28 shrink-0"><DateField value={filtro.de} onChange={(v) => setFiltro({ ...filtro, de: v })} placeholder="De" /></span>
            <span className="w-28 shrink-0"><DateField value={filtro.ate} onChange={(v) => setFiltro({ ...filtro, ate: v })} placeholder="Até" /></span>
            <select value={filtro.status} onChange={(e) => setFiltro({ ...filtro, status: e.target.value })} className={INPUT_CLASS + ' !w-28 shrink-0'}>
              <option value="">Todas</option>
              {Object.entries(SITUACAO).map(([k, [r]]) => <option key={k} value={k}>{r}</option>)}
            </select>
            <button type="button" onClick={abrirSefaz} title="Notas emitidas contra o CNPJ da empresa ainda sem entrada" className="shrink-0 flex items-center gap-1.5 h-[34px] px-3 rounded-lg font-semibold text-stone-600 dark:text-stone-300 border border-stone-300 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer">
              <CloudDownload className="w-3.5 h-3.5" /> SEFAZ
            </button>
            <button type="button" onClick={() => setNova({ pessoa_id: null, fornecedor: null, modelo: '55', numero_nf: '', serie: '', data_emissao: hojeIso(), chave: '' })} title="Nota sem XML (papel, produtor ou NF-e sem o arquivo): digite o cabeçalho e os itens" className="shrink-0 flex items-center gap-1.5 h-[34px] px-3 rounded-lg font-semibold text-stone-600 dark:text-stone-300 border border-stone-300 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800 cursor-pointer">
              <Keyboard className="w-3.5 h-3.5" /> Digitar
            </button>
          </div>
        }
        colunas={[
          { key: 'numero', label: 'Número', alinhar: 'numero', largura: 80 },
          { key: 'data_entrada', label: 'Entrada', alinhar: 'centro', largura: 100, render: (r) => dataBr(r.data_entrada) },
          { key: 'numero_nf', label: 'NF', alinhar: 'numero', largura: 100, render: (r) => `${r.numero_nf}${r.serie ? `/${r.serie}` : ''}` },
          { key: 'data_emissao', label: 'Emissão', alinhar: 'centro', largura: 100, render: (r) => dataBr(r.data_emissao) },
          { key: 'fornecedor', label: 'Fornecedor', largura: 230 },
          { key: 'valor_total', label: 'Total', alinhar: 'numero', largura: 110, render: (r) => moeda(r.valor_total) },
          { key: 'divergencias', label: 'Sem produto', alinhar: 'numero', largura: 100, render: (r) => (Number(r.divergencias) ? <b className="text-rose-600">{r.divergencias}</b> : '') },
          { key: 'status', label: 'Situação', alinhar: 'centro', largura: 120, render: (r) => <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${SITUACAO[r.status]?.[1] ?? ''}`}>{SITUACAO[r.status]?.[0] ?? r.status}</span> },
          { key: 'finalidade', label: 'Finalidade', largura: 170, render: (r) => FINALIDADES[r.finalidade as Finalidade] ?? '' },
        ]}
        acoes={(r) => (
          // Posições fixas: Lançar ou Estornar (nunca juntos), Conferir/Consultar, Excluir
          <>
            {ABERTAS.includes(r.status) ? <BotaoAcao icone={PackageCheck} titulo="Lançar no estoque" descricao="Lança a conferência gravada no estoque, com o custo médio (pede confirmação)" tom="verde" onClick={() => lancar(r)} />
              : r.status === 'lancada' ? <BotaoAcao icone={Undo2} titulo="Estornar" descricao="Tira do estoque o que a nota pôs e cancela as parcelas a pagar (pede o motivo)" tom="perigo" onClick={() => estornar(r)} />
              : <Vazio icone={PackageCheck} titulo="Lançar no estoque" />}
            <BotaoAcao icone={ABERTAS.includes(r.status) ? Pencil : Eye} titulo={ABERTAS.includes(r.status) ? 'Conferir' : 'Consultar'} descricao="Abre a nota para associar os produtos e conferir" onClick={() => abrir(r.id)} />
            {ABERTAS.includes(r.status) ? <BotaoAcao icone={Trash2} titulo="Excluir" descricao="Apaga a entrada ainda não lançada (pede confirmação)" tom="perigo" onClick={() => excluir(r)} /> : <Vazio icone={Trash2} titulo="Excluir" />}
          </>
        )}
      />

      {sefaz && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-stone-950/70 backdrop-blur-xs" onClick={() => setSefaz(null)} aria-hidden="true" />
          <div role="dialog" aria-modal="true" className="relative z-10 w-full max-w-4xl max-h-[80vh] flex flex-col bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl shadow-2xl">
            <div className="flex items-center justify-between px-5 py-3 border-b border-stone-200 dark:border-stone-800">
              <h2 className="text-sm font-bold">Notas da SEFAZ sem entrada</h2>
              <button type="button" onClick={buscarSefaz} disabled={!!buscando} title="Baixa da SEFAZ as notas emitidas contra o CNPJ da empresa (usa o certificado digital)"
                className="ml-auto mr-2 flex items-center gap-1.5 h-[34px] px-3 rounded-lg text-xs font-semibold text-white bg-cyan-600 hover:bg-cyan-700 cursor-pointer disabled:opacity-50 disabled:cursor-default">
                <CloudDownload className="w-3.5 h-3.5" /> {buscando || 'Buscar na SEFAZ'}
              </button>
              <button type="button" onClick={() => setSefaz(null)} title="Fechar" className="p-1 rounded text-stone-400 hover:text-stone-700 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>
            <div className="overflow-auto p-4">
              {sefaz.length ? (
                <table className="w-full text-xs border-collapse">
                  <thead className="bg-stone-50 dark:bg-stone-950 text-stone-600 dark:text-stone-300">
                    <tr className={TH}><th className="w-24 text-center">Data</th><th className="text-left">Emitente</th><th className="w-28 text-right">Valor</th><th className="w-28 text-center">Manifestada</th><th className="w-32" /></tr>
                  </thead>
                  <tbody>
                    {sefaz.map((d) => (
                      <tr key={d.id} className={TD}>
                        <td className="text-center">{dataBr(d.data_documento)}</td>
                        <td>{d.emitente_nome}<p className="text-[10px] text-stone-500 font-mono">{d.chave}</p></td>
                        <td className="text-right tabular-nums">{moeda(d.valor)}</td>
                        <td className="text-center">{Number(d.manifestado) ? 'Sim' : 'Não'}</td>
                        <td className="text-center">
                          {Number(d.completo)
                            ? <button type="button" onClick={() => importar({ distribuicao_id: d.id })} className="px-3 py-1 rounded-lg text-xs font-semibold text-white bg-cyan-600 hover:bg-cyan-700 cursor-pointer">Dar entrada</button>
                            : <a href="/api/abrir/nfe" target="_blank" rel="noreferrer" className="text-[11px] font-semibold text-blue-600 hover:underline" title="A SEFAZ só entregou o resumo: manifeste a ciência no emissor e busque de novo para vir o XML completo">Manifestar</a>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="text-xs text-stone-500">Nenhuma nota baixada está sem entrada. Use “Buscar na SEFAZ”.</p>
              )}
            </div>
          </div>
        </div>
      )}
      {nova && (
        <ConfirmDialog titulo="Digitar nota" mensagem="Nota sem XML: informe o cabeçalho; os itens vêm na tela seguinte." confirmar="Criar entrada" tom="normal" onConfirmar={criarDigitada} onCancelar={() => setNova(null)}>
          <div className="space-y-3">
            <Campo rotulo="Fornecedor">
              <CampoPesquisa autoFocus obrigatorio texto={nova.fornecedor ?? ''} vazio="Escolher fornecedor…" onAbrir={() => setPesquisaForn('nova')} />
            </Campo>
            <Campo rotulo="Modelo">
              <select required value={nova.modelo} onChange={(e) => setNova({ ...nova, modelo: e.target.value, chave: e.target.value === nova.modelo ? nova.chave : '' })} className={INPUT_CLASS}>
                {MODELOS.map(([v, r]) => <option key={v} value={v}>{r}</option>)}
              </select>
            </Campo>
            <div className="grid grid-cols-[1fr_5rem_9rem] gap-2">
              <Campo rotulo="Número"><NumberField required value={nova.numero_nf} onChange={(v) => setNova({ ...nova, numero_nf: v })} className={INPUT_CLASS} /></Campo>
              <Campo rotulo="Série"><input value={nova.serie} maxLength={3} onFocus={sel} onChange={(e) => setNova({ ...nova, serie: e.target.value })} className={INPUT_CLASS} /></Campo>
              <Campo rotulo="Emissão"><DateField required value={nova.data_emissao} onChange={(v) => setNova({ ...nova, data_emissao: v })} /></Campo>
            </div>
            {nova.modelo === '55' && (
              <Campo rotulo="Chave de acesso (opcional)">
                <input value={nova.chave} inputMode="numeric" onFocus={sel} onChange={(e) => setNova({ ...nova, chave: e.target.value.replace(/\D/g, '').slice(0, 44) })} className={INPUT_CLASS + ' font-mono'} />
              </Campo>
            )}
            {nova.modelo === NFSE && (
              <Campo rotulo="Chave de acesso da NFS-e (opcional)">
                <input value={nova.chave} onFocus={sel} title="50 posições (a inscrição do prestador pode ter letras)"
                  onChange={(e) => setNova({ ...nova, chave: e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 50) })} className={INPUT_CLASS + ' font-mono'} />
              </Campo>
            )}
          </div>
        </ConfirmDialog>
      )}
      {avisos}
    </div>
  );
}
