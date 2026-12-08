import {
  ArrowDownCircle, ArrowLeftRight, ArrowUpCircle, Building2, CalendarClock, ClipboardList, Contact, FileBarChart, FileCheck2, FileInput, FileSignature,
  FileText, HandCoins, Landmark, LayoutDashboard, ListTree, Package, Percent, Scale, ShoppingBag, SlidersHorizontal, Tags, TrendingUp, UserCog, Users, Wallet, type LucideIcon,
} from 'lucide-react';

export interface ItemMenu {
  name: string;
  subtitulo: string;
  icon: LucideIcon;
  href: string;
  /** Só o administrador vê e abre */
  admin?: boolean;
  /** Ainda não construída: fase do extras/PLANO.md em que entra. Tirar quando a tela ficar pronta */
  fase?: number;
  /** Abre em aba nova: href é a rota da API que redireciona para o emissor */
  externo?: boolean;
}

/** Menu do sistema, uma seção por área. Daqui saem também os títulos das telas, as rotas em construção e os atalhos do Painel */
export const MENU: { titulo: string; admin?: boolean; itens: ItemMenu[] }[] = [
  { titulo: 'Início', itens: [{ name: 'Painel', subtitulo: 'Vendas, financeiro e estoque de hoje', icon: LayoutDashboard, href: '/painel' }] },
  {
    titulo: 'Vendas',
    itens: [
      { name: 'Orçamentos', subtitulo: 'Propostas para o cliente; aprovado, vira pedido', icon: FileText, href: '/orcamentos' },
      { name: 'Pedidos', subtitulo: 'Pedidos de venda a faturar', icon: ClipboardList, href: '/pedidos' },
      { name: 'Vendas', subtitulo: 'Vendas e emissão da nota', icon: ShoppingBag, href: '/vendas' },
    ],
  },
  {
    titulo: 'Compras',
    itens: [{ name: 'Notas de entrada', subtitulo: 'Nota do fornecedor por XML, digitada ou buscada na SEFAZ', icon: FileInput, href: '/entradas' }],
  },
  {
    titulo: 'Estoque',
    itens: [
      { name: 'Movimento', subtitulo: 'Entradas, saídas, ajustes e perdas', icon: ArrowLeftRight, href: '/movimento' },
    ],
  },
  {
    titulo: 'Financeiro',
    itens: [
      { name: 'Contas a receber', subtitulo: 'Parcelas de clientes', icon: ArrowDownCircle, href: '/receber' },
      { name: 'Contas a pagar', subtitulo: 'Parcelas de fornecedores', icon: ArrowUpCircle, href: '/pagar' },
      { name: 'Contas e caixa', subtitulo: 'Movimento das contas, transferências e caixa do dia', icon: Wallet, href: '/caixa' },
      { name: 'Fluxo de caixa', subtitulo: 'Realizado e previsto', icon: TrendingUp, href: '/fluxo-caixa' },
      { name: 'Relatórios', subtitulo: 'DRE, vencidos e extrato por pessoa', icon: FileBarChart, href: '/relatorios' },
    ],
  },
  {
    titulo: 'Cadastros',
    itens: [
      { name: 'Pessoas', subtitulo: 'Clientes, fornecedores e transportadoras', icon: Contact, href: '/pessoas' },
      { name: 'Produtos', subtitulo: 'Produtos e serviços, com variações de cor e tamanho', icon: Package, href: '/produtos' },
      { name: 'Vendedores', subtitulo: 'Quem vende', icon: Users, href: '/vendedores' },
      { name: 'Planos de pagamento', subtitulo: 'Parcelas e intervalos', icon: CalendarClock, href: '/planos' },
      { name: 'Categorias e marcas', subtitulo: 'Categorias, marcas e unidades dos produtos', icon: Tags, href: '/categorias' },
      { name: 'Atributos', subtitulo: 'Cor, tamanho e outras características das variações', icon: SlidersHorizontal, href: '/atributos' },
      { name: 'Contas e formas', subtitulo: 'Contas financeiras, formas de pagamento e parâmetros do financeiro', icon: Landmark, href: '/contas', admin: true },
      { name: 'Plano de contas', subtitulo: 'Classificação das receitas e despesas', icon: ListTree, href: '/plano-contas', admin: true },
    ],
  },
  {
    titulo: 'Fiscal',
    itens: [
      { name: 'Grupos tributários', subtitulo: 'A tributação que o produto leva para a nota', icon: Percent, href: '/grupos-tributarios' },
      { name: 'Naturezas de operação', subtitulo: 'Venda, devolução, remessa e outras', icon: Scale, href: '/naturezas' },
      { name: 'Intermediadores', subtitulo: 'Maquininha, banco, marketplace ou a própria loja: vão no pagamento da nota', icon: HandCoins, href: '/intermediadores' },
      { name: 'NF-e e NFC-e', subtitulo: 'Notas de produto e cupons (abre o emissor)', icon: FileCheck2, href: '/api/abrir/nfe', externo: true },
      { name: 'NFS-e', subtitulo: 'Notas de serviço (abre o emissor)', icon: FileSignature, href: '/api/abrir/nfs', externo: true },
    ],
  },
  {
    titulo: 'Configurações',
    admin: true,
    itens: [
      { name: 'Empresa', subtitulo: 'Dados da empresa, certificado digital e e-mail', icon: Building2, href: '/empresa' },
      { name: 'Usuários', subtitulo: 'Quem entra no sistema', icon: UserCog, href: '/usuarios' },
    ],
  },
];

export const menuDo = (admin: boolean) => MENU.filter((g) => admin || !g.admin).map((g) => ({ ...g, itens: g.itens.filter((i) => admin || !i.admin) }));
