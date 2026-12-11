import crypto from 'crypto';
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

/** "Manter Conectado": 30 dias (o acessoErp.ts que vem do Pro também usa) */
export const VALIDADE_MANTER_S = 30 * 24 * 60 * 60;

/**
 * Senha lembrada no login (o navegador embutido não tem cofre de senhas): a senha cifrada aqui (AES-256-GCM, chave
 * derivada do SESSION_SECRET), presa ao login. O navegador guarda só isto, que só serve para entrar neste app.
 */
const CHAVE_LEMBRETE = crypto.createHash('sha256').update(`bmlite-lembrete:${secret}`).digest();

export function cifrarLembrete(login: string, senha: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', CHAVE_LEMBRETE, iv);
  const dados = Buffer.concat([c.update(`lembrete:${login.trim().toLowerCase()}:${senha}`, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), dados]).toString('base64url');
}

/** A senha do lembrete, se ele for deste login; senão null */
export function abrirLembrete(login: string, lembrete: string): string | null {
  try {
    const b = Buffer.from(lembrete, 'base64url');
    const d = crypto.createDecipheriv('aes-256-gcm', CHAVE_LEMBRETE, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    const t = Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
    const prefixo = `lembrete:${login.trim().toLowerCase()}:`;
    return t.startsWith(prefixo) ? t.slice(prefixo.length) : null;
  } catch {
    return null;
  }
}

/** Antes de tudo que consulta o banco: a requisição inteira roda no banco do usuário, que o login gravou na sessão */
export async function bancoDaSessao(req: Request, res: Response, next: NextFunction) {
  try {
    const s = await getIronSession<SessionData>(req, res, sessionOptions);
    comBanco(s.isLoggedIn ? s.dbConfig?.database : null, next);
  } catch (err) {
    next(err);
  }
}
