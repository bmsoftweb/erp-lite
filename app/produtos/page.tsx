import React, { useCallback, useEffect, useState } from 'react';
import { Boxes, FileText, ImageIcon, Layers, Pencil, Save, Trash2 } from 'lucide-react';
import Link from '@/lib/link';
import { useRefreshDaTela } from '@/components/LayoutApp';
import { ListaCrm } from '@/components/ListaCrm';
import { TelaCheia, SecaoCrm, GradeCampos, Campo, INPUT_CLASS } from '@/components/FormCrm';
import { BotaoAcao, SeparadorAcoes, Vazio } from '@/components/MenuAcoes';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { AvisoErro } from '@/components/AvisoErro';
import { NumberField } from '@/components/NumberField';
import { Toggle } from '@/components/Toggle';
import { ComboTabela } from '@/components/ComboTabela';
import { DadosFiscaisProduto } from '@/components/DadosFiscaisProduto';
import { EstoqueProduto } from '@/components/EstoqueProduto';
import { ImagensProduto } from '@/components/ImagensProduto';
import { api, moeda, qtd } from '@/lib/api';
import { arvoreCategorias, type NaArvore } from '@/lib/categorias';
import { SelectCategoria } from '@/components/SelectCategoria';
import { useGrupoPaf } from '@/lib/paf';
import { Variacoes } from './Variacoes';

/**
 * Produtos e serviços. A gravação, os dados fiscais e as imagens são do Pro (server/produtos.ts e componentes
 * sincronizados); próprios do Lite são este formulário e a grade de variações. Na inclusão o formulário pede também a
 * classificação fiscal; depois ela muda em "Dados fiscais".
 */

interface Produto {
  id: number;
  sku: string;
  nome: string;
  descricao: string | null;
  tipo_produto: string;
  categoria_id: number | null;
  marca_id: number | null;
  unidade_id: number;
  codigo_barras: string | null;
  preco_custo: string | number;
  preco_venda: string | number;
  peso_kg: string | number | null;
  controla_lote: number;
  servico: number;
  ativo: number;
  categoria_nome: string | null;
  marca_nome: string | null;
  variantes_count: number;
  atributos_vinculados: string | null;
  estoque: string | number;
  imagem_principal?: string | null;
}
type Form = Record<string, any> & { id?: number; tipo_produto: string };
interface Opcao { id: number; nome: string; sigla?: string; categoria_pai?: number | null }
interface Apoio { categorias: NaArvore<Opcao>[]; marcas: Opcao[]; unidades: Opcao[]; grupos: { id: number; descricao: string }[] }
type Tela = { qual: 'variacoes' | 'fiscal' | 'estoque' | 'imagens'; produto: Pick<Produto, 'id' | 'nome' | 'sku'> };

const comVariacao = (tipo: string) => tipo.startsWith('variacao');
const sel = (e: React.FocusEvent<HTMLInputElement>) => e.target.select();
const so = (v: string, max: number) => v.replace(/\D/g, '').slice(0, max);
const NOVO: Form = {
  sku: '', nome: '', descricao: '', tipo_produto: 'simples', categoria_id: null, marca_id: null, unidade_id: '', codigo_barras: '', preco_custo: '', preco_venda: '', peso_kg: '',
  controla_lote: 0, ativo: 1, atributos_selecionados: [],
  servico: 0, grupo_tributario_id: '', ncm: null, cest: null, iat: 'A', ippt: 'T', sem_gtin: false, cserv_nacional: null, cserv_municipal: '', cnbs: null, aliquota_iss: '', iss_retido: 0,
};

export default function ProdutosPage() {
  const paf = useGrupoPaf();
  const [linhas, setLinhas] = useState<Produto[]>([]);
  const [apoio, setApoio] = useState<Apoio | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [form, setForm] = useState<Form | null>(null);
  const [tela, setTela] = useState<Tela | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [excluir, setExcluir] = useState<Produto | null>(null);
  const [erro, setErro] = useState('');

  const carregar = useCallback(async () => {
    try {
      const [produtos, categorias, marcas, unidades, grupos] = await Promise.all([
        api<Produto[]>('/api/produtos'),
        api<Opcao[]>('/api/categorias'),
        api<Opcao[]>('/api/marcas'),
        api<Opcao[]>('/api/unidades'),
        api<Apoio['grupos']>('/api/fiscal?tipo=grupos'),
      ]);
      setLinhas(produtos);
      setApoio({ categorias: arvoreCategorias(categorias), marcas, unidades, grupos });
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }, []);
  useEffect(() => void carregar(), [carregar]);
  useRefreshDaTela(carregar);

  const muda = (p: Partial<Form>) => setForm((f) => f && ({ ...f, ...p } as Form));
  const novo = () => {
    setErro('');
    setForm({ ...NOVO, unidade_id: apoio?.unidades.find((u) => u.sigla === 'UN')?.id ?? '' });
  };
  const abrir = (p: Produto) => {
    setErro('');
    // "servico" fica fora: a troca entre mercadoria e serviço é nos Dados fiscais, que pedem o que falta
    setForm({
      id: p.id, sku: p.sku, nome: p.nome, descricao: p.descricao ?? '', tipo_produto: p.tipo_produto, categoria_id: p.categoria_id || null, marca_id: p.marca_id || null, unidade_id: p.unidade_id,
      codigo_barras: p.codigo_barras ?? '', preco_custo: p.preco_custo, preco_venda: p.preco_venda, peso_kg: Number(p.peso_kg) ? p.peso_kg : '', controla_lote: p.controla_lote, ativo: p.ativo,
      atributos_selecionados: String(p.atributos_vinculados ?? '').split(',').filter(Boolean).map(Number),
    });
  };
  const fecharTela = () => {
    setTela(null);
    void carregar();
  };

  const salvar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setSalvando(true);
    setErro('');
    try {
      const corpo = { ...form, preco_custo: Number(form.preco_custo) || 0, preco_venda: Number(form.preco_venda) || 0 };
      const r = await api<{ id: number; sku: string }>(form.id ? `/api/produtos/${form.id}` : '/api/produtos', form.id ? 'PATCH' : 'POST', corpo);
      const ligou = comVariacao(form.tipo_produto) && !linhas.some((l) => l.id === form.id && comVariacao(l.tipo_produto));
      setForm(null);
      // Passou a ter variações: já abre a grade para montá-las
      if (ligou) setTela({ qual: 'variacoes', produto: { id: Number(r.id), nome: form.nome, sku: r.sku } });
      await carregar();
    } catch (x) {
      setErro((x as Error).message);
    } finally {
      setSalvando(false);
    }
  };

  if (tela) {
    const { id } = tela.produto;
    if (tela.qual === 'variacoes') return <Variacoes produtoId={id} onVoltar={fecharTela} />;
    if (tela.qual === 'fiscal') return <DadosFiscaisProduto produtoId={id} onVoltar={fecharTela} />;
    if (tela.qual === 'estoque') return <EstoqueProduto produtoId={id} onVoltar={fecharTela} />;
    return <ImagensProduto produto={tela.produto} onVoltar={fecharTela} />;
  }

  const aviso = erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />;

  if (form) {
    const varia = comVariacao(form.tipo_produto);
    const servico = !!Number(form.id ? linhas.find((l) => l.id === form.id)?.servico : form.servico);
    const original = linhas.find((l) => l.id === form.id)?.tipo_produto;
    const lista = (campo: string, itens: Opcao[]) => (
      <select value={form[campo] ?? ''} onChange={(e) => muda({ [campo]: Number(e.target.value) || null })} className={INPUT_CLASS}>
        <option value="">—</option>
        {itens.map((i) => <option key={i.id} value={i.id}>{i.nome}</option>)}
      </select>
    );
    return (
      <>
        <TelaCheia rodape={form.id ? `Produto #${form.id}` : 'Inclusão'} onVoltar={() => setForm(null)} rotuloVoltar="Cancelar" onSubmit={salvar} rotuloPrincipal="Salvar" iconePrincipal={<Save className="w-4 h-4" />} salvando={salvando}>
          <SecaoCrm titulo="Identificação">
            <GradeCampos>
              <Campo rotulo="Nome" span={2}>
                <input autoFocus={!form.id} required maxLength={200} value={form.nome} onFocus={sel} onChange={(e) => muda({ nome: e.target.value })} className={INPUT_CLASS} />
              </Campo>
              <Campo rotulo="SKU" dica="Código próprio do produto">
                <input maxLength={60} placeholder="Automático" value={form.sku} onFocus={sel} onChange={(e) => muda({ sku: e.target.value })} className={INPUT_CLASS} />
              </Campo>
              <Campo rotulo="Unidade">
                <select required value={form.unidade_id} onChange={(e) => muda({ unidade_id: Number(e.target.value) || '' })} className={INPUT_CLASS}>
                  <option value="">Selecione…</option>
                  {apoio?.unidades.map((u) => <option key={u.id} value={u.id}>{u.sigla} - {u.nome}</option>)}
                </select>
              </Campo>
              {!form.id && (
                <Campo rotulo="É serviço" dica="Serviço não tem estoque e sai na NFS-e">
                  <Toggle checked={servico} onChange={(v) => muda({ servico: v ? 1 : 0, ...(v ? { tipo_produto: 'simples' } : {}) })} />
                </Campo>
              )}
              {!servico && form.tipo_produto !== 'composto' && (
                <Campo rotulo="Tem variações" dica="Cor, tamanho… Cada variação tem o seu estoque e código de barras">
                  <Toggle checked={varia} onChange={(v) => muda({ tipo_produto: v ? (original && comVariacao(original) ? original : 'variacao_atributo') : 'simples', ...(v ? { codigo_barras: '' } : {}) })} />
                </Campo>
              )}
              {!varia && !servico && (
                <Campo rotulo="Código de barras" dica="GTIN/EAN da embalagem">
                  <input inputMode="numeric" maxLength={14} value={form.codigo_barras} onFocus={sel} onChange={(e) => muda({ codigo_barras: so(e.target.value, 14) })} className={`${INPUT_CLASS} font-mono`} />
                </Campo>
              )}
              {!form.id && paf && !varia && !servico && (
                <Campo rotulo="Sem código de barras" dica='A nota sai "SEM GTIN"'>
                  <Toggle checked={form.sem_gtin} onChange={(v) => muda({ sem_gtin: v })} />
                </Campo>
              )}
              <Campo rotulo="Categoria" span={2}><SelectCategoria arvore={apoio?.categorias ?? []} value={form.categoria_id} onChange={(v) => muda({ categoria_id: v })} /></Campo>
              <Campo rotulo="Marca">{lista('marca_id', apoio?.marcas ?? [])}</Campo>
              <Campo rotulo="Descrição" span={4}>
                <textarea rows={2} value={form.descricao} onChange={(e) => muda({ descricao: e.target.value })} className={INPUT_CLASS} />
              </Campo>
            </GradeCampos>
          </SecaoCrm>

          <SecaoCrm titulo="Preço">
            <GradeCampos>
              <Campo rotulo="Preço de venda" dica={varia ? 'Vale para as variações sem preço próprio' : undefined}>
                <NumberField required={paf} scale={2} value={form.preco_venda} onChange={(v) => muda({ preco_venda: v })} className={INPUT_CLASS} />
              </Campo>
              <Campo rotulo="Preço de custo" dica={servico ? undefined : 'Ponto de partida; depois da primeira entrada, vale o custo médio do estoque'}>
                <NumberField scale={2} value={form.preco_custo} onChange={(v) => muda({ preco_custo: v })} className={INPUT_CLASS} />
              </Campo>
              {!servico && (
                <Campo rotulo="Peso (kg)">
                  <NumberField scale={3} value={form.peso_kg} onChange={(v) => muda({ peso_kg: v })} className={INPUT_CLASS} />
                </Campo>
              )}
            </GradeCampos>
          </SecaoCrm>

          {!form.id && (
            <SecaoCrm titulo="Fiscal">
              {apoio && !apoio.grupos.length && (
                <p className="mb-3 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                  Nenhum grupo tributário cadastrado. Crie os grupos padrão em <Link href="/grupos-tributarios" className="font-semibold underline">Fiscal › Grupos tributários</Link> antes de incluir produtos.
                </p>
              )}
              <GradeCampos>
                <Campo rotulo="Grupo tributário" span={2} dica="CFOP, ICMS, PIS, COFINS e IBS/CBS vêm dele">
                  <select required value={form.grupo_tributario_id} onChange={(e) => muda({ grupo_tributario_id: e.target.value })} className={INPUT_CLASS}>
                    <option value="">Selecione…</option>
                    {apoio?.grupos.map((g) => <option key={g.id} value={g.id}>{g.descricao}</option>)}
                  </select>
                </Campo>
                {servico ? (
                  <>
                    <Campo rotulo="Código do serviço (LC 116)" span={2} dica="Digite o código ou parte da descrição">
                      <ComboTabela tabela="servico" required value={form.cserv_nacional} onChange={(v) => muda({ cserv_nacional: v, cnbs: null })} />
                    </Campo>
                    <Campo rotulo="Código municipal" dica="3 dígitos; 000 = sem código municipal">
                      <input inputMode="numeric" maxLength={3} placeholder="000" value={form.cserv_municipal} onFocus={sel} onChange={(e) => muda({ cserv_municipal: so(e.target.value, 3) })} className={`${INPUT_CLASS} font-mono`} />
                    </Campo>
                    <Campo rotulo="NBS">
                      <ComboTabela tabela="nbs" value={form.cnbs} onChange={(v) => muda({ cnbs: v })} extra={form.cserv_nacional ? { item: form.cserv_nacional.slice(0, 4) } : undefined} sugerirAoAbrir />
                    </Campo>
                    <Campo rotulo="Alíquota do ISS (%)" dica="Em branco, vale a do município">
                      <NumberField scale={2} value={form.aliquota_iss} onChange={(v) => muda({ aliquota_iss: v })} className={INPUT_CLASS} />
                    </Campo>
                    <Campo rotulo="ISS retido" dica="Ligado quando o cliente retém o ISS">
                      <Toggle checked={!!form.iss_retido} onChange={(v) => muda({ iss_retido: v ? 1 : 0 })} />
                    </Campo>
                  </>
                ) : (
                  <>
                    <Campo rotulo="NCM" span={2} dica="Digite o código ou parte da descrição">
                      <ComboTabela tabela="ncm" required value={form.ncm} onChange={(v) => muda({ ncm: v })} />
                    </Campo>
                    <Campo rotulo="CEST" span={2} dica={paf ? 'Obrigatório na mercadoria (PAF-NFC-e)' : 'Só com substituição tributária'}>
                      <ComboTabela tabela="cest" required={paf} value={form.cest} onChange={(v) => muda({ cest: v })} extra={form.ncm ? { ncm: form.ncm } : undefined} sugerirAoAbrir={!!form.ncm} />
                    </Campo>
                    {paf && (
                      <Campo rotulo="Cálculo do item (IAT)">
                        <select value={form.iat} onChange={(e) => muda({ iat: e.target.value })} className={INPUT_CLASS}>
                          <option value="A">Arredondamento</option>
                          <option value="T">Truncamento</option>
                        </select>
                      </Campo>
                    )}
                    {paf && (
                      <Campo rotulo="Produção (IPPT)">
                        <select value={form.ippt} onChange={(e) => muda({ ippt: e.target.value })} className={INPUT_CLASS}>
                          <option value="T">De terceiros</option>
                          <option value="P">Própria</option>
                        </select>
                      </Campo>
                    )}
                  </>
                )}
              </GradeCampos>
            </SecaoCrm>
          )}
        </TelaCheia>
        {aviso}
      </>
    );
  }

  const ir = (qual: Tela['qual'], p: Produto) => setTela({ qual, produto: p });
  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      <ListaCrm
        className="flex-1"
        id="produtos"
        linhas={linhas}
        carregando={carregando}
        chave={(r) => r.id}
        onNovo={novo}
        onEditar={abrir}
        vazio="Nenhum produto cadastrado."
        colunas={[
          { key: 'sku', label: 'SKU', largura: 120 },
          { key: 'nome', label: 'Nome', largura: 300 },
          { key: 'tipo_produto', label: 'Tipo', largura: 120, render: (r) => (Number(r.servico) ? 'Serviço' : r.tipo_produto === 'composto' ? 'Composto' : comVariacao(r.tipo_produto) ? `${r.variantes_count} variação(ões)` : 'Produto') },
          { key: 'categoria_nome', label: 'Categoria', largura: 150 },
          { key: 'marca_nome', label: 'Marca', largura: 130 },
          { key: 'codigo_barras', label: 'Código de barras', largura: 130 },
          { key: 'preco_venda', label: 'Preço', alinhar: 'numero', largura: 100, render: (r) => moeda(r.preco_venda) },
          { key: 'estoque', label: 'Estoque', alinhar: 'numero', largura: 90, render: (r) => (Number(r.servico) ? '' : qtd(r.estoque)) },
        ]}
        acoesEmMenu
        acoes={(r) => (
          <>
            {comVariacao(r.tipo_produto) ? <BotaoAcao icone={Layers} titulo="Variações" descricao="Cores, tamanhos, preços e códigos de barras" onClick={() => ir('variacoes', r)} /> : <Vazio icone={Layers} titulo="Variações" />}
            {Number(r.servico) ? <Vazio icone={Boxes} titulo="Estoque" /> : <BotaoAcao icone={Boxes} titulo="Estoque" descricao="Saldo atual do produto" onClick={() => ir('estoque', r)} />}
            <BotaoAcao icone={FileText} titulo="Dados fiscais" rotulo="Fiscal" descricao="NCM, CEST, grupo tributário e serviço" onClick={() => ir('fiscal', r)} />
            <BotaoAcao icone={ImageIcon} titulo="Imagens" descricao="Fotos do produto e das variações" onClick={() => ir('imagens', r)} />
            <SeparadorAcoes />
            <BotaoAcao icone={Pencil} titulo="Editar" descricao="Abre o produto para edição" onClick={() => abrir(r)} />
            <BotaoAcao icone={Trash2} titulo="Excluir" descricao="Tira o produto do cadastro (pede confirmação)" tom="perigo" onClick={() => setExcluir(r)} />
          </>
        )}
      />
      {excluir && (
        <ConfirmDialog
          titulo="Excluir produto"
          mensagem={`Excluir “${excluir.nome}”? Ele some do cadastro e das pesquisas${Number(excluir.estoque) ? `, mesmo com ${qtd(excluir.estoque)} em estoque` : ''}; o que já foi lançado continua com ele.`}
          confirmar="Excluir"
          tom="perigo"
          onConfirmar={async () => {
            await api(`/api/produtos/${excluir.id}`, 'DELETE');
            setExcluir(null);
            await carregar();
          }}
          onCancelar={() => setExcluir(null)}
        />
      )}
      {aviso}
    </div>
  );
}
