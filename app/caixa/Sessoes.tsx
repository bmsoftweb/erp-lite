import { useCallback, useEffect, useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, FileText, Lock } from 'lucide-react';
import { useRefreshDaTela } from '@/components/LayoutApp';
import { ListaCrm } from '@/components/ListaCrm';
import { BotaoAcao, Vazio } from '@/components/MenuAcoes';
import { AvisoErro } from '@/components/AvisoErro';
import { NumberField } from '@/components/NumberField';
import { Janela, Info } from '@/components/Janela';
import { Campo, GradeCampos, INPUT_CLASS } from '@/components/FormCrm';
import { api, moeda } from '@/lib/api';
import { carregarApoio, Etiqueta, somar, type Apoio } from '@/lib/financ';

const dataHora = (v: string | null) => (v ? new Date(v).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '');
const aberto = (r: any) => r.status === 'aberto';
const VERDE = 'text-emerald-700 bg-emerald-50 dark:text-emerald-300 dark:bg-emerald-950/50';
const CINZA = 'text-stone-500 bg-stone-100 dark:text-stone-400 dark:bg-stone-800';

/** Caixa do dia: abertura com troco, suprimento, sangria e fechamento; a diferença do dinheiro vira quebra de caixa */
export default function Sessoes() {
  const [linhas, setLinhas] = useState<any[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [apoio, setApoio] = useState<Apoio | null>(null);
  const [abrir, setAbrir] = useState(false);
  const [mover, setMover] = useState<{ sessao: any; acao: 'suprimento' | 'sangria' } | null>(null);
  const [fechar, setFechar] = useState<any>(null);
  const [detalhe, setDetalhe] = useState<any>(null);
  const [erro, setErro] = useState('');
  const [ok, setOk] = useState('');

  const carregar = useCallback(async () => {
    try {
      const [l, a] = await Promise.all([api<any[]>('/api/financ/caixa/sessoes'), carregarApoio()]);
      setLinhas(l);
      setApoio(a);
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }, []);
  useEffect(() => void carregar(), [carregar]);
  useRefreshDaTela(carregar);
  const feito = (m: string) => {
    setAbrir(false);
    setMover(null);
    setFechar(null);
    setOk(m);
    void carregar();
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      <ListaCrm
        className="flex-1"
        id="caixa_sessoes"
        linhas={linhas}
        carregando={carregando}
        chave={(r) => r.id}
        onNovo={() => setAbrir(true)}
        rotuloNovo="Abrir caixa"
        vazio="O caixa ainda não foi aberto nenhuma vez."
        colunas={[
          { key: 'conta_nome', label: 'Caixa', largura: 160 },
          { key: 'status', label: 'Situação', largura: 90, render: (r) => <Etiqueta texto={aberto(r) ? 'Aberto' : 'Fechado'} cor={aberto(r) ? VERDE : CINZA} /> },
          { key: 'aberto_em', label: 'Aberto em', alinhar: 'centro', largura: 140, render: (r) => dataHora(r.aberto_em) },
          { key: 'operador_nome', label: 'Aberto por', largura: 120 },
          { key: 'valor_abertura', label: 'Troco', alinhar: 'numero', largura: 100, render: (r) => moeda(r.valor_abertura) },
          { key: 'saldo_atual', label: 'Saldo atual', alinhar: 'numero', largura: 110, render: (r) => (aberto(r) ? moeda(r.saldo_atual) : '') },
          { key: 'fechado_em', label: 'Fechado em', alinhar: 'centro', largura: 140, render: (r) => dataHora(r.fechado_em) },
          { key: 'fechado_por_nome', label: 'Fechado por', largura: 120 },
          { key: 'valor_esperado', label: 'Esperado', alinhar: 'numero', largura: 100, render: (r) => (r.valor_esperado != null ? moeda(r.valor_esperado) : '') },
          { key: 'valor_contado', label: 'Contado', alinhar: 'numero', largura: 100, render: (r) => (r.valor_contado != null ? moeda(r.valor_contado) : '') },
          { key: 'diferenca', label: 'Diferença', alinhar: 'numero', largura: 90, render: (r) => (r.diferenca != null ? <span className={Number(r.diferenca) ? 'text-rose-600 font-semibold' : ''}>{moeda(r.diferenca)}</span> : '') },
        ]}
        acoes={(r) => (
          <>
            {aberto(r) ? <BotaoAcao icone={ArrowDownToLine} titulo="Suprimento" descricao="Dinheiro de outra conta (cofre, banco) para o caixa" tom="verde" onClick={() => setMover({ sessao: r, acao: 'suprimento' })} /> : <Vazio icone={ArrowDownToLine} titulo="Suprimento" />}
            {aberto(r) ? <BotaoAcao icone={ArrowUpFromLine} titulo="Sangria" descricao="Retirada do caixa para outra conta (cofre, banco)" onClick={() => setMover({ sessao: r, acao: 'sangria' })} /> : <Vazio icone={ArrowUpFromLine} titulo="Sangria" />}
            {aberto(r) ? <BotaoAcao icone={Lock} titulo="Fechar caixa" rotulo="Fechar" descricao="Conta o dinheiro; a diferença vira quebra de caixa" tom="perigo" onClick={() => setFechar(r)} /> : <Vazio icone={Lock} titulo="Fechar caixa" rotulo="Fechar" />}
            <BotaoAcao icone={FileText} titulo="Movimentos do caixa" rotulo="Detalhe" descricao="Recebimentos, pagamentos, suprimentos e sangrias" onClick={() => setDetalhe(r)} />
          </>
        )}
      />
      {abrir && apoio && <AbrirDialog apoio={apoio} onFechar={() => setAbrir(false)} onFeito={feito} />}
      {mover && apoio && <MoverDialog apoio={apoio} {...mover} onFechar={() => setMover(null)} onFeito={feito} />}
      {fechar && <FecharDialog sessao={fechar} onFechar={() => setFechar(null)} onFeito={feito} />}
      {detalhe && <DetalheDialog sessao={detalhe} onFechar={() => setDetalhe(null)} />}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
      {ok && <AvisoErro tom="sucesso" mensagem={ok} onFechar={() => setOk('')} />}
    </div>
  );
}

interface Dialogo { onFechar: () => void; onFeito: (m: string) => void }

/** Detalhe da sessão: saldo de cada espécie e movimentos */
function useSessao(id: number) {
  const [x, setX] = useState<any>(null);
  const [erro, setErro] = useState('');
  useEffect(() => void api(`/api/financ/caixa/sessoes/${id}`).then(setX).catch((e) => setErro(e.message)), [id]);
  return { x, aviso: erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} /> };
}

function AbrirDialog({ apoio, onFechar, onFeito }: Dialogo & { apoio: Apoio }) {
  const caixas = apoio.contas.filter((c) => c.tipo === 'caixa');
  const saldoDe = (id: number | '') => caixas.find((c) => c.id === id)?.saldo ?? '';
  const [conta, setConta] = useState<number | ''>(caixas.length === 1 ? caixas[0].id : '');
  const [troco, setTroco] = useState(saldoDe(conta));
  return (
    <Janela
      titulo="Abrir caixa"
      subtitulo="Informe o dinheiro contado na abertura. O saldo só muda com movimentos."
      largura="max-w-lg"
      onFechar={onFechar}
      confirmar="Abrir"
      tom="verde"
      desabilitado={!conta}
      onConfirmar={async () => {
        await api('/api/financ/caixa/sessoes', 'POST', { conta_financeira_id: conta, valor_abertura: troco || '0' });
        onFeito('Caixa aberto.');
      }}
    >
      <GradeCampos>
        <Campo rotulo="Caixa" span={2} dica={caixas.length ? undefined : 'Cadastre uma conta do tipo caixa em Contas e formas.'}>
          <select autoFocus={!conta} required value={conta} onChange={(e) => { const id = Number(e.target.value) || ''; setConta(id); setTroco(saldoDe(id)); }} className={INPUT_CLASS}>
            <option value="">Escolha o caixa…</option>
            {caixas.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </Campo>
        <Campo rotulo="Troco" span={2} dica={conta ? `Saldo do caixa: R$ ${moeda(saldoDe(conta))}` : undefined}>
          <NumberField autoFocus={!!conta} scale={2} value={troco} onChange={setTroco} className={INPUT_CLASS} />
        </Campo>
      </GradeCampos>
    </Janela>
  );
}

/** Suprimento e sangria são sempre em dinheiro */
function MoverDialog({ apoio, sessao, acao, onFechar, onFeito }: Dialogo & { apoio: Apoio; sessao: any; acao: 'suprimento' | 'sangria' }) {
  const outras = apoio.contas.filter((c) => c.id !== sessao.conta_financeira_id);
  const [conta, setConta] = useState<number | ''>(outras.length === 1 ? outras[0].id : '');
  const [valor, setValor] = useState('');
  const [historico, setHistorico] = useState('');
  const sup = acao === 'suprimento';
  return (
    <Janela
      titulo={`${sup ? 'Suprimento' : 'Sangria'} · ${sessao.conta_nome}`}
      subtitulo={`${sup ? 'Dinheiro de outra conta para o caixa' : 'Dinheiro do caixa para outra conta'}, hoje. Saldo do caixa: R$ ${moeda(sessao.saldo_atual)}.`}
      largura="max-w-lg"
      onFechar={onFechar}
      confirmar={sup ? 'Suprir' : 'Retirar'}
      desabilitado={!conta || !Number(valor)}
      onConfirmar={async () => {
        await api(`/api/financ/caixa/sessoes/${sessao.id}/${acao}`, 'POST', { conta_id: conta, valor, historico: historico || null });
        onFeito(sup ? 'Suprimento lançado.' : 'Sangria lançada.');
      }}
    >
      <GradeCampos>
        <Campo rotulo={sup ? 'De (conta)' : 'Para (conta)'} span={2} dica={outras.length ? undefined : 'Cadastre outra conta (banco, cofre) em Contas e formas.'}>
          <select autoFocus={!conta} required value={conta} onChange={(e) => setConta(Number(e.target.value) || '')} className={INPUT_CLASS}>
            <option value="">Escolha…</option>
            {outras.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </Campo>
        <Campo rotulo="Valor" span={2}><NumberField autoFocus={!!conta} required scale={2} value={valor} onChange={setValor} className={INPUT_CLASS} /></Campo>
        <Campo rotulo="Histórico" span={4}><input maxLength={255} value={historico} onFocus={(e) => e.target.select()} onChange={(e) => setHistorico(e.target.value)} className={INPUT_CLASS} /></Campo>
      </GradeCampos>
    </Janela>
  );
}

/** Uma linha por espécie que está no caixa: normalmente só o dinheiro. Cheque ou outra forma recebida no caixa só é conferida */
function FecharDialog({ sessao, onFechar, onFeito }: Dialogo & { sessao: any }) {
  const { x, aviso } = useSessao(sessao.id);
  const [contado, setContado] = useState<Record<string, string>>({});
  const especies: any[] = x?.especies ?? [];
  // O NumberField não guarda zero: campo vazio vale 0,00, e a diferença fica à vista (no campo e no botão) antes de fechar
  const valor = (e: any) => contado[e.especie] || '0';
  const diferenca = (e: any) => somar([valor(e), -Number(e.saldo)]);
  const total = somar(especies.map(diferenca));
  return (
    <Janela
      titulo={`Fechar caixa · ${sessao.conta_nome}`}
      subtitulo="Conte o que está no caixa. A diferença do dinheiro é lançada em Quebra de caixa."
      largura="max-w-lg"
      onFechar={onFechar}
      confirmar={especies.some(diferenca) ? `Fechar com diferença de R$ ${moeda(total)}` : 'Fechar caixa'}
      tom="perigo"
      desabilitado={!x}
      onConfirmar={async () => {
        const r = await api(`/api/financ/caixa/sessoes/${sessao.id}/fechar`, 'POST', { contagem: especies.map((e) => ({ forma_pagamento_id: e.forma_pagamento_id, forma: e.especie, valor: valor(e) })) });
        onFeito(Number(r.quebra) ? `Caixa fechado com diferença de R$ ${moeda(r.quebra)} no dinheiro.` : 'Caixa fechado sem diferença no dinheiro.');
      }}
    >
      <div className="space-y-4">
        {especies.map((e, i) => (
          <div key={e.especie} className="grid grid-cols-2 gap-5 items-center">
            <Campo rotulo={`${e.especie} contado`} span={2}>
              <NumberField autoFocus={i === 0} scale={2} value={contado[e.especie] ?? ''} onChange={(v) => setContado({ ...contado, [e.especie]: v })} className={INPUT_CLASS} />
            </Campo>
            <div className="col-start-2 -mt-2">
              <Info rotulo="Esperado">R$ {moeda(e.saldo)}</Info>
              <Info rotulo="Diferença" forte cor={diferenca(e) ? 'text-rose-600' : 'text-emerald-600'}>R$ {moeda(diferenca(e))}</Info>
            </div>
          </div>
        ))}
      </div>
      {aviso}
    </Janela>
  );
}

function DetalheDialog({ sessao, onFechar }: { sessao: any; onFechar: () => void }) {
  const { x, aviso } = useSessao(sessao.id);
  return (
    <Janela
      titulo={`${sessao.conta_nome} · ${aberto(sessao) ? 'aberto' : 'fechado'}`}
      subtitulo={`Aberto em ${dataHora(sessao.aberto_em)} por ${sessao.operador_nome ?? ''}${sessao.fechado_em ? ` · fechado em ${dataHora(sessao.fechado_em)}` : ''}${x ? ` · saldo na abertura R$ ${moeda(x.saldo_abertura)} · saldo no fim R$ ${moeda(x.saldo_final)}` : ''}`}
      largura="max-w-5xl"
      onFechar={onFechar}
    >
      <div className="h-[55vh] flex flex-col">
        <ListaCrm<any>
          className="flex-1"
          id="caixa_movimentos"
          linhas={x?.movimentos ?? []}
          carregando={!x}
          chave={(r) => r.id}
          paginar={false}
          ordenavel={false}
          vazio="Nenhum movimento neste caixa."
          colunas={[
            { key: 'criado_em', label: 'Data', alinhar: 'centro', largura: 130, render: (r) => dataHora(r.criado_em) },
            { key: 'historico', label: 'Histórico', largura: 300 },
            { key: 'especie', label: 'Espécie', largura: 110 },
            { key: 'entrada', label: 'Entrada', alinhar: 'numero', largura: 100, render: (r) => (r.tipo === 'entrada' ? moeda(r.valor) : '') },
            { key: 'saida', label: 'Saída', alinhar: 'numero', largura: 100, render: (r) => (r.tipo === 'saida' ? moeda(r.valor) : '') },
            { key: 'saldo', label: 'Saldo', alinhar: 'numero', largura: 110, render: (r) => moeda(r.saldo) },
            { key: 'usuario_login', label: 'Usuário', largura: 110 },
          ]}
        />
      </div>
      {aviso}
    </Janela>
  );
}
