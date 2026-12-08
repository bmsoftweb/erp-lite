import React, { useCallback, useEffect, useState } from 'react';
import { Bookmark, ChevronDown, ChevronRight, Pencil, Ruler, Tags, Trash2 } from 'lucide-react';
import { Abas } from '@/components/Abas';
import { useRefreshDaTela } from '@/components/LayoutApp';
import { ListaCrm, type ColunaLista } from '@/components/ListaCrm';
import { FormCrm, Campo, INPUT_CLASS } from '@/components/FormCrm';
import { BotaoAcao } from '@/components/MenuAcoes';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { AvisoErro } from '@/components/AvisoErro';
import { api } from '@/lib/api';
import { arvoreCategorias, nomeRecuado, type NaArvore } from '@/lib/categorias';

/** Categorias, marcas e unidades dos produtos: um cadastro simples por aba */

interface Registro { id?: number; nome: string; descricao?: string | null; categoria_pai?: number | null; sigla?: string; tipo?: string }

const ABAS = [
  { rota: 'categorias', rotulo: 'Categorias', um: 'categoria', icone: Tags, novo: { nome: '', descricao: '', categoria_pai: null } },
  { rota: 'marcas', rotulo: 'Marcas', um: 'marca', icone: Bookmark, novo: { nome: '' } },
  { rota: 'unidades', rotulo: 'Unidades', um: 'unidade', icone: Ruler, novo: { sigla: '', nome: '', tipo: 'unidade' } },
] as const;
type Aba = (typeof ABAS)[number];

const TIPOS: Record<string, string> = { unidade: 'Unidade', peso: 'Peso', volume: 'Volume', comprimento: 'Comprimento', area: 'Área' };
const sel = (e: React.FocusEvent<HTMLInputElement>) => e.target.select();

const Cadastro: React.FC<{ aba: Aba }> = ({ aba }) => {
  const { rota, um } = aba;
  const [linhas, setLinhas] = useState<Registro[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [form, setForm] = useState<Registro | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [excluir, setExcluir] = useState<Registro | null>(null);
  const [erro, setErro] = useState('');
  /** Categorias com as subcategorias à mostra */
  const [abertas, setAbertas] = useState<Set<number>>(new Set());

  const carregar = useCallback(async () => {
    try {
      setLinhas(await api<Registro[]>(`/api/${rota}`));
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }, [rota]);
  useEffect(() => void carregar(), [carregar]);
  useRefreshDaTela(carregar);

  const muda = (p: Partial<Registro>) => setForm((f) => f && { ...f, ...p });
  // Pai já excluído não está nas opções: abre como "Nenhuma", que é o que o grid mostra
  const abrir = (r: Registro) => (setErro(''), setForm({ ...r, categoria_pai: linhas.some((l) => l.id === r.categoria_pai) ? r.categoria_pai : null }));
  const emArvore = rota === 'categorias';
  const arvore = emArvore ? arvoreCategorias(linhas) : [];

  const alternar = (id: number) =>
    setAbertas((a) => {
      const n = new Set(a);
      if (!n.delete(id)) n.add(id);
      return n;
    });

  /** Nome com o recuo do nível, a seta que abre as subcategorias e quantas são */
  const celulaArvore = (r: NaArvore<Registro>) => {
    const aberta = abertas.has(r.id!);
    return (
      <div className="flex items-center gap-2" style={{ paddingLeft: r.caminho.length * 28 }}>
        {r.filhas ? (
          <button type="button" aria-expanded={aberta} title={aberta ? 'Recolher' : 'Mostrar as subcategorias'} onClick={(e) => (e.stopPropagation(), alternar(r.id!))} onDoubleClick={(e) => e.stopPropagation()} className="p-0.5 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded cursor-pointer">
            {aberta ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
        ) : (
          <div className="w-[18px]" />
        )}
        <span className={r.caminho.length ? 'text-stone-500 dark:text-stone-400' : 'font-semibold'}>{r.nome}</span>
        {r.filhas > 0 && !aberta && <span className="px-1.5 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 text-[9px] font-bold">{r.filhas}</span>}
      </div>
    );
  };

  const salvar = async () => {
    if (!form) return;
    setSalvando(true);
    setErro('');
    try {
      await api(form.id ? `/api/${rota}/${form.id}` : `/api/${rota}`, form.id ? 'PUT' : 'POST', form);
      // A subcategoria gravada fica à mostra
      const pai = arvore.find((c) => c.id === form.categoria_pai);
      if (pai) setAbertas((a) => new Set([...a, ...pai.caminho, pai.id!]));
      setForm(null);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  };

  const colunas: ColunaLista<Registro>[] = [
    ...(rota === 'unidades' ? [{ key: 'sigla', label: 'Sigla', largura: 80 }] : []),
    { key: 'nome', label: 'Nome', largura: emArvore ? 360 : 260, ...(emArvore && { render: (r: Registro) => celulaArvore(r as NaArvore<Registro>) }) },
    ...(emArvore ? [{ key: 'descricao', label: 'Descrição', largura: 300 }] : []),
    ...(rota === 'unidades' ? [{ key: 'tipo', label: 'Tipo', largura: 120, render: (r: Registro) => TIPOS[r.tipo ?? ''] ?? r.tipo }] : []),
  ];

  return (
    <>
      {form ? (
        <FormCrm id={rota} onSubmit={(e) => (e.preventDefault(), salvar())} onCancel={() => setForm(null)} saving={salvando} rodape={form.id ? `Registro #${form.id}` : 'Inclusão'}>
          {rota === 'unidades' && (
            <Campo rotulo="Sigla" dica="Como sai na nota: UN, KG, CX, M…">
              <input autoFocus required maxLength={6} value={form.sigla} onFocus={sel} onChange={(e) => muda({ sigla: e.target.value.toUpperCase() })} className={INPUT_CLASS} />
            </Campo>
          )}
          <Campo rotulo="Nome" span={2}>
            <input autoFocus={rota !== 'unidades'} required maxLength={rota === 'categorias' ? 120 : rota === 'marcas' ? 50 : 60} value={form.nome} onFocus={sel} onChange={(e) => muda({ nome: e.target.value })} className={INPUT_CLASS} />
          </Campo>
          {rota === 'unidades' && (
            <Campo rotulo="Tipo">
              <select required value={form.tipo} onChange={(e) => muda({ tipo: e.target.value })} className={INPUT_CLASS}>
                {Object.entries(TIPOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Campo>
          )}
          {emArvore && (
            <Campo rotulo="Dentro de" dica="Para uma subcategoria, escolha a categoria que a contém, em qualquer nível">
              <select value={form.categoria_pai ?? ''} onChange={(e) => muda({ categoria_pai: Number(e.target.value) || null })} className={INPUT_CLASS}>
                <option value="">Nenhuma</option>
                {arvore.filter((c) => c.id !== form.id && !c.caminho.includes(form.id ?? 0)).map((c) => <option key={c.id} value={c.id}>{nomeRecuado(c)}</option>)}
              </select>
            </Campo>
          )}
          {emArvore && (
            <Campo rotulo="Descrição" span={4}>
              <textarea rows={2} maxLength={1000} value={form.descricao ?? ''} onChange={(e) => muda({ descricao: e.target.value })} className={INPUT_CLASS} />
            </Campo>
          )}
        </FormCrm>
      ) : (
        <ListaCrm
          className="flex-1"
          id={rota}
          linhas={emArvore ? arvore.filter((c) => c.caminho.every((id) => abertas.has(id))) : linhas}
          ordenavel={!emArvore}
          buscar={!emArvore}
          paginar={!emArvore}
          carregando={carregando}
          chave={(r) => r.id!}
          onNovo={() => abrir({ ...aba.novo })}
          onEditar={abrir}
          vazio={`Nenhuma ${um} cadastrada.`}
          colunas={colunas}
          acoes={(r) => (
            <>
              <BotaoAcao icone={Pencil} titulo="Editar" descricao={`Abre a ${um} para edição`} onClick={() => abrir(r)} />
              <BotaoAcao icone={Trash2} titulo="Excluir" descricao={`Exclui a ${um} (pede confirmação)`} tom="perigo" onClick={() => setExcluir(r)} />
            </>
          )}
        />
      )}
      {excluir && (
        <ConfirmDialog
          titulo={`Excluir ${um}`}
          mensagem={`Excluir “${excluir.nome}”? Se algum produto usar, a exclusão é recusada.`}
          confirmar="Excluir"
          tom="perigo"
          onConfirmar={async () => {
            await api(`/api/${rota}/${excluir.id}`, 'DELETE');
            setExcluir(null);
            await carregar();
          }}
          onCancelar={() => setExcluir(null)}
        />
      )}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </>
  );
};

export default function CategoriasPage() {
  const [aba, setAba] = useState<Aba>(ABAS[0]);
  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      <Abas abas={ABAS.map((a) => ({ ...a, id: a.rota }))} ativa={aba.rota} onAtivar={(id) => setAba(ABAS.find((a) => a.rota === id)!)} />
      <Cadastro key={aba.rota} aba={aba} />
    </div>
  );
}
