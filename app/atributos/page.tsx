import React, { useCallback, useEffect, useState } from 'react';
import { Pencil, Plus, Save, Trash2, X } from 'lucide-react';
import { useRefreshDaTela } from '@/components/LayoutApp';
import { ListaCrm } from '@/components/ListaCrm';
import { TelaCheia, SecaoCrm, GradeCampos, Campo, INPUT_CLASS } from '@/components/FormCrm';
import { BotaoAcao } from '@/components/MenuAcoes';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { AvisoErro } from '@/components/AvisoErro';
import { api } from '@/lib/api';

/** Atributos das variações (cor, tamanho…), cada um com a lista de valores */

export interface Valor { id?: number | null; valor: string; codigo_hex: string | null }
export interface Atributo { id: number; nome: string; valores: Valor[] }
interface Form { id?: number; nome: string; valores: Valor[] }

const sel = (e: React.FocusEvent<HTMLInputElement>) => e.target.select();

export default function AtributosPage() {
  const [linhas, setLinhas] = useState<Atributo[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [form, setForm] = useState<Form | null>(null);
  const [novoValor, setNovoValor] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [excluir, setExcluir] = useState<Atributo | null>(null);
  const [remover, setRemover] = useState<number | null>(null);
  const [erro, setErro] = useState('');

  const carregar = useCallback(async () => {
    try {
      setLinhas(await api<Atributo[]>('/api/atributos'));
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }, []);
  useEffect(() => void carregar(), [carregar]);
  useRefreshDaTela(carregar);

  const abrir = (f: Form) => (setErro(''), setNovoValor(''), setForm({ ...f, valores: f.valores.map((v) => ({ ...v })) }));
  const mudaValor = (i: number, p: Partial<Valor>) => setForm((f) => f && { ...f, valores: f.valores.map((v, j) => (j === i ? { ...v, ...p } : v)) });

  /** Aceita vários de uma vez, separados por vírgula: P, M, G */
  const comNovos = (f: Form): Form => {
    const tem = new Set(f.valores.map((v) => v.valor.trim().toLowerCase()));
    const novos = novoValor.split(/[,;]/).map((x) => x.trim()).filter((x) => x && !tem.has(x.toLowerCase()) && !!tem.add(x.toLowerCase()));
    return { ...f, valores: [...f.valores, ...novos.map((valor) => ({ valor, codigo_hex: null }))] };
  };
  const adicionar = () => {
    setForm((f) => f && comNovos(f));
    setNovoValor('');
  };

  const salvar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setSalvando(true);
    setErro('');
    try {
      await api(form.id ? `/api/atributos/${form.id}` : '/api/atributos', form.id ? 'PUT' : 'POST', comNovos(form)); // o que ficou digitado também vai
      setForm(null);
      await carregar();
    } catch (x) {
      setErro((x as Error).message);
    } finally {
      setSalvando(false);
    }
  };

  const aviso = erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />;

  if (form)
    return (
      <>
        <TelaCheia rodape={form.id ? `Atributo #${form.id}` : 'Inclusão'} onVoltar={() => setForm(null)} rotuloVoltar="Cancelar" onSubmit={salvar} rotuloPrincipal="Salvar" iconePrincipal={<Save className="w-4 h-4" />} salvando={salvando}>
          <SecaoCrm titulo="Atributo">
            <GradeCampos>
              <Campo rotulo="Nome" span={2} dica="Ex.: Cor, Tamanho, Voltagem">
                <input autoFocus required maxLength={60} value={form.nome} onFocus={sel} onChange={(e) => setForm({ ...form, nome: e.target.value })} className={INPUT_CLASS} />
              </Campo>
              <Campo rotulo="Adicionar valores" span={2} dica="Vários de uma vez, separados por vírgula: P, M, G">
                <div className="flex gap-2">
                  <input
                    value={novoValor}
                    onFocus={sel}
                    onChange={(e) => setNovoValor(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && novoValor.trim() && (e.preventDefault(), adicionar())}
                    className={INPUT_CLASS}
                  />
                  <button type="button" onClick={adicionar} disabled={!novoValor.trim()} className="inline-flex shrink-0 items-center gap-1.5 h-[34px] px-3 rounded-md text-xs font-medium text-stone-600 dark:text-stone-300 border border-stone-300 dark:border-stone-700 cursor-pointer hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-50 disabled:cursor-not-allowed">
                    <Plus className="w-3.5 h-3.5" /> Adicionar
                  </button>
                </div>
              </Campo>
            </GradeCampos>
          </SecaoCrm>
          <SecaoCrm titulo={`Valores (${form.valores.length})`}>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {form.valores.map((v, i) => (
                <div key={v.id ?? `n${i}`} className="flex items-center gap-1.5">
                  <label title="Cor do valor" data-dica-desc="Opcional: clique para escolher" className="relative w-[34px] h-[34px] shrink-0 rounded-md border border-stone-300 dark:border-stone-700 cursor-pointer" style={{ background: v.codigo_hex ?? 'transparent' }}>
                    <input type="color" aria-label={`Cor de ${v.valor}`} value={v.codigo_hex ?? '#ffffff'} onChange={(e) => mudaValor(i, { codigo_hex: e.target.value })} className="absolute inset-0 w-full h-full opacity-0 cursor-pointer" />
                  </label>
                  <input required maxLength={100} aria-label="Valor" value={v.valor} onFocus={sel} onChange={(e) => mudaValor(i, { valor: e.target.value })} className={INPUT_CLASS} />
                  <button type="button" title="Remover o valor" onClick={() => setRemover(i)} className="p-1 text-stone-400 hover:text-rose-600 cursor-pointer">
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
            {!form.valores.length && <p className="text-xs text-stone-500">Nenhum valor ainda.</p>}
          </SecaoCrm>
        </TelaCheia>
        {remover !== null && (
          <ConfirmDialog
            titulo="Remover valor"
            mensagem={`Remover “${form.valores[remover]?.valor}”? Só vale depois de salvar, e é recusado se alguma variação usar.`}
            confirmar="Remover"
            tom="perigo"
            onConfirmar={() => {
              setForm({ ...form, valores: form.valores.filter((_, i) => i !== remover) });
              setRemover(null);
            }}
            onCancelar={() => setRemover(null)}
          />
        )}
        {aviso}
      </>
    );

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      <ListaCrm
        className="flex-1"
        id="atributos"
        linhas={linhas}
        carregando={carregando}
        chave={(r) => r.id}
        onNovo={() => abrir({ nome: '', valores: [] })}
        onEditar={abrir}
        vazio="Nenhum atributo cadastrado. Comece por Cor e Tamanho."
        colunas={[
          { key: 'nome', label: 'Nome', largura: 200 },
          { key: 'valores', label: 'Valores', largura: 520, render: (r) => r.valores.map((v) => v.valor).join(', ') },
        ]}
        acoes={(r) => (
          <>
            <BotaoAcao icone={Pencil} titulo="Editar" descricao="Abre o atributo e os valores" onClick={() => abrir(r)} />
            <BotaoAcao icone={Trash2} titulo="Excluir" descricao="Exclui o atributo (pede confirmação)" tom="perigo" onClick={() => setExcluir(r)} />
          </>
        )}
      />
      {excluir && (
        <ConfirmDialog
          titulo="Excluir atributo"
          mensagem={`Excluir “${excluir.nome}” e os valores? Se algum produto usar, a exclusão é recusada.`}
          confirmar="Excluir"
          tom="perigo"
          onConfirmar={async () => {
            await api(`/api/atributos/${excluir.id}`, 'DELETE');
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
