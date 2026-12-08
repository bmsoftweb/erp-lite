import React, { useCallback, useEffect, useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { useRefreshDaTela } from '@/components/LayoutApp';
import { ListaCrm } from '@/components/ListaCrm';
import { FormCrm, Campo, INPUT_CLASS } from '@/components/FormCrm';
import { BotaoAcao } from '@/components/MenuAcoes';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { AvisoErro } from '@/components/AvisoErro';
import { Toggle } from '@/components/Toggle';
import { api, dataBr, hojeIso } from '@/lib/api';
import { de30em30, FORMAS_PAGAMENTO, prazosDe, vencimentos } from '@/lib/parcelas';

interface Plano {
  id?: number;
  nome: string;
  prazos: string;
  forma_pagamento: string;
  dia_fixo: number | boolean;
  dia_vencimento: number | string | null;
  carencia_dias: number | string;
  mesmo_dia: number | boolean;
  /** Banco do boleto: ainda sem campo aqui (fase 6); o gravado vai e volta */
  conta_boleto_id: number | '' | null;
  ativo: number | boolean;
}

const NOVO: Plano = { nome: '', prazos: '', forma_pagamento: 'Boleto', dia_fixo: false, dia_vencimento: '', carencia_dias: '', mesmo_dia: false, conta_boleto_id: '', ativo: true };

/** Resumo da regra de vencimento, para a lista */
const regra = (p: Plano) =>
  Number(p.dia_fixo) ? `Dia ${p.dia_vencimento} (carência ${p.carencia_dias} d)` : Number(p.mesmo_dia) ? 'Mesmo dia do mês' : 'Dias corridos';

/** Vencimentos de uma venda feita hoje, para conferir o plano antes de salvar */
function exemplo(p: Plano) {
  const hoje = hojeIso();
  const datas = vencimentos(prazosDe(p.prazos), hoje, p).map(dataBr);
  return `Venda hoje (${dataBr(hoje)}): ${datas.length} parcela${datas.length > 1 ? 's' : ''} em ${datas.join(', ')}`;
}

/**
 * Tela do erp-vendas sem o dia fixo com carência, que é do Pro: plano que já tem essa regra continua com ela (aparece no
 * Exemplo). As regras são as do Pro (server/planos.ts, sincronizado).
 */
export default function PlanosPage() {
  const [linhas, setLinhas] = useState<Plano[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [form, setForm] = useState<Plano | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erroForm, setErroForm] = useState('');
  const [erro, setErro] = useState('');
  const [excluir, setExcluir] = useState<Plano | null>(null);

  const carregar = useCallback(async () => {
    try {
      setLinhas(await api<Plano[]>('/api/planos'));
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setCarregando(false);
    }
  }, []);
  useEffect(() => void carregar(), [carregar]);
  useRefreshDaTela(carregar);

  const muda = (campo: keyof Plano, valor: unknown) => setForm((f) => (f ? { ...f, [campo]: valor } : f));
  const abrir = (p: Plano) => (setErroForm(''), setForm({ ...p, dia_vencimento: p.dia_vencimento ?? '', conta_boleto_id: p.conta_boleto_id ?? '' }));

  const salvar = async () => {
    if (!form) return;
    setSalvando(true);
    setErroForm('');
    try {
      // "Mesmo dia" marcado antes de trocar para prazos fora do 30 em 30: não vale mais
      await api(form.id ? `/api/planos/${form.id}` : '/api/planos', form.id ? 'PATCH' : 'POST', { ...form, mesmo_dia: !!Number(form.mesmo_dia) && trinta });
      setForm(null);
      await carregar();
    } catch (e: any) {
      setErroForm(e.message);
    } finally {
      setSalvando(false);
    }
  };

  const confirmarExcluir = async () => {
    const p = excluir;
    setExcluir(null);
    try {
      await api(`/api/planos/${p!.id}`, 'DELETE');
      await carregar();
    } catch (e: any) {
      setErro(e.message);
    }
  };

  const sel = (e: React.FocusEvent<HTMLInputElement>) => e.target.select();
  const fixo = !!Number(form?.dia_fixo);
  const trinta = form ? de30em30(prazosDe(form.prazos)) : false;

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      {form ? (
        <FormCrm
          id="planos"
          onSubmit={(e) => (e.preventDefault(), salvar())}
          onCancel={() => setForm(null)}
          saving={salvando}
          erro={erroForm}
          onFecharErro={() => setErroForm('')}
          rodape={form.id ? `Plano #${form.id}` : 'Inclusão'}
        >
          <Campo rotulo="Nome" span={2} dica="Como aparece no orçamento, no pedido e na venda (ex.: Boleto 30/60/90)">
            <input autoFocus required maxLength={100} value={form.nome} onFocus={sel} onChange={(e) => muda('nome', e.target.value)} className={INPUT_CLASS} />
          </Campo>
          <Campo rotulo="Prazos (dias)" dica="Separados por barra; cada prazo é uma parcela e 0 é a entrada (30/60/90 = 3x sem entrada; 0/30 = entrada + 1)">
            <input required maxLength={100} value={form.prazos} onFocus={sel} onChange={(e) => muda('prazos', e.target.value)} placeholder="30/60/90" className={INPUT_CLASS} />
          </Campo>
          <Campo rotulo="Forma de pagamento">
            <select required value={form.forma_pagamento} onChange={(e) => muda('forma_pagamento', e.target.value)} className={INPUT_CLASS}>
              {FORMAS_PAGAMENTO.map((f) => <option key={f}>{f}</option>)}
            </select>
          </Campo>
          {!fixo && (
            <Campo rotulo="Mesmo dia" dica={trinta ? 'Vence no dia da venda, mês a mês: 15/01 → 15/02, 15/03, 15/04 (mesmo em fevereiro)' : 'Só para prazos de 30 em 30 dias (ex.: 30/60/90)'}>
              <Toggle checked={!!Number(form.mesmo_dia) && trinta} disabled={!trinta} onChange={(v) => muda('mesmo_dia', v)} />
            </Campo>
          )}
          <Campo rotulo="Ativo">
            <Toggle checked={!!Number(form.ativo)} onChange={(v) => muda('ativo', v)} />
          </Campo>
          <Campo rotulo="Exemplo" span={4}>
            <div className="text-xs text-stone-500 dark:text-stone-400 py-2">{exemplo(form)}</div>
          </Campo>
        </FormCrm>
      ) : (
        <ListaCrm
          className="flex-1"
          id="planos"
          linhas={linhas}
          carregando={carregando}
          chave={(r) => r.id!}
          onNovo={() => abrir({ ...NOVO })}
          onEditar={abrir}
          vazio="Nenhum plano de pagamento cadastrado."
          colunas={[
            { key: 'nome', label: 'Nome', largura: 260 },
            { key: 'prazos', label: 'Prazos (dias)', largura: 140 },
            { key: 'parcelas', label: 'Parcelas', alinhar: 'numero', largura: 80, render: (r) => prazosDe(r.prazos).length },
            { key: 'forma_pagamento', label: 'Forma', largura: 150 },
            { key: 'regra', label: 'Vencimento', largura: 190, render: regra },
            { key: 'ativo', label: 'Ativo', alinhar: 'centro', largura: 70, render: (r) => (Number(r.ativo) ? 'Sim' : 'Não') },
          ]}
          acoes={(r) => (
            <>
              <BotaoAcao icone={Pencil} titulo="Editar" descricao="Abre o plano para edição" onClick={() => abrir(r)} />
              <BotaoAcao icone={Trash2} titulo="Excluir" descricao="Apaga o plano (pede confirmação)" tom="perigo" onClick={() => setExcluir(r)} />
            </>
          )}
        />
      )}
      {excluir && (
        <ConfirmDialog
          titulo="Excluir plano de pagamento"
          mensagem={`Excluir o plano “${excluir.nome}”? Planos já usados em orçamentos, pedidos ou vendas não podem ser excluídos; inative-os.`}
          confirmar="Excluir"
          tom="perigo"
          onConfirmar={confirmarExcluir}
          onCancelar={() => setExcluir(null)}
        />
      )}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </div>
  );
}
