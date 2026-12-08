import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Search, Undo2, X } from 'lucide-react';
import { useRefreshDaTela } from '@/components/LayoutApp';
import { ListaCrm } from '@/components/ListaCrm';
import { FormCrm, Campo, INPUT_CLASS } from '@/components/FormCrm';
import { BotaoAcao, Vazio } from '@/components/MenuAcoes';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { AvisoErro } from '@/components/AvisoErro';
import { DateField } from '@/components/DateField';
import { NumberField } from '@/components/NumberField';
import { api, dataBr, hojeIso, moeda, qtd } from '@/lib/api';
import { somarDias } from '@/lib/parcelas';

/** Movimento do estoque: entrada, saída, perda e contagem, sem lote nem localização. Lançamento errado é estornado, não apagado */

interface Item { produto_id: number; variante_id: number | null; nome: string; sku: string; codigo_barras: string | null; unidade: string | null; saldo: number }
interface Movimento {
  id: number;
  data_hora: string;
  tipo: string;
  produto: string;
  sku: string;
  unidade: string | null;
  quantidade: string;
  custo_unitario: string | null;
  custo_medio: string | null;
  saldo: string;
  usuario: string | null;
  observacao: string | null;
  origem: string;
  estornado: boolean;
  estornavel: boolean;
}
interface Form { tipo: string; item: Item | null; quantidade: string; custo_unitario: string; observacao: string }

const TIPOS: Record<string, string> = {
  entrada: 'Entrada', saida: 'Saída', perda: 'Perda', ajuste_positivo: 'Ajuste (+)', ajuste_negativo: 'Ajuste (−)', transferencia: 'Transferência',
  reserva: 'Reserva', liberacao_reserva: 'Liberação de reserva', producao_entrada: 'Produção (entrada)', producao_saida: 'Produção (saída)',
};
const LANCAR: Record<string, [rotulo: string, dica: string]> = {
  entrada: ['Entrada', 'Soma ao estoque'],
  saida: ['Saída', 'Tira do estoque'],
  perda: ['Perda', 'Tira do estoque: quebra, vencimento, furto'],
  contagem: ['Contagem', 'Informe o que foi contado: o sistema lança a diferença'],
};
const SAI = ['saida', 'perda', 'ajuste_negativo', 'producao_saida'];

/** Pesquisa por nome, SKU ou código de barras; o leitor (que termina em Enter) já escolhe o item do código */
const EscolherItem: React.FC<{ item: Item | null; onEscolher: (i: Item | null) => void }> = ({ item, onEscolher }) => {
  const [busca, setBusca] = useState('');
  const [itens, setItens] = useState<Item[] | null>(null);
  const [destaque, setDestaque] = useState(0);
  const [erro, setErro] = useState('');
  const [buscando, setBuscando] = useState(false);
  const vez = useRef(0);
  const pesquisar = useCallback(async (q: string) => {
    const minha = ++vez.current;
    if (!q.trim()) return setItens(null), setBuscando(false), [];
    setBuscando(true);
    try {
      const r = await api<Item[]>(`/api/estoque/itens?q=${encodeURIComponent(q.trim())}`);
      if (minha !== vez.current) return [];
      setItens(r);
      setDestaque(0);
      return r;
    } catch (e) {
      if (minha === vez.current) setErro((e as Error).message);
      return [];
    } finally {
      if (minha === vez.current) setBuscando(false);
    }
  }, []);
  useEffect(() => {
    const t = setTimeout(() => void pesquisar(busca), 250);
    return () => clearTimeout(t);
  }, [busca, pesquisar]);

  const escolher = (i: Item) => {
    vez.current++; // a pesquisa em andamento não reabre a lista
    setBusca('');
    setItens(null);
    onEscolher(i);
  };

  if (item)
    return (
      <div className="flex items-center gap-2">
        <div className={`${INPUT_CLASS} flex-1 truncate`}>{item.nome} <span className="text-stone-400">({item.sku})</span></div>
        <button type="button" autoFocus={false} title="Trocar o produto" onClick={() => onEscolher(null)} className="p-1 text-stone-400 hover:text-rose-600 cursor-pointer"><X className="w-4 h-4" /></button>
      </div>
    );
  return (
    <div className="relative">
      <input
        autoFocus
        required
        value={busca}
        placeholder="Nome, SKU ou código de barras"
        onFocus={(e) => e.target.select()}
        onChange={(e) => setBusca(e.target.value)}
        onBlur={() => setTimeout(() => setItens(null), 150)}
        onKeyDown={async (e) => {
          if (e.key === 'Escape') setItens(null);
          else if (e.key === 'ArrowDown') e.preventDefault(), setDestaque((d) => Math.min(d + 1, (itens?.length ?? 1) - 1));
          else if (e.key === 'ArrowUp') e.preventDefault(), setDestaque((d) => Math.max(d - 1, 0));
          else if (e.key === 'Enter') {
            e.preventDefault();
            const q = e.currentTarget.value.trim();
            // O leitor digita mais rápido que a pesquisa: procura o código inteiro antes de escolher
            if (/^\d{8,14}$/.test(q)) {
              const r = await pesquisar(q);
              const certo = r.find((i) => i.codigo_barras === q) ?? (r.length === 1 ? r[0] : null);
              if (certo) escolher(certo);
            } else if (itens?.[destaque]) escolher(itens[destaque]);
          }
        }}
        className={`${INPUT_CLASS} pr-8`}
      />
      <span className="absolute right-2 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none">{buscando ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}</span>
      {itens && (
        <div className="absolute z-30 left-0 right-0 mt-1 max-h-64 overflow-y-auto rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 shadow-xl text-xs">
          {!itens.length && <div className="px-3 py-2 text-stone-500">Nenhum produto com estoque encontrado.</div>}
          {itens.map((i, n) => (
            <button key={`${i.produto_id}-${i.variante_id}`} type="button" onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setDestaque(n)} onClick={() => escolher(i)} className={`w-full flex gap-3 px-3 py-1.5 text-left cursor-pointer ${n === destaque ? 'bg-blue-50 dark:bg-blue-950/40' : ''}`}>
              <span className="flex-1 truncate">{i.nome}</span>
              <span className="text-stone-400">{i.sku}</span>
              <span className="w-24 text-right font-mono">{qtd(i.saldo)} {i.unidade}</span>
            </button>
          ))}
        </div>
      )}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </div>
  );
};

export default function MovimentoPage() {
  const [de, setDe] = useState(() => somarDias(hojeIso(), -30));
  const [ate, setAte] = useState(hojeIso);
  const [linhas, setLinhas] = useState<Movimento[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [form, setForm] = useState<Form | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [estornar, setEstornar] = useState<Movimento | null>(null);
  const [erro, setErro] = useState('');

  const carregar = useCallback(async () => {
    if (!de || !ate) return;
    try {
      setLinhas(await api<Movimento[]>(`/api/movimentos?de=${de}&ate=${ate}`));
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }, [de, ate]);
  useEffect(() => void carregar(), [carregar]);
  useRefreshDaTela(carregar);

  const muda = (p: Partial<Form>) => setForm((f) => f && { ...f, ...p });
  const salvar = async () => {
    if (!form?.item) return;
    setSalvando(true);
    setErro('');
    try {
      const { item, ...resto } = form;
      await api('/api/movimentos', 'POST', { ...resto, produto_id: item.produto_id, variante_id: item.variante_id });
      setForm(null);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  };

  const contagem = form?.tipo === 'contagem';
  const diferenca = form?.item && contagem && form.quantidade !== '' ? Number(form.quantidade) - form.item.saldo : 0;

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      {form ? (
        <FormCrm id="movimento" onSubmit={(e) => (e.preventDefault(), salvar())} onCancel={() => setForm(null)} saving={salvando} rodape="Inclusão">
          <Campo rotulo="Tipo" dica={LANCAR[form.tipo][1]}>
            <select required value={form.tipo} onChange={(e) => muda({ tipo: e.target.value })} className={INPUT_CLASS}>
              {Object.entries(LANCAR).map(([k, [rotulo]]) => <option key={k} value={k}>{rotulo}</option>)}
            </select>
          </Campo>
          <Campo rotulo="Produto" span={3} dica={form.item ? `Saldo atual: ${qtd(form.item.saldo)} ${form.item.unidade ?? ''}` : undefined}>
            <EscolherItem item={form.item} onEscolher={(item) => muda({ item })} />
          </Campo>
          <Campo rotulo={contagem ? 'Quantidade contada' : 'Quantidade'} dica={diferenca ? `Ajuste de ${diferenca > 0 ? '+' : ''}${qtd(diferenca)}` : undefined}>
            <NumberField key={form.item ? `${form.item.produto_id}-${form.item.variante_id}` : ''} autoFocus={!!form.item} required scale={3} value={form.quantidade} onChange={(v) => muda({ quantidade: v })} className={INPUT_CLASS} />
          </Campo>
          {form.tipo === 'entrada' && (
            <Campo rotulo="Custo unitário" dica="Em branco, entra pelo custo médio atual">
              <NumberField scale={2} value={form.custo_unitario} onChange={(v) => muda({ custo_unitario: v })} className={INPUT_CLASS} />
            </Campo>
          )}
          <Campo rotulo="Observação" span={2}>
            <input maxLength={500} value={form.observacao} onFocus={(e) => e.target.select()} onChange={(e) => muda({ observacao: e.target.value })} className={INPUT_CLASS} />
          </Campo>
        </FormCrm>
      ) : (
        <ListaCrm
          className="flex-1"
          id="movimento"
          linhas={linhas}
          carregando={carregando}
          chave={(r) => r.id}
          onNovo={() => (setErro(''), setForm({ tipo: 'entrada', item: null, quantidade: '', custo_unitario: '', observacao: '' }))}
          vazio="Nenhum movimento no período."
          barraExtra={
            <div className="flex items-center gap-1.5 text-xs text-stone-500">
              <div className="w-36"><DateField value={de} onChange={setDe} /></div>
              a
              <div className="w-36"><DateField value={ate} onChange={setAte} /></div>
            </div>
          }
          colunas={[
            { key: 'data_hora', label: 'Data', alinhar: 'centro', largura: 130, render: (r) => `${dataBr(r.data_hora)} ${r.data_hora.slice(11)}` },
            { key: 'tipo', label: 'Tipo', largura: 120, render: (r) => `${TIPOS[r.tipo] ?? r.tipo}${r.estornado ? ' (estornada)' : ''}` },
            { key: 'produto', label: 'Produto', largura: 300 },
            { key: 'sku', label: 'SKU', largura: 120 },
            { key: 'quantidade', label: 'Quantidade', alinhar: 'numero', largura: 100, render: (r) => `${SAI.includes(r.tipo) ? '-' : ''}${qtd(r.quantidade)}` },
            { key: 'saldo', label: 'Saldo', alinhar: 'numero', largura: 90, render: (r) => qtd(r.saldo) },
            { key: 'custo_unitario', label: 'Custo', alinhar: 'numero', largura: 90, render: (r) => r.custo_unitario && moeda(r.custo_unitario) },
            { key: 'custo_medio', label: 'Custo médio', alinhar: 'numero', largura: 100, render: (r) => r.custo_medio && moeda(r.custo_medio) },
            { key: 'origem', label: 'Origem', largura: 120 },
            { key: 'usuario', label: 'Usuário', largura: 120 },
            { key: 'observacao', label: 'Observação', largura: 240 },
          ]}
          acoes={(r) => (r.estornavel ? <BotaoAcao icone={Undo2} titulo="Estornar" descricao="Lança o movimento contrário (pede confirmação)" tom="perigo" onClick={() => setEstornar(r)} /> : <Vazio icone={Undo2} titulo="Estornar" />)}
        />
      )}
      {estornar && (
        <ConfirmDialog
          titulo="Estornar movimento"
          mensagem={`Estornar ${(TIPOS[estornar.tipo] ?? estornar.tipo).toLowerCase()} de ${qtd(estornar.quantidade)} de “${estornar.produto}”? O lançamento continua na lista, com o movimento contrário.`}
          confirmar="Estornar"
          tom="perigo"
          onConfirmar={async () => {
            await api(`/api/movimentos/${estornar.id}/estornar`, 'POST', {});
            setEstornar(null);
            await carregar();
          }}
          onCancelar={() => setEstornar(null)}
        />
      )}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </div>
  );
}
