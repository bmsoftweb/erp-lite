import { falha } from './http.js';

/** Corpo da tela → valor de coluna, validado */
export function texto(v: unknown, rotulo: string, max: number, obrigatorio: true): string;
export function texto(v: unknown, rotulo: string, max: number): string | null;
export function texto(v: unknown, rotulo: string, max: number, obrigatorio = false): string | null {
  const t = typeof v === 'string' ? v.trim() : '';
  if (obrigatorio && !t) falha(`Campo obrigatório: ${rotulo}.`);
  if (t.length > max) falha(`${rotulo}: no máximo ${max} caracteres.`);
  return t || null;
}
export const digitos = (v: unknown) => String(v ?? '').replace(/\D/g, '');
export const flag = (v: unknown): 0 | 1 => (v === true || v === 1 || v === '1' ? 1 : 0);
