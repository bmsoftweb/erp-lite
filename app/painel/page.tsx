import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ArrowDownCircle, ArrowUpCircle, Landmark, Package, ShoppingBag, type LucideIcon } from 'lucide-react';
import Link from '@/lib/link';
import { AvisoErro } from '@/components/AvisoErro';
import { useRefreshDaTela, useUsuario } from '@/components/LayoutApp';
import { api, moeda } from '@/lib/api';
import { somar } from '@/lib/financ';
import { menuDo } from '@/lib/menu';

interface Resumo { vencido: string; qtd_vencido: number; hoje: string; semana: string; mes: string; total: string }
interface Financeiro { receber: Resumo; pagar: Resumo; contas: { id: number; nome: string; saldo: string }[] }
interface Operacao {
  vendas: { hoje: string; qtd_hoje: number; mes: string; qtd_mes: number; mes_anterior: string; pendentes: { pedidos: number; vendas: number } };
  estoque: { com_estoque: number; sem_estoque: number; valor: string };
}

const Linha = ({ rotulo, valor, alerta }: { rotulo: string; valor: string | number; alerta?: boolean }) => (
  <div className="flex items-center justify-between gap-2 py-1 text-xs">
    <span className="text-stone-500 dark:text-stone-400 truncate">{rotulo}</span>
    <span className={`font-semibold tabular-nums whitespace-nowrap ${alerta ? 'text-rose-600 dark:text-rose-400' : ''}`}>{valor}</span>
  </div>
);

const Cartao = ({ titulo, icone: Icone, cor, para, total, children }: { titulo: string; icone: LucideIcon; cor: string; para: string; total: string; children: ReactNode }) => (
  <Link href={para} className="block p-4 rounded-lg border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 hover:border-blue-400 dark:hover:border-blue-500 transition-colors">
    <div className="flex items-center gap-2">
      <Icone className={`w-5 h-5 shrink-0 ${cor}`} />
      <h3 className="text-xs font-semibold">{titulo}</h3>
    </div>
    <p className="my-2 text-lg font-bold tabular-nums whitespace-nowrap">R$ {total}</p>
    {children}
  </Link>
);

const Vencimentos = ({ r }: { r: Resumo }) => (
  <>
    <Linha rotulo={`Vencido (${r.qtd_vencido})`} valor={moeda(r.vencido)} alerta={Number(r.vencido) > 0} />
    <Linha rotulo="Vence hoje" valor={moeda(r.hoje)} />
    <Linha rotulo="Próximos 7 dias" valor={moeda(r.semana)} />
    <Linha rotulo="Próximos 30 dias" valor={moeda(r.mes)} />
  </>
);

/** Números do dia (vendas, financeiro e estoque) e, abaixo, os atalhos das telas por seção */
export default function PainelPage() {
  const { admin } = useUsuario().usuario;
  const [f, setF] = useState<Financeiro | null>(null);
  const [o, setO] = useState<Operacao | null>(null);
  const [erro, setErro] = useState('');
  const carregar = useCallback(() => {
    const falhou = (e: Error) => setErro(e.message);
    void api<Operacao>('/api/painel').then(setO).catch(falhou);
    void api<Financeiro>('/api/financ/painel').then(setF).catch(falhou);
  }, []);
  useEffect(carregar, [carregar]);
  useRefreshDaTela(carregar);

  const saldo = f ? somar(f.contas.map((c) => c.saldo)) : 0;
  const maiores = f ? [...f.contas].sort((a, b) => Math.abs(Number(b.saldo)) - Math.abs(Number(a.saldo))) : [];
  // Com mais de 4 contas, a última linha junta as outras
  const visiveis = maiores.length > 4 ? maiores.slice(0, 3) : maiores;
  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 lg:px-8 space-y-6">
      {o && f && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
          <Cartao titulo="Vendas do mês" icone={ShoppingBag} cor="text-blue-600" para="/vendas" total={moeda(o.vendas.mes)}>
            <Linha rotulo={`Hoje (${o.vendas.qtd_hoje})`} valor={moeda(o.vendas.hoje)} />
            <Linha rotulo="Mês anterior" valor={moeda(o.vendas.mes_anterior)} />
            <Linha rotulo="Pedidos a faturar" valor={o.vendas.pendentes.pedidos} />
            <Linha rotulo="Vendas sem nota" valor={o.vendas.pendentes.vendas} alerta={Number(o.vendas.pendentes.vendas) > 0} />
          </Cartao>
          <Cartao titulo="A receber" icone={ArrowDownCircle} cor="text-emerald-600" para="/receber" total={moeda(f.receber.total)}><Vencimentos r={f.receber} /></Cartao>
          <Cartao titulo="A pagar" icone={ArrowUpCircle} cor="text-rose-600" para="/pagar" total={moeda(f.pagar.total)}><Vencimentos r={f.pagar} /></Cartao>
          <Cartao titulo="Saldo das contas" icone={Landmark} cor="text-amber-600" para="/caixa" total={moeda(saldo)}>
            {visiveis.map((c) => <Linha key={c.id} rotulo={c.nome} valor={moeda(c.saldo)} alerta={Number(c.saldo) < 0} />)}
            {maiores.length > 4 && <Linha rotulo={`Outras ${maiores.length - 3}`} valor={moeda(somar(maiores.slice(3).map((c) => c.saldo)))} />}
            {!maiores.length && <p className="text-xs text-stone-500">Nenhuma conta cadastrada.</p>}
          </Cartao>
          <Cartao titulo="Estoque (a custo médio)" icone={Package} cor="text-cyan-600" para="/movimento" total={moeda(o.estoque.valor)}>
            <Linha rotulo="Itens com estoque" valor={o.estoque.com_estoque} />
            <Linha rotulo="Itens sem estoque" valor={o.estoque.sem_estoque} />
          </Cartao>
        </div>
      )}
      {menuDo(admin).filter((g) => g.titulo !== 'Início').map((g) => (
        <section key={g.titulo}>
          <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">{g.titulo}</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            {g.itens.map(({ name, subtitulo, icon: Icon, href, fase, externo }) => (
              <Link
                key={href}
                href={href}
                {...(externo && { reloadDocument: true, target: '_blank', rel: 'noopener' })}
                className={`flex items-center gap-3 p-3 rounded-lg border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 hover:border-blue-400 dark:hover:border-blue-500 transition-colors ${fase ? 'opacity-50' : ''}`}
              >
                <Icon className="w-5 h-5 shrink-0 text-blue-600 dark:text-blue-400" />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-stone-800 dark:text-stone-100">{name}</span>
                  <span className="block text-[11px] text-stone-500 dark:text-stone-400 truncate">{subtitulo}</span>
                </span>
              </Link>
            ))}
          </div>
        </section>
      ))}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </div>
  );
}
