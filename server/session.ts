import type { NextFunction, Request, Response } from 'express';
import { getIronSession, type SessionOptions } from 'iron-session';
import { comBanco } from './banco.js';

/** Mesmos campos dos módulos do Pro: o abrirSessao do server/acessoLogin.ts (sincronizado) preenche */
export interface SessionData {
  userId?: number;
  userName?: string;
  /** Empresa do usuário (sys_empresas.id): no Lite é uma só */
  empresaId?: number;
  empresaNome?: string;
  /** Grupo da empresa (sys_grupos.id): os cadastros são do grupo */
  grupoId?: number;
  grupoNome?: string;
  perfil?: string;
  /** sys_usuarios.nivel; o conferirUsuario (server/auth.ts) mantém igual ao do banco */
  role?: string;
  isLoggedIn: boolean;
  dbConfig?: { host: string; port: number; user: string; database: string };
}

// Sem segredo no .env o app não sobe: um valor padrão no código permitiria forjar o cookie de sessão
const secret = process.env.SESSION_SECRET;
if (!secret || secret.length < 32) throw new Error('SESSION_SECRET não definido (ou com menos de 32 caracteres) no .env.');

export const sessionOptions: SessionOptions = {
  password: secret,
  cookieName: 'bm_lite_sessao',
  // O Lite não abre dentro de outro site (não há Master): o cookie não precisa de SameSite=None
  cookieOptions: { secure: process.env.NODE_ENV === 'production', sameSite: 'lax', httpOnly: true, path: '/' },
};

/** Antes de tudo que consulta o banco: a requisição inteira roda no banco do usuário, que o login gravou na sessão */
export async function bancoDaSessao(req: Request, res: Response, next: NextFunction) {
  try {
    const s = await getIronSession<SessionData>(req, res, sessionOptions);
    comBanco(s.isLoggedIn ? s.dbConfig?.database : null, next);
  } catch (err) {
    next(err);
  }
}
