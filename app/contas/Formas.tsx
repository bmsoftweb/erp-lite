import React, { useCallback, useEffect, useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { useRefreshDaTela } from '@/components/LayoutApp';
import { ListaCrm } from '@/components/ListaCrm';
import { FormCrm, Campo, INPUT_CLASS } from '@/components/FormCrm';
import { BotaoAcao, Vazio } from '@/components/MenuAcoes';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { AvisoErro } from '@/components/AvisoErro';
import { Toggle } from '@/components/Toggle';
import { NumberField } from '@/components/NumberField';
import { api } from '@/lib/api';
import type { ContaFinanceira, Forma } from '@/lib/financ';

const TIPOS: Record<string, string> = { dinheiro: 'Dinheiro', boleto: 'Boleto', pix: 'Pix', cartao_credito: 'Cartão de crédito', cartao_debito: 'Cartão de débito', transferencia: 'Transferência', cheque: 'Cheque', credito_pessoa: 'Crédito do cliente', outro: 'Outro' };
/** A taxa e o recebível do cartão são do Pro: vão e voltam sem aparecer */
type Form = Omit<Forma, 'id'> & { id?: number };

/** Formas de pagamento: conta padrão e em quantos dias o dinheiro cai nela */
export default function Formas() {
  const [linhas, setLinhas] = useState<Forma[]>([]);
  const [contas, setContas] = useState<ContaFinanceira[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [form, setForm] = useState<Form | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [excluir, setExcluir] = useState<Forma | null>(null);
  const [erro, setErro] = useState('');

  const carregar = useCallback(async () => {
    try {
      const [f, c] = await Promise.all([api<Forma[]>('/api/financ/formas-pagamento'), api<ContaFinanceira[]>('/api/financ/contas-financeiras')]);
      setLinhas(f);
      setContas(c.filter((x) => Number(x.ativo)));
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }, []);
  useEffect(() => void carregar(), [carregar]);
  useRefreshDaTela(carregar);

  const muda = (p: Partial<Form>) => setForm((f) => f && { ...f, ...p });
  const abrir = (f: Form) => (setErro(''), setForm({ ...f }));
  const salvar = async () => {
    if (!form) return;
    setSalvando(true);
    setErro('');
    try {
      await api(`/api/financ/formas-pagamento${form.id ? `/${form.id}` : ''}`, form.id ? 'PATCH' : 'POST', form);
      setForm(null);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      {form ? (
        <FormCrm id="formas" onSubmit={(e) => (e.preventDefault(), salvar())} onCancel={() => setForm(null)} saving={salvando} rodape={form.id ? `Forma #${form.id}` : 'Inclusão'}>
          <Campo rotulo="Nome" span={2}>
            <input autoFocus required maxLength={30} value={form.nome} onFocus={(e) => e.target.select()} onChange={(e) => muda({ nome: e.target.value })} className={INPUT_CLASS} />
          </Campo>
          <Campo rotulo="Tipo">
            <select required value={form.tipo} onChange={(e) => muda({ tipo: e.target.value })} className={INPUT_CLASS}>
              {Object.entries(TIPOS).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
            </select>
          </Campo>
          <Campo rotulo="Dias para crédito" dica="Quantos dias depois do pagamento o dinheiro cai na conta (recebimentos)">
            <NumberField scale={0} value={String(form.dias_credito)} onChange={(v) => muda({ dias_credito: Number(v) || 0 })} className={INPUT_CLASS} />
          </Campo>
          <Campo rotulo="Conta padrão" span={2}>
            <select value={form.conta_financeira_id ?? ''} onChange={(e) => muda({ conta_financeira_id: Number(e.target.value) || null })} className={INPUT_CLASS}>
              <option value="">(escolher na baixa)</option>
              {contas.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select>
          </Campo>
          <Campo rotulo="Ativo"><Toggle checked={!!Number(form.ativo)} onChange={(v) => muda({ ativo: v ? 1 : 0 })} /></Campo>
        </FormCrm>
      ) : (
        <ListaCrm
          className="flex-1"
          id="formas"
          linhas={linhas}
          carregando={carregando}
          chave={(r) => r.id}
          onNovo={() => abrir({ nome: '', tipo: 'pix', conta_financeira_id: null, taxa_pct: '0.00', taxa_fixa: '0.00', dias_credito: 0, gera_recebivel_adquirente: 0, ativo: 1 })}
          onEditar={abrir}
          vazio="Nenhuma forma de pagamento. Crie os cadastros padrão em Parâmetros."
          colunas={[
            { key: 'nome', label: 'Nome', largura: 200 },
            { key: 'tipo', label: 'Tipo', largura: 160, render: (r) => TIPOS[r.tipo] ?? r.tipo },
            { key: 'conta_nome', label: 'Conta padrão', largura: 200 },
            { key: 'dias_credito', label: 'Dias para crédito', alinhar: 'numero', largura: 120 },
            { key: 'ativo', label: 'Ativo', alinhar: 'centro', largura: 70, render: (r) => (Number(r.ativo) ? 'Sim' : 'Não') },
          ]}
          acoes={(r) => (
            <>
              <BotaoAcao icone={Pencil} titulo="Editar" descricao="Abre a forma para edição" onClick={() => abrir(r)} />
              {Number(r.ativo) ? <BotaoAcao icone={Trash2} titulo="Excluir" descricao="Inativa a forma (pede confirmação)" tom="perigo" onClick={() => setExcluir(r)} /> : <Vazio icone={Trash2} titulo="Excluir" />}
            </>
          )}
        />
      )}
      {excluir && (
        <ConfirmDialog
          titulo="Excluir forma de pagamento"
          mensagem={`Excluir “${excluir.nome}”? Ela fica inativa: some das escolhas novas e os títulos que já a usam continuam com ela.`}
          onConfirmar={async () => {
            await api(`/api/financ/formas-pagamento/${excluir.id}`, 'DELETE');
            setExcluir(null);
            await carregar();
          }}
          onCancelar={() => setExcluir(null)}
        />
      )}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </div>
  );
}
