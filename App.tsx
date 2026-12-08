import React from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Construction } from 'lucide-react';
import { LayoutApp } from '@/components/LayoutApp';
import { MenuFiscalInacessivel } from '@/components/MenuFiscal';
import { MENU } from '@/lib/menu';
import Login from './app/page';
import Painel from './app/painel/page';
import Empresa from './app/empresa/page';
import Usuarios from './app/usuarios/page';
import Pessoas from './app/pessoas/page';
import Vendedores from './app/vendedores/page';
import Planos from './app/planos/page';
import Categorias from './app/categorias/page';
import Atributos from './app/atributos/page';
import Produtos from './app/produtos/page';
import Movimento from './app/movimento/page';
import Entradas from './app/entradas/page';
import Parcelas from './app/parcelas/page';
import Caixa from './app/caixa/page';
import FluxoCaixa from './app/fluxo-caixa/page';
import Relatorios from './app/relatorios/page';
import Contas from './app/contas/page';
import PlanoContas from './app/plano-contas/page';
import ImprimirDav from './app/davs/ImprimirDav';
import TelaDav from './app/davs/TelaDav';
import Intermediadores from './app/intermediadores/page';
import Naturezas from './app/naturezas/page';
import { GruposTributarios } from '@/components/GruposTributarios';

const EmConstrucao: React.FC<{ fase: number }> = ({ fase }) => (
  <div className="flex-1 flex flex-col items-center justify-center gap-3 text-stone-400">
    <Construction className="w-10 h-10" />
    <p className="text-sm font-medium">Tela em construção (fase {fase})</p>
  </div>
);

/** Uma rota por tela; as do menu que ainda não existem (fase) mostram o aviso */
export const App: React.FC = () => (
  <Routes>
    <Route path="/" element={<><Login /><MenuFiscalInacessivel /></>} />
    <Route path="/imprimir-dav/:id" element={<><ImprimirDav /><MenuFiscalInacessivel /></>} />
    <Route element={<LayoutApp />}>
      <Route path="/painel" element={<Painel />} />
      <Route path="/empresa" element={<Empresa />} />
      <Route path="/usuarios" element={<Usuarios />} />
      <Route path="/pessoas" element={<Pessoas />} />
      <Route path="/vendedores" element={<Vendedores />} />
      <Route path="/planos" element={<Planos />} />
      <Route path="/categorias" element={<Categorias />} />
      <Route path="/atributos" element={<Atributos />} />
      <Route path="/produtos" element={<Produtos />} />
      <Route path="/movimento" element={<Movimento />} />
      <Route path="/entradas" element={<Entradas />} />
      <Route path="/orcamentos" element={<TelaDav key="orcamento" tipo="orcamento" />} />
      <Route path="/pedidos" element={<TelaDav key="pedido" tipo="pedido" />} />
      <Route path="/vendas" element={<TelaDav key="venda" tipo="venda" />} />
      <Route path="/intermediadores" element={<Intermediadores />} />
      <Route path="/naturezas" element={<Naturezas />} />
      <Route path="/receber" element={<Parcelas key="receber" lado="receber" />} />
      <Route path="/pagar" element={<Parcelas key="pagar" lado="pagar" />} />
      <Route path="/caixa" element={<Caixa />} />
      <Route path="/fluxo-caixa" element={<FluxoCaixa />} />
      <Route path="/relatorios" element={<Relatorios />} />
      <Route path="/contas" element={<Contas />} />
      <Route path="/plano-contas" element={<PlanoContas />} />
      <Route path="/grupos-tributarios" element={<GruposTributarios />} />
      {MENU.flatMap((g) => g.itens).map((i) => i.fase && <Route key={i.href} path={i.href} element={<EmConstrucao fase={i.fase} />} />)}
    </Route>
    <Route path="*" element={<Navigate to="/" replace />} />
  </Routes>
);
