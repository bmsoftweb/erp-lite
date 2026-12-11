// Login: "Manter Conectado", último usuário e senha lembrada (o navegador embutido não tem cofre de senhas).
// A senha lembrada é só o que o servidor devolve no login (a senha cifrada por ele, presa ao login): não se lê aqui,
// o login manda isto no lugar da senha.
const MANTER = 'lite_manter';
const ULTIMO = 'lite_ultimo_login';
const LEMBRETE = 'lite_lembrete';

/** O acesso ao storage pode lançar exceção (modo privado, bloqueio de cookies) */
function seguro<T>(fn: () => T, padrao: T): T {
  try {
    return fn();
  } catch {
    return padrao;
  }
}

export const manterConectado = () => seguro(() => localStorage.getItem(MANTER) === '1', false);
export const escolherManter = (v: boolean) => seguro(() => localStorage.setItem(MANTER, v ? '1' : '0'), undefined);

export const ultimoLogin = () => seguro(() => localStorage.getItem(ULTIMO) || '', '');
export const guardarLogin = (login: string) => seguro(() => localStorage.setItem(ULTIMO, login), undefined);

export const lembreteDe = (login: string): string =>
  seguro(() => {
    const l = JSON.parse(localStorage.getItem(LEMBRETE) || 'null') as { login: string; lembrete: string } | null;
    return l && l.login === login.trim().toLowerCase() ? l.lembrete : '';
  }, '');

export function guardarLembrete(login: string, lembrete: string | null) {
  seguro(() => {
    if (lembrete) localStorage.setItem(LEMBRETE, JSON.stringify({ login: login.trim().toLowerCase(), lembrete }));
    else localStorage.removeItem(LEMBRETE);
  }, undefined);
}
