import { useCallback, useEffect, useState } from 'react';
import { Save, Sparkles } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useRefreshDaTela } from '@/components/LayoutApp';
import { TelaCheia, SecaoCrm, GradeCampos, Campo, INPUT_CLASS } from '@/components/FormCrm';
import { AvisoErro } from '@/components/AvisoErro';
import { NumberField } from '@/components/NumberField';
import { DateField } from '@/components/DateField';
import { api } from '@/lib/api';
import type { ContaPlano } from '@/lib/financ';

const PADRAO = { multa_pct: '2.00', juros_mes_pct: '1.00', carencia_dias: 0, desconto_pct: '0.00', desconto_dias: 0, modo_imputacao: 'proporcional', periodo_fechado_ate: null };
const CONTAS: [string, string][] = [
  ['conta_venda_id', 'Receita padrão (vendas)'], ['conta_compra_id', 'Despesa padrão (compras)'],
  ['conta_juros_recebidos_id', 'Juros recebidos'], ['conta_multas_recebidas_id', 'Multas recebidas'],
  ['conta_juros_pagos_id', 'Juros pagos'], ['conta_multas_pagas_id', 'Multas pagas'],
  ['conta_desconto_concedido_id', 'Descontos concedidos'], ['conta_desconto_obtido_id', 'Descontos obtidos'],
  ['conta_tarifas_bancarias_id', 'Tarifas bancárias'], ['conta_quebra_caixa_id', 'Quebra de caixa'],
];

/**
 * Encargos, período fechado e contas dos lançamentos automáticos. O que é só do Pro (aprovação, centros de custo, cartão)
 * volta como veio do banco.
 */
export default function Parametros() {
  const navegar = useNavigate();
  const [p, setP] = useState<Record<string, any> | null>(null);
  const [semPlano, setSemPlano] = useState(false);
  const [plano, setPlano] = useState<ContaPlano[]>([]);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const [ok, setOk] = useState('');

  const carregar = useCallback(async () => {
    try {
      const [r, pl] = await Promise.all([api<any>('/api/financ/parametros'), api<ContaPlano[]>('/api/financ/plano-contas')]);
      setP({ ...PADRAO, ...r.parametros });
      setSemPlano(r.semPlano);
      setPlano(pl.filter((c) => Number(c.analitica) && Number(c.ativo)));
    } catch (e) {
      setErro((e as Error).message);
    }
  }, []);
  useEffect(() => void carregar(), [carregar]);
  useRefreshDaTela(carregar);

  const executar = async (fn: () => Promise<unknown>, mensagem: string) => {
    setSalvando(true);
    setErro('');
    try {
      await fn();
      setOk(mensagem);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  };
  const muda = (campo: string, valor: unknown) => setP((x) => ({ ...x, [campo]: valor }));
  const numero = (campo: string, scale: number) => <NumberField scale={scale} value={String(p![campo] ?? '')} onChange={(v) => muda(campo, v || '0')} className={INPUT_CLASS} />;

  return (
    <>
      {p && (
        <TelaCheia
          rodape="Valem para os títulos novos; os que já existem ficam com os encargos gravados neles."
          onVoltar={() => navegar('/painel')}
          rotuloVoltar="Fechar"
          onSubmit={() => executar(() => api('/api/financ/parametros', 'PUT', p), 'Parâmetros gravados.')}
          rotuloPrincipal="Salvar"
          iconePrincipal={<Save className="w-4 h-4" />}
          salvando={salvando}
          acoes={semPlano && (
            <button type="button" disabled={salvando} onClick={() => executar(() => api('/api/financ/parametros/semear', 'POST'), 'Cadastros padrão criados.')} className="flex items-center gap-1.5 px-4 py-2.5 rounded-lg text-xs font-semibold text-amber-800 border border-amber-300 bg-amber-50 hover:bg-amber-100 dark:text-amber-200 dark:border-amber-800 dark:bg-amber-950/40 cursor-pointer">
              <Sparkles className="w-4 h-4" /> Criar cadastros padrão
            </button>
          )}
        >
          {semPlano && <p className="text-xs rounded-lg border border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200 px-3 py-2">Esta empresa ainda não tem plano de contas. “Criar cadastros padrão” monta um plano básico, o Caixa e as formas de pagamento, e já preenche as contas abaixo.</p>}
          <SecaoCrm titulo="Encargos por atraso e desconto">
            <GradeCampos>
              <Campo rotulo="Multa (%)">{numero('multa_pct', 2)}</Campo>
              <Campo rotulo="Juros ao mês (%)" dica="Cobrados por dia de atraso: a taxa do mês dividida por 30">{numero('juros_mes_pct', 2)}</Campo>
              <Campo rotulo="Carência (dias)" dica="Até aqui não cobra multa nem juros; passou, conta desde o vencimento">{numero('carencia_dias', 0)}</Campo>
              <Campo rotulo="Pagamento parcial" dica="Proporcional: multa, juros e principal na mesma proporção do valor pago">
                <select value={p.modo_imputacao} onChange={(e) => muda('modo_imputacao', e.target.value)} className={INPUT_CLASS}>
                  <option value="proporcional">Proporcional</option>
                  <option value="encargos_primeiro">Multa e juros primeiro</option>
                </select>
              </Campo>
              <Campo rotulo="Desconto em dia (%)" dica="Para quem paga antes do vencimento">{numero('desconto_pct', 2)}</Campo>
              <Campo rotulo="Desconto até (dias antes)">{numero('desconto_dias', 0)}</Campo>
              <Campo rotulo="Período fechado até" span={2} dica="Com data até aqui, só o administrador inclui, baixa ou estorna"><DateField value={p.periodo_fechado_ate ?? ''} onChange={(v) => muda('periodo_fechado_ate', v || null)} /></Campo>
            </GradeCampos>
          </SecaoCrm>
          <SecaoCrm titulo="Contas do plano usadas pelo sistema">
            <GradeCampos>
              {CONTAS.map(([campo, rotulo]) => (
                <Campo key={campo} rotulo={rotulo} span={2}>
                  <select value={p[campo] ?? ''} onChange={(e) => muda(campo, Number(e.target.value) || null)} className={INPUT_CLASS}>
                    <option value="">(não definida)</option>
                    {plano.map((c) => <option key={c.id} value={c.id}>{c.codigo} {c.descricao}</option>)}
                  </select>
                </Campo>
              ))}
            </GradeCampos>
          </SecaoCrm>
        </TelaCheia>
      )}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
      {ok && <AvisoErro tom="sucesso" mensagem={ok} onFechar={() => setOk('')} />}
    </>
  );
}
