import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarClock, FileText, HandCoins, Layers, QrCode } from 'lucide-react';
import { useRefreshDaTela } from '@/components/LayoutApp';
import { ListaCrm } from '@/components/ListaCrm';
import { Campo, GradeCampos, INPUT_CLASS } from '@/components/FormCrm';
import { BotaoAcao, Vazio } from '@/components/MenuAcoes';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { AvisoErro } from '@/components/AvisoErro';
import { DateField } from '@/components/DateField';
import { NumberField } from '@/components/NumberField';
import { Janela } from '@/components/Janela';
import { Toggle } from '@/components/Toggle';
import { api, dataBr, docBr, hojeIso, moeda } from '@/lib/api';
import { carregarApoio, Etiqueta, NOME_LADO, somar, STATUS_PARCELA, type Apoio, type Lado } from '@/lib/financ';
import { BaixaDialog } from './BaixaDialog';
import { CobrancaDialog } from './Cobranca';
import { TituloDetalhe } from './TituloDetalhe';
import { TituloForm } from './TituloForm';

const SITUACOES = [['abertas', 'Em aberto'], ['vencidas', 'Vencidas'], ['quitadas', 'Quitadas'], ['canceladas', 'Canceladas'], ['todas', 'Todas']];
const SOMADAS = ['valor_original', 'baixado', 'saldo', 'juros_dia', 'total_dia'];

/** Contas a receber e a pagar: a mesma tela, pelo lado */
export default function ParcelasPage({ lado }: { lado: Lado }) {
  const n = NOME_LADO[lado];
  const [situacao, setSituacao] = useState('abertas');
  const [de, setDe] = useState('');
  const [ate, setAte] = useState('');
  const [linhas, setLinhas] = useState<any[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [apoio, setApoio] = useState<Apoio | null>(null);
  const [marcadas, setMarcadas] = useState<Set<number>>(new Set());
  const [baixar, setBaixar] = useState<any>(null);
  const [cobrar, setCobrar] = useState<any>(null);
  const [detalhe, setDetalhe] = useState<number | null>(null);
  const [novo, setNovo] = useState(false);
  const [prorrogar, setProrrogar] = useState<any>(null);
  const [lote, setLote] = useState(false);
  const [erro, setErro] = useState('');
  const [ok, setOk] = useState('');

  const carregar = useCallback(async () => {
    try {
      const q = new URLSearchParams({ situacao, ...(de && { de }), ...(ate && { ate }) });
      setLinhas(await api(`/api/financ/${lado}/parcelas?${q}`));
      setMarcadas(new Set());
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }, [lado, situacao, de, ate]);
  useEffect(() => void carregar(), [carregar]);
  useEffect(() => void carregarApoio().then(setApoio).catch((e) => setErro(e.message)), []);

  // O Lite não tem agendador: ao abrir o Contas a receber e no botão de recarregar, pergunta ao emissor o que foi pago e baixa
  const comBanco = lado === 'receber' && !!apoio?.contas.some((c) => c.ban_conta_id);
  const buscarPagos = useCallback(async () => {
    if (!comBanco) return;
    try {
      const r = await api<{ baixadas: number; pix: number; erros: string[] }>('/api/financ/bancos/sincronizar', 'POST');
      const n = r.baixadas + r.pix;
      if (n) {
        setOk(`${n} ${n === 1 ? 'pagamento recebido' : 'pagamentos recebidos'} por boleto ou Pix.`);
        await carregar();
      }
      if (r.erros.length) setErro(`Pagamento não baixado. ${r.erros.slice(0, 3).join(' ')}`);
    } catch (e) {
      setErro((e as Error).message);
    }
  }, [comBanco, carregar]);
  const aoAbrir = useRef(buscarPagos);
  aoAbrir.current = buscarPagos;
  useEffect(() => void aoAbrir.current(), [comBanco]);
  useRefreshDaTela(() => (void carregar(), void buscarPagos()));

  const feito = (msg: string) => {
    setOk(msg);
    void carregar();
  };
  const aberta = (p: any) => p.status === 'aberta' || p.status === 'parcial';
  const selecionadas = useMemo(() => linhas.filter((l) => marcadas.has(l.id)), [linhas, marcadas]);
  const alternar = (id: number) => setMarcadas((m) => {
    const x = new Set(m);
    if (!x.delete(id)) x.add(id);
    return x;
  });

  if (novo && apoio) {
    return (
      <div className="flex-1 flex flex-col min-h-0 min-w-0">
        <TituloForm lado={lado} apoio={apoio} onCancelar={() => setNovo(false)} onSalvo={(id) => (setNovo(false), feito('Título gravado.'), setDetalhe(id))} />
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      <ListaCrm
        className="flex-1"
        id={`parcelas_${lado}`}
        linhas={linhas}
        carregando={carregando}
        chave={(r) => r.id}
        onNovo={() => setNovo(true)}
        rotuloNovo="Novo título"
        vazio="Nenhuma parcela nesta situação."
        rodape={(k) => (SOMADAS.includes(k) ? moeda(somar(linhas.map((l) => l[k]))) : null)}
        barraExtra={(
          <div className="flex flex-wrap items-center gap-2">
            <select value={situacao} onChange={(e) => setSituacao(e.target.value)} className={`${INPUT_CLASS} !w-40`} title="Situação">
              {SITUACOES.map(([v, r]) => <option key={v} value={v}>{r}</option>)}
            </select>
            <div className="w-32" title="Vencimento de"><DateField value={de} onChange={setDe} placeholder="Vence de" /></div>
            <div className="w-32" title="Vencimento até"><DateField value={ate} onChange={setAte} placeholder="até" /></div>
            {selecionadas.length > 0 && (
              <button type="button" onClick={() => setLote(true)} className="h-[34px] flex items-center gap-1.5 px-3 rounded-lg text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer">
                <Layers className="w-4 h-4" /> Baixar ({selecionadas.length})
              </button>
            )}
          </div>
        )}
        colunas={[
          { key: 'marcar', label: 'Lote', largura: 96, fixa: true, alinhar: 'centro', render: (r) => (aberta(r) ? <span onClick={(e) => e.stopPropagation()}><Toggle size="sm" checked={marcadas.has(r.id)} onChange={() => alternar(r.id)} title="Incluir na baixa em lote" /></span> : null) },
          { key: 'vencimento', label: 'Vencimento', alinhar: 'centro', largura: 96, render: (r) => dataBr(r.vencimento) },
          { key: 'pessoa_nome', label: n.pessoa, largura: 192 },
          { key: 'numero_documento', label: 'Documento', largura: 130, render: (r) => r.documento || r.numero_documento || '' },
          { key: 'parcela', label: 'Parc.', alinhar: 'centro', largura: 60, render: (r) => `${r.numero}/${r.total_parcelas}` },
          { key: 'saldo', label: 'Saldo', alinhar: 'numero', largura: 110, render: (r) => moeda(r.saldo) },
          { key: 'dias_atraso', label: 'Atraso', alinhar: 'numero', largura: 70, render: (r) => (r.dias_atraso ? <span className="text-rose-600 font-semibold">{r.dias_atraso}</span> : '') },
          { key: 'total_dia', label: 'Total do dia', alinhar: 'numero', largura: 110, render: (r) => (aberta(r) ? moeda(r.total_dia) : '') },
          { key: 'status', label: 'Status', largura: 96, render: (r) => <Etiqueta texto={STATUS_PARCELA[r.status]?.rotulo ?? r.status} cor={STATUS_PARCELA[r.status]?.cor ?? ''} /> },
          { key: 'valor_original', label: 'Valor', alinhar: 'numero', largura: 110, render: (r) => moeda(r.valor_original) },
          { key: 'baixado', label: 'Já baixado', alinhar: 'numero', largura: 110, render: (r) => (Number(r.baixado) ? moeda(r.baixado) : '') },
          { key: 'juros_dia', label: 'Juros', alinhar: 'numero', largura: 90, render: (r) => (aberta(r) && Number(r.juros_dia) ? moeda(r.juros_dia) : '') },
          { key: 'forma_nome', label: 'Forma', largura: 120, render: (r) => r.forma_nome ?? r.forma_pagamento ?? '' },
          { key: 'cpf_cnpj', label: 'CPF/CNPJ', largura: 140, render: (r) => docBr(r.cpf_cnpj) },
          { key: 'historico', label: 'Histórico', largura: 200 },
        ]}
        acoes={(r) => (
          <>
            {aberta(r) ? <BotaoAcao icone={HandCoins} titulo={n.verbo} rotulo="Baixar" descricao="Baixa total ou parcial, com juros e multa" tom="verde" onClick={() => setBaixar(r)} /> : <Vazio icone={HandCoins} titulo={n.verbo} rotulo="Baixar" />}
            {lado === 'receber' && (aberta(r) ? <BotaoAcao icone={QrCode} titulo="Cobrar" descricao="Boleto ou Pix" onClick={() => setCobrar(r)} /> : <Vazio icone={QrCode} titulo="Cobrar" />)}
            <BotaoAcao icone={FileText} titulo="Título" descricao="Parcelas, baixas (estorno), cancelamento e histórico" onClick={() => setDetalhe(r.titulo_id)} />
            {aberta(r) ? <BotaoAcao icone={CalendarClock} titulo="Prorrogar" descricao="Novo vencimento; o original fica gravado" onClick={() => setProrrogar({ ...r, novo: r.vencimento, manter: false, motivo: '' })} /> : <Vazio icone={CalendarClock} titulo="Prorrogar" />}
          </>
        )}
      />

      {baixar && apoio && <BaixaDialog lado={lado} parcela={baixar} apoio={apoio} onFechar={() => setBaixar(null)} onBaixada={(m) => (setBaixar(null), feito(m))} />}
      {cobrar && apoio && <CobrancaDialog parcela={cobrar} apoio={apoio} onFechar={() => setCobrar(null)} onMudou={feito} />}
      {detalhe && <TituloDetalhe lado={lado} tituloId={detalhe} onFechar={() => setDetalhe(null)} onMudou={feito} />}
      {lote && apoio && <LoteDialog lado={lado} parcelas={selecionadas} apoio={apoio} onFechar={() => setLote(false)} onFeito={(m) => (setLote(false), feito(m))} />}
      {prorrogar && (
        <ConfirmDialog
          titulo="Prorrogar parcela"
          mensagem={`${prorrogar.pessoa_nome} · parcela ${prorrogar.numero}/${prorrogar.total_parcelas} · vencimento atual ${dataBr(prorrogar.vencimento)}`}
          confirmar="Prorrogar"
          tom="normal"
          onConfirmar={async () => {
            await api(`/api/financ/${lado}/parcelas/${prorrogar.id}/prorrogar`, 'POST', { vencimento: prorrogar.novo, manter_encargos_original: prorrogar.manter, motivo: prorrogar.motivo || null });
            setProrrogar(null);
            feito('Parcela prorrogada.');
          }}
          onCancelar={() => setProrrogar(null)}
        >
          <div className="space-y-3">
            <Campo rotulo="Novo vencimento"><DateField required value={prorrogar.novo} onChange={(v) => setProrrogar({ ...prorrogar, novo: v })} /></Campo>
            <Campo rotulo="Multa e juros contam do vencimento original"><Toggle checked={prorrogar.manter} onChange={(v) => setProrrogar({ ...prorrogar, manter: v })} /></Campo>
            <Campo rotulo="Motivo"><input maxLength={255} value={prorrogar.motivo} onFocus={(e) => e.target.select()} onChange={(e) => setProrrogar({ ...prorrogar, motivo: e.target.value })} className={INPUT_CLASS} /></Campo>
          </div>
        </ConfirmDialog>
      )}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
      {ok && <AvisoErro tom="sucesso" mensagem={ok} onFechar={() => setOk('')} />}
    </div>
  );
}

/** Baixa em lote: um valor só, distribuído por vencimento; uma entrada ou saída na conta */
function LoteDialog({ lado, parcelas, apoio, onFechar, onFeito }: { lado: Lado; parcelas: any[]; apoio: Apoio; onFechar: () => void; onFeito: (m: string) => void }) {
  const devido = somar(parcelas.map((p) => p.total_dia));
  const [data, setData] = useState(hojeIso());
  const [conta, setConta] = useState<number | ''>(apoio.contas[0]?.id ?? '');
  const [forma, setForma] = useState<number | ''>('');
  const [valor, setValor] = useState(devido.toFixed(2));
  const [obs, setObs] = useState('');
  return (
    <Janela
      titulo={`Baixa em lote: ${parcelas.length} parcela(s)`}
      subtitulo={`Total do dia (hoje): R$ ${moeda(devido)}. Com valor menor, as parcelas são quitadas por ordem de vencimento e a última fica parcial.`}
      largura="max-w-xl"
      onFechar={onFechar}
      confirmar="Confirmar lote"
      tom="verde"
      desabilitado={!conta || !Number(valor)}
      onConfirmar={async () => {
        const r = await api(`/api/financ/${lado}/baixas/lote`, 'POST', { parcelas: parcelas.map((p) => p.id), data_pagamento: data, conta_financeira_id: conta, forma_pagamento_id: forma || null, valor_total: valor, observacoes: obs || null });
        onFeito(`Lote #${r.loteId}: ${r.baixas.length} baixa(s), R$ ${moeda(r.valor)}.`);
      }}
    >
      <GradeCampos>
        <Campo rotulo="Data do pagamento" span={2}><DateField required value={data} onChange={setData} /></Campo>
        <Campo rotulo={NOME_LADO[lado].pago} span={2} dica="Multa e juros recalculados na data do pagamento"><NumberField required scale={2} value={valor} onChange={setValor} className={INPUT_CLASS} /></Campo>
        <Campo rotulo="Conta financeira" span={2}>
          <select required value={conta} onChange={(e) => setConta(Number(e.target.value) || '')} className={INPUT_CLASS}>
            <option value="">Escolha a conta…</option>
            {apoio.contas.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </Campo>
        <Campo rotulo="Forma de pagamento" span={2}>
          <select value={forma} onChange={(e) => setForma(Number(e.target.value) || '')} className={INPUT_CLASS}>
            <option value="">(das parcelas)</option>
            {apoio.formas.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
          </select>
        </Campo>
        <Campo rotulo="Observações" span={4}><textarea rows={2} value={obs} onChange={(e) => setObs(e.target.value)} className={INPUT_CLASS} /></Campo>
      </GradeCampos>
    </Janela>
  );
}
