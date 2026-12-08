import type { LucideIcon } from 'lucide-react';

export interface Aba { id: string; rotulo: string; icone: LucideIcon }

/** Abas no alto da tela (cadastros e telas que juntam mais de um assunto) */
export function Abas({ abas, ativa, onAtivar }: { abas: readonly Aba[]; ativa: string; onAtivar: (id: string) => void }) {
  return (
    <div role="tablist" className="shrink-0 flex border-b border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900">
      {abas.map((a) => (
        <button
          key={a.id}
          type="button"
          role="tab"
          aria-selected={a.id === ativa}
          onClick={() => onAtivar(a.id)}
          className={`inline-flex items-center gap-1.5 h-9 px-4 text-xs font-medium border-b-2 cursor-pointer ${a.id === ativa ? 'border-blue-600 text-blue-600 dark:text-blue-400' : 'border-transparent text-stone-500 hover:text-stone-800 dark:hover:text-stone-200'}`}
        >
          <a.icone className="w-3.5 h-3.5" />
          {a.rotulo}
        </button>
      ))}
    </div>
  );
}
