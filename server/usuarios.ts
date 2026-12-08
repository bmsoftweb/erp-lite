import bcrypt from 'bcryptjs';
import { Router, type Request } from 'express';
import type { ResultSetHeader } from 'mysql2';
import { rotaAdmin } from './auth.js';
import { flag, texto } from './campos.js';
import { masterPool as pool, transacao } from './db.js';
import { empresaDa, grupoDa } from './empresa.js';
import { falha } from './http.js';
import type { SessionData } from './session.js';

/**
 * Usuários da empresa (sys_usuarios), com dois níveis: admin e user. Os do nível super (BMsoft) não aparecem nem mudam
 * aqui. Perfil, módulos e filiais liberadas são do Pro: a edição não mexe neles.
 */

const MEUS = "empresa_id = ? AND COALESCE(nivel, 'user') <> 'super'";

const codigo = (req: Request): number => {
  const n = Number(req.params.id);
  return Number.isInteger(n) && n > 0 ? n : falha('Usuário inválido.');
};

async function gravar(req: Request, s: SessionData, id: number | null) {
  const b = req.body ?? {};
  if (b.nivel !== 'admin' && b.nivel !== 'user') falha('Informe o nível do usuário.');
  const senha: string = typeof b.senha === 'string' ? b.senha : '';
  if (senha && senha.trim().length < 4) falha('A senha precisa ter pelo menos 4 caracteres.');
  const dados = {
    nome: texto(b.nome, 'Nome', 150, true),
    login: texto(b.login, 'Login', 60, true),
    nivel: b.nivel as 'admin' | 'user',
    ativo: flag(b.ativo),
    // Em branco: na inclusão, o usuário define no primeiro acesso; na edição, não altera
    ...(senha ? { senha_hash: await bcrypt.hash(senha, 10) } : id === null ? { senha_hash: '' } : {}),
  };
  if (id === s.userId && (dados.nivel !== 'admin' || !dados.ativo)) falha('Você não pode mudar o seu próprio nível nem se inativar.');
  const empresa = empresaDa(s);
  try {
    if (id !== null) {
      const [r] = await pool.query<ResultSetHeader>(`UPDATE sys_usuarios SET ? WHERE id = ? AND ${MEUS}`, [dados, id, empresa]);
      return r.affectedRows ? { id } : falha('Usuário não encontrado.', 404);
    }
    return await transacao(async (c) => {
      const [r] = await c.query<ResultSetHeader>('INSERT INTO sys_usuarios SET ?', [{ ...dados, grupo_id: grupoDa(s), empresa_id: empresa }]);
      await c.query('INSERT INTO sys_usuarios_empresas (usuario_id, empresa_id) VALUES (?, ?)', [r.insertId, empresa]);
      return { id: r.insertId };
    });
  } catch (e: any) {
    // O login é único em todo o ERP, não só na empresa
    if (e?.code === 'ER_DUP_ENTRY') falha('Este login já está em uso. Escolha outro (ex.: nome.empresa).', 409);
    throw e;
  }
}

export function createUsuariosRouter() {
  const r = Router();

  r.get('/usuarios', rotaAdmin(async (_req, _res, s) => {
    const [l] = await pool.query(
      `SELECT id, nome, login, COALESCE(nivel, 'user') AS nivel, ativo, DATE_FORMAT(ultimo_acesso, '%Y-%m-%d %H:%i') AS ultimo_acesso
         FROM sys_usuarios WHERE ${MEUS} ORDER BY ativo DESC, nome, login`,
      [empresaDa(s)],
    );
    return l;
  }));
  r.post('/usuarios', rotaAdmin((req, _res, s) => gravar(req, s, null)));
  r.put('/usuarios/:id', rotaAdmin((req, _res, s) => gravar(req, s, codigo(req))));

  /** Exclusão lógica: o usuário aparece nos movimentos que fez */
  r.delete('/usuarios/:id', rotaAdmin(async (req, _res, s) => {
    const id = codigo(req);
    if (id === s.userId) falha('Você não pode inativar o seu próprio usuário.');
    const [x] = await pool.query<ResultSetHeader>(`UPDATE sys_usuarios SET ativo = 0 WHERE id = ? AND ${MEUS}`, [id, empresaDa(s)]);
    if (!x.affectedRows) falha('Usuário não encontrado.', 404);
  }));

  return r;
}
