import { ehAdmin, PERMISSOES, type Permissao } from './comumPro.js';
import { falha } from './http.js';
import type { SessionData } from './session.js';

/**
 * O comum.ts do erp-financ (server/comumPro.ts, sincronizado) com a permissão do Lite: dois níveis, sem perfil.
 * Todo usuário baixa, lança, transfere e opera o caixa; estornar e dispensar encargos é do administrador.
 * Período fechado e contas com lista de usuários seguem a regra do Pro.
 */
export * from './comumPro.js';

const DE_TODOS: Permissao[] = ['baixar', 'movimentar'];

export const pode = async (s: SessionData, chave: Permissao) => ehAdmin(s) || DE_TODOS.includes(chave);

export async function exigir(s: SessionData, chave: Permissao) {
  if (!(await pode(s, chave))) falha(`Só administradores: ${PERMISSOES[chave].nome}.`, 403);
}
