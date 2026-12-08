import React, { useState } from 'react';
import { Trash2, Wand2 } from 'lucide-react';
import { FormCrm, Campo, INPUT_CLASS } from '@/components/FormCrm';
import { NumberField } from '@/components/NumberField';
import { DateField } from '@/components/DateField';
import { CampoPesquisa } from '@/components/CampoPesquisa';
import { PesquisaCatalogo } from '@/components/PesquisaCatalogo';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { api, hojeIso, moeda } from '@/lib/api';
import { NOME_LADO, somar, somarDiasIso, type Apoio, type Lado } from '@/lib/financ';

interface Parcela { vencimento: string; valor: string; documento: string; forma_pagamento_id: number | ''; linha_digitavel: string }

const TH = 'px-1.5 py-1 text-[11px] font-semibold text-stone-500 text-left';

/** Título avulso: pessoa, valores, conta do plano e parcelas. O centro de custo padrão entra no servidor */
export function TituloForm({ lado, apoio, onCancelar, onSalvo }: { lado: Lado; apoio: Apoio; onCancelar: () => void; onSalvo: (id: number) => void }) {
  const n = NOME_LADO[lado];
  const hoje = hojeIso();
  const [pessoa, setPessoa] = useState<{ id: number; nome: string } | null>(null);
  const [pesquisa, setPesquisa] = useState(false);
  const [doc, setDoc] = useState('');
  const [emissao, setEmissao] = useState(hoje);
  const [total, setTotal] = useState('');
  const [historico, setHistorico] = useState('');
  const [obs, setObs] = useState('');
  const [planoConta, setPlanoConta] = useState<number | ''>('');
  const [qtd, setQtd] = useState('1');
  const [primeiro, setPrimeiro] = useState(somarDiasIso(hoje, 30));
  const [intervalo, setIntervalo] = useState('30');
  const [forma, setForma] = useState<number | ''>('');
  const [parcelas, setParcelas] = useState<Parcela[]>([]);
  const [remover, setRemover] = useState<number | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');

  const contas = apoio.plano.filter((c) => Number(c.analitica) && Number(c.ativo) && c.tipo === (lado === 'receber' ? 'receita' : 'despesa'));
  const outras = apoio.plano.filter((c) => Number(c.analitica) && Number(c.ativo) && !contas.includes(c));
  const somaParc = somar(parcelas.map((p) => p.valor));

  /** Divide o total em centavos; o resto vai para a primeira parcela */
  const gerar = () => {
    const q = Math.max(1, Math.min(360, Number(qtd) || 1));
    const cent = Math.round(Number(total || 0) * 100);
    const base = Math.floor(cent / q);
    setParcelas(Array.from({ length: q }, (_, i) => ({
      vencimento: somarDiasIso(primeiro, i * (Number(intervalo) || 30)),
      valor: ((i === 0 ? base + (cent - base * q) : base) / 100).toFixed(2),
      documento: doc ? (q > 1 ? `${doc}/${i + 1}` : doc) : '',
      forma_pagamento_id: forma,
      linha_digitavel: '',
    })));
  };

  const mudaParcela = (i: number, campo: keyof Parcela, v: unknown) => setParcelas((ps) => ps.map((p, j) => (j === i ? { ...p, [campo]: v } : p)));

  const salvar = async () => {
    setErro('');
    if (!pessoa) return setErro(`Escolha o ${n.pessoa.toLowerCase()}.`);
    if (!parcelas.length) return setErro('Gere as parcelas.');
    setSalvando(true);
    try {
      const r = await api(`/api/financ/${lado}/titulos`, 'POST', {
        pessoa_id: pessoa.id, numero_documento: doc || null, data_emissao: emissao,
        valor_total: total, historico: historico || null, observacoes: obs || null, plano_conta_id: planoConta,
        parcelas: parcelas.map((p) => ({ vencimento: p.vencimento, valor: p.valor, documento: p.documento || null, forma_pagamento_id: p.forma_pagamento_id || null, linha_digitavel: p.linha_digitavel || null })),
      });
      onSalvo(r.id);
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setSalvando(false);
    }
  };

  const sel = (e: React.FocusEvent<HTMLInputElement>) => e.target.select();
  return (
    <>
      <FormCrm id={`titulo_${lado}`} onSubmit={(e) => (e.preventDefault(), salvar())} onCancel={onCancelar} saving={salvando} erro={erro} onFecharErro={() => setErro('')} rodape={`Novo título ${n.titulo.toLowerCase().replace('contas ', '')}`}>
        <Campo rotulo={n.pessoa} span={2}>
          <CampoPesquisa autoFocus obrigatorio texto={pessoa?.nome} vazio={`Escolher ${n.pessoa.toLowerCase()}…`} onAbrir={() => setPesquisa(true)} onLimpar={() => setPessoa(null)} />
        </Campo>
        <Campo rotulo="Documento"><input maxLength={60} value={doc} onFocus={sel} onChange={(e) => setDoc(e.target.value)} className={INPUT_CLASS} /></Campo>
        <Campo rotulo="Valor total"><NumberField required scale={2} value={total} onChange={setTotal} className={INPUT_CLASS} /></Campo>
        <Campo rotulo="Emissão"><DateField required value={emissao} onChange={setEmissao} /></Campo>
        <Campo rotulo="Conta do plano" span={2}>
          <select required value={planoConta} onChange={(e) => setPlanoConta(Number(e.target.value) || '')} className={INPUT_CLASS}>
            <option value="">Escolha a conta…</option>
            <optgroup label={lado === 'receber' ? 'Receitas' : 'Despesas'}>{contas.map((c) => <option key={c.id} value={c.id}>{c.codigo} {c.descricao}</option>)}</optgroup>
            <optgroup label="Outras">{outras.map((c) => <option key={c.id} value={c.id}>{c.codigo} {c.descricao}</option>)}</optgroup>
          </select>
        </Campo>
        <Campo rotulo="Histórico" span={4}><input maxLength={255} value={historico} onFocus={sel} onChange={(e) => setHistorico(e.target.value)} className={INPUT_CLASS} /></Campo>

        <Campo rotulo="Parcelas" span={4}>
          <div className="grid grid-cols-2 md:grid-cols-[6rem_10rem_7rem_1fr_auto] gap-2 items-end mb-2">
            <label className="text-[11px] text-stone-500">Quantidade<NumberField scale={0} value={qtd} onChange={setQtd} className={INPUT_CLASS} /></label>
            <label className="text-[11px] text-stone-500">1º vencimento<DateField value={primeiro} onChange={setPrimeiro} /></label>
            <label className="text-[11px] text-stone-500">Intervalo (dias)<NumberField scale={0} value={intervalo} onChange={setIntervalo} className={INPUT_CLASS} /></label>
            <label className="text-[11px] text-stone-500">Forma de pagamento
              <select value={forma} onChange={(e) => setForma(e.target.value ? Number(e.target.value) : '')} className={INPUT_CLASS}>
                <option value="">(nenhuma)</option>
                {apoio.formas.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
              </select>
            </label>
            <button type="button" onClick={gerar} disabled={!Number(total)} className="h-[34px] flex items-center gap-1.5 px-3 rounded-lg text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-40 cursor-pointer"><Wand2 className="w-4 h-4" /> Gerar parcelas</button>
          </div>
          {parcelas.length > 0 && (
            <table className="w-full">
              <thead><tr><th className={`${TH} w-10`}>Nº</th><th className={`${TH} w-40`}>Vencimento</th><th className={`${TH} w-36 text-right`}>Valor</th><th className={TH}>Documento</th><th className={TH}>Forma</th>{lado === 'pagar' && <th className={TH}>Linha digitável</th>}<th className="w-8" /></tr></thead>
              <tbody>
                {parcelas.map((p, i) => (
                  <tr key={i}>
                    <td className="p-1 text-xs">{i + 1}</td>
                    <td className="p-1"><DateField required value={p.vencimento} onChange={(v) => mudaParcela(i, 'vencimento', v)} /></td>
                    <td className="p-1"><NumberField required scale={2} value={p.valor} onChange={(v) => mudaParcela(i, 'valor', v)} className={INPUT_CLASS} /></td>
                    <td className="p-1"><input maxLength={60} value={p.documento} onFocus={sel} onChange={(e) => mudaParcela(i, 'documento', e.target.value)} className={INPUT_CLASS} /></td>
                    <td className="p-1">
                      <select value={p.forma_pagamento_id} onChange={(e) => mudaParcela(i, 'forma_pagamento_id', e.target.value ? Number(e.target.value) : '')} className={INPUT_CLASS}>
                        <option value="">(nenhuma)</option>
                        {apoio.formas.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
                      </select>
                    </td>
                    {lado === 'pagar' && <td className="p-1"><input maxLength={60} inputMode="numeric" value={p.linha_digitavel} onFocus={sel} onChange={(e) => mudaParcela(i, 'linha_digitavel', e.target.value.replace(/[^\d. ]/g, ''))} className={`${INPUT_CLASS} font-mono`} /></td>}
                    <td className="p-1 text-center">
                      {parcelas.length > 1 && <button type="button" title="Remover parcela" onClick={() => setRemover(i)} className="p-1 rounded text-stone-400 hover:text-rose-600 cursor-pointer"><Trash2 className="w-4 h-4" /></button>}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><td colSpan={2} className="p-1 text-xs font-semibold">Soma</td><td className={`p-1 text-right text-xs font-bold tabular-nums ${Math.round(somaParc * 100) !== Math.round(Number(total || 0) * 100) ? 'text-rose-600' : ''}`}>{moeda(somaParc)}</td><td colSpan={4} /></tr></tfoot>
            </table>
          )}
        </Campo>
        <Campo rotulo="Observações" span={4}><textarea rows={2} maxLength={5000} value={obs} onChange={(e) => setObs(e.target.value)} className={INPUT_CLASS} /></Campo>
      </FormCrm>

      {pesquisa && <PesquisaCatalogo tipo={n.pesquisa} titulo={`Escolher ${n.pessoa.toLowerCase()}`} onEscolher={(l: any) => (setPessoa({ id: Number(l.id), nome: l.nome }), setPesquisa(false))} onFechar={() => setPesquisa(false)} />}
      {remover !== null && (
        <ConfirmDialog
          titulo="Remover parcela"
          mensagem={`Remover a parcela ${remover + 1}? Ajuste os valores para fechar o total.`}
          confirmar="Remover"
          onConfirmar={() => {
            setParcelas((ps) => ps.filter((_, j) => j !== remover));
            setRemover(null);
          }}
          onCancelar={() => setRemover(null)}
        />
      )}
    </>
  );
}
