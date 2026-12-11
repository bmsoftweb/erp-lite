import { Router, type NextFunction, type Request, type Response } from 'express';
import { getIronSession } from 'iron-session';
import { grupoUsaPaf, pafUf } from './acessoErp.js';
import { abrirSessao, autenticar, ErroAcesso } from './acessoLogin.js';
import { bancoDeQuemEntra } from './banco.js';
import { masterPool as pool } from './db.js';
import { empresaDa, grupoDa } from './empresa.js';
import { falha, rota } from './http.js';
import { abrirLembrete, cifrarLembrete, sessionOptions, type SessionData } from './session.js';

/**
 * Login direto, sem Master: usuário do ERP (sys_usuarios), com as regras de senha do Pro (server/acessoLogin.ts).
 * O banco do ERP sai do login (server/banco.ts) e vai na sessão.
 * O Lite trabalha com uma empresa: entra sempre na do usuário (sys_usuarios.empresa_id), sem perguntar a filial.
 */

// Listas e formulários do Lite dentro de sys_usuarios.config_listas (JSON dividido com os módulos do Pro)
const CHAVE_LISTAS = 'lite_listas';

async function configListas(userId: number): Promise<Record<string, unknown>> {
  const [[u]]: any = await pool.query('SELECT config_listas FROM sys_usuarios WHERE id = ?', [userId]);
  // JSON ilegível falha em vez de virar {}: a gravação seguinte apagaria as preferências dos outros módulos
  const obj = JSON.parse(u?.config_listas || '{}');
  return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : falha('Configuração de listas inválida no banco.', 500);
}

export function createAuthRouter() {
  const r = Router();

  r.post('/login', bancoDeQuemEntra(pool), async (req: Request, res: Response) => {
    try {
      const login = String(req.body?.login ?? '').trim();
      // lembrete: a senha lembrada no navegador (cifrada por aqui), no lugar da senha digitada
      const lembrete = typeof req.body?.lembrete === 'string' ? req.body.lembrete : '';
      const senha = lembrete ? abrirLembrete(login, lembrete) : typeof req.body?.senha === 'string' ? req.body.senha : '';
      if (senha === null) throw new ErroAcesso(401, 'A senha lembrada não vale mais: digite a senha.');
      const { u, filiais } = await autenticar(login, senha);
      const empresa = filiais.find((f) => Number(f.id) === Number(u.empresa_id));
      if (!empresa) throw new ErroAcesso(403, 'A empresa do seu usuário não está liberada. Fale com o administrador.');
      // Manter Conectado: o cookie vale 30 dias (abrirSessao, que vem do Pro)
      await abrirSessao(req, res, u, empresa, req.body?.manter === true);
      res.json({ success: true, lembrete: cifrarLembrete(login, senha) });
    } catch (e) {
      if (e instanceof ErroAcesso) return void res.status(e.status).json({ error: e.message });
      console.error('Login:', e);
      res.status(500).json({ error: 'Não foi possível entrar agora. Tente novamente.' });
    }
  });

  r.post('/logout', async (req: Request, res: Response) => {
    (await getIronSession<SessionData>(req, res, sessionOptions)).destroy();
    res.json({ success: true });
  });

  return r;
}

/** Rotas do usuário logado: ficam depois do conferirUsuario */
export function createContaRouter() {
  const r = Router();

  // pafUf e grupoPaf: lidos pelo lib/paf.tsx (o que o cadastro de produto exige)
  r.get('/user', rota(async (_req, res, s) => ({
    userName: s.userName,
    empresaNome: s.empresaNome,
    admin: ehAdmin(res),
    pafUf: await pafUf(empresaDa(s)),
    grupoPaf: await grupoUsaPaf(grupoDa(s)),
  })));

  r.get('/user/config-listas', rota(async (_req, _res, s) => (await configListas(s.userId!))[CHAVE_LISTAS] ?? {}));

  r.put('/user/config-listas', rota(async (req, _res, s) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) falha('Configuração inválida.');
    const texto = JSON.stringify({ ...(await configListas(s.userId!)), [CHAVE_LISTAS]: req.body });
    if (texto.length > 60_000) falha('Configuração muito grande.');
    await pool.query('UPDATE sys_usuarios SET config_listas = ? WHERE id = ?', [texto, s.userId]);
  }));

  return r;
}

/**
 * Em toda chamada, relê o usuário e a empresa: inativado ou trocado de empresa ou de nível vale na hora, sem esperar o
 * próximo login. O nível atual fica em res.locals.nivel e no role da sessão.
 */
export async function conferirUsuario(req: Request, res: Response, next: NextFunction) {
  try {
    const s = await getIronSession<SessionData>(req, res, sessionOptions);
    if (!s.isLoggedIn) return void res.status(401).json({ error: 'Sessão expirada. Entre novamente.' });
    const [[u]]: any = await pool.query(
      `SELECT u.nivel FROM sys_usuarios u JOIN sys_empresas e ON e.id = u.empresa_id
        WHERE u.id = ? AND u.ativo = 1 AND u.empresa_id = ? AND COALESCE(e.ativo, 1) = 1`,
      [s.userId, s.empresaId],
    );
    if (!u) {
      s.destroy();
      return void res.status(401).json({ error: 'Seu acesso foi desativado. Fale com o administrador.' });
    }
    res.locals.nivel = u.nivel || 'user';
    // Os routers do Pro decidem pelo role da sessão: se o nível mudou, regrava o cookie e vale já nesta chamada
    if (s.role !== res.locals.nivel) {
      s.role = res.locals.nivel;
      await s.save();
      req.headers.cookie = [res.getHeader('set-cookie')].flat().pop()!.toString().split(';')[0];
    }
    next();
  } catch (e) {
    console.error('Sessão:', e);
    res.status(503).json({ error: 'Banco de dados indisponível. Tente novamente.' });
  }
}

export const ehAdmin = (res: Response) => res.locals.nivel === 'admin' || res.locals.nivel === 'super';

/** Rota só para administrador */
export const rotaAdmin = (fn: (req: Request, res: Response, s: SessionData) => Promise<unknown>) =>
  rota(async (req, res, s) => (ehAdmin(res) ? fn(req, res, s) : falha('Acesso restrito a administradores.', 403)));
