import React, { useCallback, useEffect, useState } from 'react';
import { Bookmark, Pencil, Ruler, Tags, Trash2 } from 'lucide-react';
import { Abas } from '@/components/Abas';
import { useRefreshDaTela } from '@/components/LayoutApp';
import { ListaCrm, type ColunaLista } from '@/components/ListaCrm';
import { FormCrm, Campo, INPUT_CLASS } from '@/components/FormCrm';
import { BotaoAcao } from '@/components/MenuAcoes';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { AvisoErro } from '@/components/AvisoErro';
import { api } from '@/lib/api';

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
  const abrir = (r: Registro) => (setErro(''), setForm({ ...r }));
  const nomeDe = (id?: number | null) => linhas.find((l) => l.id === id)?.nome ?? '';

  const salvar = async () => {
    if (!form) return;
    setSalvando(true);
    setErro('');
    try {
      await api(form.id ? `/api/${rota}/${form.id}` : `/api/${rota}`, form.id ? 'PUT' : 'POST', form);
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
    { key: 'nome', label: 'Nome', largura: 260 },
    ...(rota === 'categorias'
      ? [
          { key: 'categoria_pai', label: 'Dentro de', largura: 200, render: (r: Registro) => nomeDe(r.categoria_pai) },
          { key: 'descricao', label: 'Descrição', largura: 300 },
        ]
      : []),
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
          {rota === 'categorias' && (
            <Campo rotulo="Dentro de" dica="Para uma subcategoria, escolha a principal">
              <select value={form.categoria_pai ?? ''} onChange={(e) => muda({ categoria_pai: Number(e.target.value) || null })} className={INPUT_CLASS}>
                <option value="">Nenhuma</option>
                {linhas.filter((l) => l.id !== form.id).map((l) => <option key={l.id} value={l.id}>{l.nome}</option>)}
              </select>
            </Campo>
          )}
          {rota === 'categorias' && (
            <Campo rotulo="Descrição" span={4}>
              <textarea rows={2} maxLength={1000} value={form.descricao ?? ''} onChange={(e) => muda({ descricao: e.target.value })} className={INPUT_CLASS} />
            </Campo>
          )}
        </FormCrm>
      ) : (
        <ListaCrm
          className="flex-1"
          id={rota}
          linhas={linhas}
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
