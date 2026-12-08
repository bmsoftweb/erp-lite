import React from 'react';
import { INPUT_CLASS } from '@/components/FormCrm';
import { caminhoCategoria, type NaArvore } from '@/lib/categorias';

/**
 * Escolha de categoria: a lista abre com recuo por nível e o campo mostra o caminho inteiro (Bebidas / Refrigerantes).
 * O <button> dentro do select é o conteúdo do campo fechado no select customizável (ver globals.css); navegador sem ele mostra só o nome.
 */
export const SelectCategoria: React.FC<{
  /** Na ordem do arvoreCategorias */
  arvore: NaArvore<{ id?: number; nome: string }>[];
  value: number | null | undefined;
  onChange: (id: number | null) => void;
  vazio?: string;
  /** Não oferece esta nem as de dentro dela */
  fora?: number;
}> = ({ arvore, value, onChange, vazio = '—', fora }) => {
  const caminho = caminhoCategoria(arvore, value) || vazio;
  return (
    <select value={value ?? ''} onChange={(e) => onChange(Number(e.target.value) || null)} className={INPUT_CLASS}>
      <button type="button" className="min-w-0 truncate text-left">{caminho}</button>
      <option value="">{vazio}</option>
      {arvore.filter((c) => !fora || (c.id !== fora && !c.caminho.includes(fora))).map((c) => (
        <option key={c.id} value={c.id}>{' '.repeat(c.caminho.length * 4) + c.nome}</option>
      ))}
    </select>
  );
};
