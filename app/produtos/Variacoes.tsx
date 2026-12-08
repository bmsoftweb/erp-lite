import React, { useEffect, useState } from 'react';
import { Plus, Save, Wand2, X } from 'lucide-react';
import { TelaCheia, SecaoCrm, ResumoRegistro, INPUT_CLASS } from '@/components/FormCrm';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { AvisoErro } from '@/components/AvisoErro';
import { NumberField } from '@/components/NumberField';
import { api, moeda, qtd } from '@/lib/api';
import { useGrupoPaf } from '@/lib/paf';
import type { Atributo } from '../atributos/page';

interface Linha { id?: number; chave: string; valores: number[]; nome: string; sku: string; codigo_barras: string; preco_venda: string | number | null; saldo: number }
interface Resposta { produto: { id: number; sku: string; nome: string; descricao: string | null; preco_venda: string }; atributos: number[]; variacoes: (Omit<Linha, 'chave'> & { id: number })[] }

const BOTAO =
  'inline-flex shrink-0 items-center gap-1.5 h-[34px] px-3 rounded-md text-xs font-medium text-stone-600 dark:text-stone-300 border border-stone-300 dark:border-stone-700 cursor-pointer hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-50 disabled:cursor-not-allowed';
const TH = 'px-2 py-1.5 text-center font-semibold';
const sel = (e: React.FocusEvent<HTMLInputElement>) => e.target.select();
const combinacao = (v: number[]) => [...v].sort((a, b) => a - b).join('-');
let seq = 0;

/** Grade de variações: marca os valores de cada atributo e gera as combinações que faltam. Tudo é gravado junto no Salvar */
export const Variacoes: React.FC<{ produtoId: number; onVoltar: () => void }> = ({ produtoId, onVoltar }) => {
  const paf = useGrupoPaf();
  const [dados, setDados] = useState<Resposta['produto'] | null>(null);
  const [atributos, setAtributos] = useState<Atributo[]>([]);
  const [marcados, setMarcados] = useState<number[]>([]);
  const [valores, setValores] = useState<Set<number>>(new Set());
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [remover, setRemover] = useState<Linha | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [aviso, setAviso] = useState<{ texto: string; tom: 'erro' | 'alerta' } | null>(null);

  useEffect(() => {
    let vivo = true;
    Promise.all([api<Resposta>(`/api/produtos/${produtoId}/variacoes`), api<Atributo[]>('/api/atributos')])
      .then(([r, as]) => {
        if (!vivo) return;
        setDados(r.produto);
        setAtributos(as);
        setMarcados(r.atributos);
        setValores(new Set(r.variacoes.flatMap((v) => v.valores)));
        setLinhas(r.variacoes.map((v) => ({ ...v, nome: v.nome ?? '', sku: v.sku ?? '', codigo_barras: v.codigo_barras ?? '', chave: String(v.id) })));
      })
      .catch((e) => vivo && setAviso({ texto: e.message, tom: 'erro' }));
    return () => {
      vivo = false;
    };
  }, [produtoId]);

  const muda = (chave: string, p: Partial<Linha>) => setLinhas((ls) => ls.map((l) => (l.chave === chave ? { ...l, ...p } : l)));
  const nova = (nome: string, vs: number[]): Linha => ({ chave: `n${++seq}`, valores: vs, nome, sku: '', codigo_barras: '', preco_venda: Number(dados?.preco_venda) || '', saldo: 0 });
  // Na ordem em que foram marcados: é a ordem do nome (Azul / M)
  const usados = marcados.map((id) => atributos.find((a) => a.id === id)).filter((a): a is Atributo => !!a);

  const marcarAtributo = (a: Atributo) => {
    if (!marcados.includes(a.id)) return setMarcados([...marcados, a.id]);
    const ids = new Set(a.valores.map((v) => v.id));
    if (linhas.some((l) => l.valores.some((v) => ids.has(v)))) return setAviso({ texto: `${a.nome} está em uso nas variações abaixo. Remova-as antes de desmarcar.`, tom: 'alerta' });
    setMarcados(marcados.filter((x) => x !== a.id));
  };
  const marcarValor = (id: number) =>
    setValores((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    });

  const gerar = () => {
    const listas = usados.map((a) => a.valores.filter((v) => valores.has(v.id!)));
    const falta = usados.find((_, i) => !listas[i].length);
    if (falta) return setAviso({ texto: `Marque pelo menos um valor de ${falta.nome}.`, tom: 'alerta' });
    const total = listas.reduce((n, l) => n * l.length, 1);
    if (total > 500) return setAviso({ texto: `São ${total} combinações; o máximo é 500.`, tom: 'alerta' });
    const todas = listas.reduce<{ ids: number[]; nomes: string[] }[]>((acc, l) => acc.flatMap((c) => l.map((v) => ({ ids: [...c.ids, v.id!], nomes: [...c.nomes, v.valor] }))), [{ ids: [], nomes: [] }]);
    const tem = new Set(linhas.map((l) => combinacao(l.valores)));
    const novas = todas.filter((c) => !tem.has(combinacao(c.ids)));
    if (!novas.length) return setAviso({ texto: 'Todas as combinações marcadas já estão na lista.', tom: 'alerta' });
    setLinhas([...linhas, ...novas.map((c) => nova(c.nomes.join(' / '), c.ids))]);
  };

  const salvar = async (e: React.FormEvent) => {
    e.preventDefault();
    setSalvando(true);
    setAviso(null);
    try {
      await api(`/api/produtos/${produtoId}/variacoes`, 'PUT', { atributos: marcados, variacoes: linhas });
      onVoltar();
    } catch (x) {
      setAviso({ texto: (x as Error).message, tom: 'erro' });
      setSalvando(false);
    }
  };

  const mensagem = aviso && <AvisoErro key={aviso.texto} mensagem={aviso.texto} tom={aviso.tom} onFechar={() => setAviso(null)} />;
  if (!dados) return <>{mensagem}</>;

  return (
    <>
      <TelaCheia larga rodape={`Produto #${produtoId} • Variações`} onVoltar={onVoltar} rotuloVoltar="Voltar" onSubmit={salvar} rotuloPrincipal="Salvar" iconePrincipal={<Save className="w-4 h-4" />} salvando={salvando}>
        <ResumoRegistro titulo="Variações do produto" nome={dados.nome} sku={dados.sku} id={dados.id} descricao={dados.descricao ?? undefined} />

        <SecaoCrm
          titulo="Atributos"
          direita={usados.length > 0 && <button type="button" onClick={gerar} className={BOTAO}><Wand2 className="w-3.5 h-3.5" /> Gerar combinações</button>}
        >
          {!atributos.length && <p className="text-xs text-stone-500">Nenhum atributo cadastrado (Cadastros › Atributos). Sem eles, inclua as variações uma a uma, pelo nome.</p>}
          <div className="space-y-3">
            {atributos.map((a) => {
              const ligado = marcados.includes(a.id);
              return (
                <div key={a.id} className="flex flex-wrap items-center gap-1.5">
                  <button type="button" aria-pressed={ligado} onClick={() => marcarAtributo(a)} className={`h-7 px-3 rounded-md text-xs font-semibold border cursor-pointer ${ligado ? 'bg-blue-600 border-blue-600 text-white' : 'border-stone-300 dark:border-stone-700 text-stone-500 hover:border-blue-400'}`}>
                    {a.nome}
                  </button>
                  {ligado &&
                    a.valores.map((v) => {
                      const on = valores.has(v.id!);
                      return (
                        <button key={v.id} type="button" aria-pressed={on} onClick={() => marcarValor(v.id!)} className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full text-xs border cursor-pointer ${on ? 'border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300' : 'border-stone-200 dark:border-stone-700 text-stone-500 hover:border-blue-400'}`}>
                          {v.codigo_hex && <span className="w-3 h-3 rounded-full border border-stone-300" style={{ background: v.codigo_hex }} />}
                          {v.valor}
                        </button>
                      );
                    })}
                </div>
              );
            })}
          </div>
        </SecaoCrm>

        <SecaoCrm
          titulo={`Variações (${linhas.length})`}
          direita={!usados.length && <button type="button" onClick={() => setLinhas([...linhas, nova('', [])])} className={BOTAO}><Plus className="w-3.5 h-3.5" /> Adicionar</button>}
        >
          {linhas.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-xs">
                <thead className="text-stone-500 dark:text-stone-400">
                  <tr>
                    <th className={TH}>Variação</th>
                    <th className={`${TH} w-48`}>SKU</th>
                    <th className={`${TH} w-44`}>Código de barras</th>
                    <th className={`${TH} w-32`}>Preço de venda</th>
                    <th className={`${TH} w-24`}>Estoque</th>
                    <th className="w-9" />
                  </tr>
                </thead>
                <tbody>
                  {linhas.map((l) => (
                    <tr key={l.chave}>
                      <td className="p-1"><input required autoFocus={!l.id && !l.nome} aria-label="Nome da variação" maxLength={200} value={l.nome} onFocus={sel} onChange={(e) => muda(l.chave, { nome: e.target.value })} className={INPUT_CLASS} /></td>
                      <td className="p-1"><input aria-label="SKU" maxLength={80} placeholder="Automático" value={l.sku} onFocus={sel} onChange={(e) => muda(l.chave, { sku: e.target.value })} className={INPUT_CLASS} /></td>
                      <td className="p-1"><input aria-label="Código de barras" inputMode="numeric" maxLength={14} value={l.codigo_barras} onFocus={sel} onChange={(e) => muda(l.chave, { codigo_barras: e.target.value.replace(/\D/g, '') })} className={`${INPUT_CLASS} font-mono`} /></td>
                      <td className="p-1"><NumberField scale={2} required={paf} value={l.preco_venda} onChange={(v) => muda(l.chave, { preco_venda: v })} className={INPUT_CLASS} /></td>
                      <td className="p-1 pr-3 text-right font-mono">{qtd(l.saldo)}</td>
                      <td className="p-1">
                        <button type="button" title="Remover a variação" onClick={() => setRemover(l)} className="p-1 text-stone-400 hover:text-rose-600 cursor-pointer"><X className="w-4 h-4" /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!paf && <p className="mt-2 text-[11px] text-stone-400">Preço em branco: vale o do produto ({moeda(dados.preco_venda)}).</p>}
            </div>
          ) : (
            <p className="text-xs text-stone-500">{usados.length ? 'Marque os valores acima e clique em "Gerar combinações".' : 'Nenhuma variação ainda.'}</p>
          )}
        </SecaoCrm>
      </TelaCheia>
      {remover && (
        <ConfirmDialog
          titulo="Remover variação"
          mensagem={`Remover “${remover.nome || 'variação nova'}”? Só vale depois de salvar${remover.id ? ', e é recusado se ela tiver estoque' : ''}.`}
          confirmar="Remover"
          tom="perigo"
          onConfirmar={() => {
            setLinhas(linhas.filter((l) => l.chave !== remover.chave));
            setRemover(null);
          }}
          onCancelar={() => setRemover(null)}
        />
      )}
      {mensagem}
    </>
  );
};
