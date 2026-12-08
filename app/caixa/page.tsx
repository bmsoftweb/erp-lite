import { useState } from 'react';
import { ArrowLeftRight, Wallet } from 'lucide-react';
import { Abas } from '@/components/Abas';
import Movimentos from './Movimentos';
import Sessoes from './Sessoes';

const ABAS = [
  { id: 'movimentos', rotulo: 'Movimento das contas', icone: ArrowLeftRight, Tela: Movimentos },
  { id: 'caixa', rotulo: 'Caixa do dia', icone: Wallet, Tela: Sessoes },
];

/** Contas e caixa: extrato das contas com lançamento e transferência; abertura e fechamento do caixa */
export default function ContasECaixaPage() {
  const [aba, setAba] = useState(ABAS[0]);
  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      <Abas abas={ABAS} ativa={aba.id} onAtivar={(id) => setAba(ABAS.find((a) => a.id === id)!)} />
      <aba.Tela />
    </div>
  );
}
