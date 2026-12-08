import { useState } from 'react';
import { CreditCard, Landmark, Settings2 } from 'lucide-react';
import { Abas } from '@/components/Abas';
import Contas from '../cadastros/Contas';
import Formas from './Formas';
import Parametros from './Parametros';

const ABAS = [
  { id: 'contas', rotulo: 'Contas', icone: Landmark, Tela: Contas },
  { id: 'formas', rotulo: 'Formas de pagamento', icone: CreditCard, Tela: Formas },
  { id: 'parametros', rotulo: 'Parâmetros', icone: Settings2, Tela: Parametros },
];

/** Contas financeiras (tela do Pro), formas de pagamento e parâmetros do financeiro */
export default function ContasEFormasPage() {
  const [aba, setAba] = useState(ABAS[0]);
  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      <Abas abas={ABAS} ativa={aba.id} onAtivar={(id) => setAba(ABAS.find((a) => a.id === id)!)} />
      <aba.Tela />
    </div>
  );
}
