import type { Request, Response } from 'express';
import { getIronSession } from 'iron-session';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { sessionOptions, SessionData, VALIDADE_MANTER_S } from './session.js';
import { lerRef } from './banco.js';
import { masterPool, dbConfig } from './db.js';

// Login do ERP, usado pela tela de login (/api/login) e pela entrada vinda do Master (/api/entrar):
// sys_usuarios.login + senha_hash (bcrypt; aceita legado texto/md5/sha e converte; senha vazia = primeiro acesso)
const EMPRESA_PADRAO = Number(process.env.ID_EMPRESA) || 1;

const ehBcrypt = (hash: string) => /^\$2[aby]\$/.test(hash);

function senhaConfere(digitada: string, gravada: string): boolean {
  if (!gravada.trim()) return false;
  if (ehBcrypt(gravada)) {
    try {
      if (bcrypt.compareSync(digitada, gravada)) return true;
    } catch {
      // segue para os demais formatos
    }
  }
  if (digitada === gravada) return true;
  return ['md5', 'sha256', 'sha1'].some((alg) => crypto.createHash(alg).update(digitada).digest('hex') === gravada.toLowerCase());
}

const SQL_USUARIO = `
  SELECT u.id, u.login, u.senha_hash, u.empresa_id,
         (SELECT p.nome FROM sys_perfis p WHERE p.id = u.perfil_id) AS perfil
    FROM sys_usuarios u
   WHERE u.ativo = 1 AND LOWER(TRIM(u.login)) = ? LIMIT 1`;

// edicao 'lite' (sys_grupos.config, marcada no Master em Grupos): o grupo usa o BM-ERP Lite (erp-lite), não os módulos
const SQL_FILIAL = `
  SELECT e.id, COALESCE(NULLIF(e.nome_fantasia, ''), e.razao_social) AS nome, e.grupo_id, g.nome AS grupo_nome,
         JSON_UNQUOTE(JSON_EXTRACT(IF(JSON_VALID(g.config), g.config, '{}'), '$.edicao')) AS edicao
    FROM sys_empresas e LEFT JOIN sys_grupos g ON g.id = e.grupo_id`;

export type Filial = { id: number; nome: string; grupo_id: number; grupo_nome: string | null; edicao: string | null };

/** Erro de acesso: a mensagem vai para o usuário */
export class ErroAcesso extends Error {
  constructor(public status: number, mensagem: string) {
    super(mensagem);
  }
}

/**
 * Filiais em que o usuário pode entrar (sys_usuarios_empresas). Sem nenhuma: a empresa do próprio usuário
 * quando ela existe em sys_empresas (a 0 é a de demonstração); senão, a padrão do .env.
 */
async function filiaisDo(u: any): Promise<Filial[]> {
  const [lista]: any = await masterPool.query(
    `${SQL_FILIAL} JOIN sys_usuarios_empresas ue ON ue.empresa_id = e.id WHERE ue.usuario_id = ? AND COALESCE(e.ativo, 1) = 1 ORDER BY e.id`,
    [u.id],
  );
  if (lista.length) return lista;
  const [propria]: any = await masterPool.query(`${SQL_FILIAL} WHERE e.id = ?`, [u.empresa_id]);
  if (propria.length) return propria;
  const [padrao]: any = await masterPool.query(`${SQL_FILIAL} WHERE e.id = ?`, [EMPRESA_PADRAO]);
  return padrao;
}

/** Confere usuário e senha (grava a senha no primeiro acesso) e devolve o usuário e as filiais liberadas */
export async function autenticar(login: string, senha: string): Promise<{ u: any; filiais: Filial[] }> {
  if (!login) throw new ErroAcesso(400, 'Informe o seu usuário.');
  const [rows]: any = await masterPool.query(SQL_USUARIO, [login.toLowerCase()]);
  if (!rows.length) throw new ErroAcesso(401, `O usuário "${login}" não foi localizado ou está inativo.`);

  const u = rows[0];
  const gravada = String(u.senha_hash ?? '');
  if (!gravada.trim() || gravada.toUpperCase() === 'NULL') {
    // Senha em branco no banco = primeiro acesso: grava o que foi digitado em bcrypt
    if (senha.trim().length < 4) throw new ErroAcesso(401, 'Primeiro acesso: defina uma senha com pelo menos 4 caracteres.');
    await masterPool.query('UPDATE sys_usuarios SET senha_hash = ? WHERE id = ?', [bcrypt.hashSync(senha, 10), u.id]);
  } else {
    if (!senhaConfere(senha, gravada)) throw new ErroAcesso(401, 'Usuário/senha inválido(s).');
    // Senha em formato legado passa para bcrypt
    if (!ehBcrypt(gravada)) await masterPool.query('UPDATE sys_usuarios SET senha_hash = ? WHERE id = ?', [bcrypt.hashSync(senha, 10), u.id]).catch(() => {});
  }
  const todas = await filiaisDo(u);
  const filiais = todas.filter((f) => f.edicao !== 'lite');
  if (todas.length && !filiais.length) throw new ErroAcesso(403, 'Sua empresa usa o BM-ERP Lite: entre por ele.');
  if (!filiais.length) throw new ErroAcesso(403, 'Nenhuma empresa liberada para este usuário.');
  return { u, filiais };
}

/**
 * Entrada por link de outro módulo (opção Produtos do erp-vendas): token de 5 min no formato do erp-nfe/erp-nfs,
 * base64url({uid, emp, exp}).assinatura HMAC-SHA256 com o SESSION_SECRET deste app.
 */
export async function entrarPorToken(token: string): Promise<{ u: any; f: Filial }> {
  const [corpo, assinatura] = token.split('.');
  const esperada = crypto.createHmac('sha256', process.env.SESSION_SECRET || '').update(corpo || '').digest();
  const recebida = Buffer.from(assinatura || '', 'base64url');
  if (!corpo || recebida.length !== esperada.length || !crypto.timingSafeEqual(recebida, esperada))
    throw new ErroAcesso(401, 'Link de acesso inválido: abra de novo pelo módulo de origem.');
  const d = JSON.parse(Buffer.from(corpo, 'base64url').toString('utf8'));
  if (!(Number(d.exp) > Date.now())) throw new ErroAcesso(401, 'Link de acesso vencido: abra de novo pelo módulo de origem.');
  const [rows]: any = await masterPool.query(
    `SELECT u.id, u.login, u.empresa_id, (SELECT p.nome FROM sys_perfis p WHERE p.id = u.perfil_id) AS perfil
       FROM sys_usuarios u WHERE u.ativo = 1 AND u.id = ? LIMIT 1`,
    [lerRef(d.uid).id], // o banco do uid já foi aberto pelo bancoDeQuemEntra
  );
  if (!rows.length) throw new ErroAcesso(401, 'Usuário não localizado ou inativo.');
  const f = (await filiaisDo(rows[0])).find((x) => Number(x.id) === Number(d.emp));
  if (!f) throw new ErroAcesso(403, 'Esta empresa não está liberada para o usuário no Estoque.');
  return { u: rows[0], f };
}

/** Abre a sessão do estoque na filial escolhida */
export async function abrirSessao(req: Request, res: Response, u: any, f: Filial, manter = false) {
  await masterPool.query('UPDATE sys_usuarios SET ultimo_acesso = NOW() WHERE id = ?', [u.id]).catch(() => {});
  // manter: o cookie e o selo valem 30 dias (desligado, o padrão do iron-session)
  const opcoes = manter ? { ...sessionOptions, ttl: VALIDADE_MANTER_S, cookieOptions: { ...sessionOptions.cookieOptions, maxAge: VALIDADE_MANTER_S } } : sessionOptions;
  const session = await getIronSession<SessionData>(req, res, opcoes);
  session.userId = Number(u.id);
  session.userName = String(u.login);
  session.empresaId = Number(f.id);
  session.empresaNome = f.nome || `Empresa ${f.id}`;
  session.grupoId = Number(f.grupo_id);
  session.grupoNome = f.grupo_nome || `Grupo ${f.grupo_id}`;
  session.perfil = u.perfil || '';
  // ponytail: o ERP não tem o papel super/admin/operador do estoque antigo; todo usuário ativo entra como admin
  session.role = 'admin';
  session.isLoggedIn = true;
  session.dbConfig = dbConfig;
  await session.save();
  return session;
}

/**
 * UF do PAF-NFC-e que a filial segue (sys_empresas.paf_uf; null = não usa PAF). Cada estado tem os seus requisitos;
 * hoje só o de SC é atendido. Lida a cada chamada: a troca no Master vale na hora, sem novo login.
 */
export async function pafUf(empresaId: number): Promise<string | null> {
  const [[e]]: any = await masterPool.query('SELECT paf_uf FROM sys_empresas WHERE id = ?', [empresaId]).catch((err: any) => {
    // Antes do script extras/2026-11-29_sys_empresas_paf_uf.sql do erp-pdv: o PAF de SC continua ligado, como era
    if (err?.code === 'ER_BAD_FIELD_ERROR') return [[{ paf_uf: 'SC' }]];
    throw err;
  });
  return e?.paf_uf ? String(e.paf_uf).toUpperCase() : null;
}

/**
 * Algum PAF-NFC-e nas filiais do grupo (inativa também: os produtos dela continuam no Arquivo I; para liberar, marque "Não usa"): o cadastro (produtos, grupos tributários) é do grupo, então segue as
 * exigências do PAF se qualquer filial usar; senão uma filial de SC receberia produto incompleto e o Arquivo I travaria.
 */
/** Alguma filial do grupo é bar/restaurante (sys_empresas.paf_restaurante, script extras/2026-12-02_pdv_contas.sql do erp-pdv) */
export async function grupoRestaurante(grupoId: number): Promise<boolean> {
  const [l]: any = await masterPool
    .query('SELECT 1 FROM sys_empresas WHERE grupo_id = ? AND paf_restaurante = 1 LIMIT 1', [grupoId])
    .catch((err: any) => (err?.code === 'ER_BAD_FIELD_ERROR' ? [[]] : Promise.reject(err))); // antes do script: nenhuma
  return l.length > 0;
}

export async function grupoUsaPaf(grupoId: number): Promise<boolean> {
  const [l]: any = await masterPool
    .query('SELECT 1 FROM sys_empresas WHERE grupo_id = ? AND paf_uf IS NOT NULL LIMIT 1', [grupoId])
    .catch((err: any) => {
      // Antes do script extras/2026-11-29_sys_empresas_paf_uf.sql do erp-pdv: o PAF de SC continua valendo, como era
      if (err?.code === 'ER_BAD_FIELD_ERROR') return [[{ 1: 1 }]];
      throw err;
    });
  return l.length > 0;
}
