import { Router, type Request } from 'express';
import type { PoolConnection, ResultSetHeader } from 'mysql2/promise';
import { texto } from './campos.js';
import { masterPool as pool, transacao } from './db.js';
import { grupoDa } from './empresa.js';
import { falha, idOuNull, rota } from './http.js';

/**
 * Cadastros simples dos produtos, todos do grupo: categorias, marcas, unidades e atributos (com os valores).
 * Exclusão lógica onde a tabela tem `ativo`; em uso por produto, não exclui.
 */

const codigo = (req: Request): number => idOuNull(req.params.id) ?? falha('Registro inválido.');

const TIPOS_UNIDADE = ['unidade', 'peso', 'volume', 'comprimento', 'area'];

interface Tabela {
  nome: string;
  tabela: string;
  select: string;
  ordem: string;
  /** Coluna que não se repete no grupo */
  chave: string;
  /** Tem a coluna `ativo`: excluir inativa, e incluir de novo a mesma chave reativa */
  ativo: boolean;
  /** Coluna de cad_produtos que aponta para cá */
  uso: string;
  ler: (b: any, grupo: number, id: number | null) => Promise<Record<string, unknown>> | Record<string, unknown>;
}

const TABELAS: Record<string, Tabela> = {
  categorias: {
    nome: 'Categoria', tabela: 'cad_produtos_categorias', select: 'id, nome, descricao, categoria_pai', ordem: 'nome', chave: 'nome', ativo: true, uso: 'categoria_id',
    ler: async (b, grupo, id) => ({ nome: texto(b?.nome, 'Nome', 120, true), descricao: texto(b?.descricao, 'Descrição', 1000), categoria_pai: await categoriaPai(idOuNull(b?.categoria_pai), grupo, id) }),
  },
  marcas: {
    nome: 'Marca', tabela: 'cad_produtos_marcas', select: 'id, descricao AS nome', ordem: 'descricao', chave: 'descricao', ativo: false, uso: 'marca_id',
    ler: (b) => ({ descricao: texto(b?.nome, 'Nome', 50, true) }),
  },
  unidades: {
    nome: 'Unidade', tabela: 'cad_produtos_unidades_medida', select: 'id, sigla, nome, tipo', ordem: 'sigla', chave: 'sigla', ativo: true, uso: 'unidade_id',
    ler: (b) => {
      if (!TIPOS_UNIDADE.includes(b?.tipo)) falha('Informe o tipo da unidade.');
      // 6 é o limite de uCom na NF-e
      return { sigla: texto(b?.sigla, 'Sigla', 6, true).toUpperCase(), nome: texto(b?.nome, 'Nome', 60, true), tipo: b.tipo };
    },
  },
};

/** A categoria pai tem de ser do grupo e não pode ser a própria nem uma de dentro dela */
async function categoriaPai(pai: number | null, grupo: number, id: number | null): Promise<number | null> {
  const vistos = new Set<number>();
  for (let atual = pai; atual; ) {
    if (atual === id) falha('Uma categoria não pode ficar dentro dela mesma.');
    if (vistos.has(atual)) break; // ciclo antigo no banco
    vistos.add(atual);
    const [[c]]: any = await pool.query('SELECT categoria_pai, ativo FROM cad_produtos_categorias WHERE id = ? AND grupo_id = ?', [atual, grupo]);
    if (!c || (atual === pai && !c.ativo)) falha('Categoria principal não encontrada.');
    atual = c.categoria_pai;
  }
  return pai;
}

async function gravar(t: Tabela, req: Request, grupo: number, id: number | null) {
  const dados = await t.ler(req.body, grupo, id);
  const ativa = t.ativo ? ', ativo' : '';
  const [[igual]]: any = await pool.query(
    `SELECT id${ativa} FROM ${t.tabela} WHERE grupo_id = ? AND ${t.chave} = ? AND id <> ?${t.ativo ? ' ORDER BY ativo DESC' : ''} LIMIT 1`,
    [grupo, dados[t.chave], id ?? 0],
  );
  if (igual && (!t.ativo || igual.ativo)) falha(`${t.nome} já cadastrada.`, 409);
  if (id !== null) {
    if (igual) falha(`Já existe uma ${t.nome.toLowerCase()} excluída com esse nome. Para usá-la, inclua de novo.`, 409);
    const [r] = await pool.query<ResultSetHeader>(`UPDATE ${t.tabela} SET ? WHERE id = ? AND grupo_id = ?${t.ativo ? ' AND ativo = 1' : ''}`, [dados, id, grupo]);
    return r.affectedRows ? { id } : falha(`${t.nome} não encontrada.`, 404);
  }
  if (igual) {
    // A excluída volta com os dados da tela (a chave é única no grupo, contando as inativas)
    if (t.tabela === 'cad_produtos_categorias') await categoriaPai(idOuNull(dados.categoria_pai), grupo, igual.id);
    await pool.query(`UPDATE ${t.tabela} SET ?, ativo = 1 WHERE id = ?`, [dados, igual.id]);
    return { id: igual.id };
  }
  const [r] = await pool.query<ResultSetHeader>(`INSERT INTO ${t.tabela} SET ?`, [{ ...dados, grupo_id: grupo }]);
  return { id: r.insertId };
}

interface Valor { id: number | null; valor: string; codigo_hex: string | null }

function lerValores(lista: unknown): Valor[] {
  if (!Array.isArray(lista) || !lista.length) falha('Informe pelo menos um valor (ex.: P, M, G).');
  if ((lista as unknown[]).length > 200) falha('No máximo 200 valores por atributo.');
  const vistos = new Set<string>();
  return (lista as any[]).map((v) => {
    const valor = texto(v?.valor, 'Valor', 100, true);
    const k = valor.toLowerCase();
    if (vistos.has(k)) falha(`Valor repetido: ${valor}.`);
    vistos.add(k);
    const hex = String(v?.codigo_hex ?? '').trim();
    if (hex && !/^#[0-9a-f]{6}$/i.test(hex)) falha(`Cor inválida em ${valor}.`);
    return { id: idOuNull(v?.id), valor, codigo_hex: hex || null };
  });
}

/** Grava a lista inteira de valores: os que saíram são apagados (a tabela não tem `ativo`), se nenhuma variação usar */
async function gravarValores(c: PoolConnection, atributo: number, valores: Valor[]) {
  const [atuais]: any = await c.query('SELECT id, valor FROM cad_produtos_atributos_valores WHERE atributo_id = ? FOR UPDATE', [atributo]);
  const ids = new Set<number>(atuais.map((a: any) => a.id));
  for (const v of valores) if (v.id && !ids.has(v.id)) falha(`O valor ${v.valor} não é deste atributo.`);
  const ficam = new Set(valores.map((v) => v.id));
  for (const a of atuais.filter((x: any) => !ficam.has(x.id))) {
    const [[uso]]: any = await c.query('SELECT 1 FROM cad_produtos_variante_atributos WHERE atributo_valor_id = ? LIMIT 1', [a.id]);
    if (uso) falha(`O valor ${a.valor} está em uso por variações de produtos: não pode ser excluído.`, 409);
    await c.query('DELETE FROM cad_produtos_atributos_valores WHERE id = ?', [a.id]);
  }
  for (const { id, ...v } of valores) {
    if (id) await c.query('UPDATE cad_produtos_atributos_valores SET ? WHERE id = ?', [v, id]);
    else await c.query('INSERT INTO cad_produtos_atributos_valores SET ?', [{ ...v, atributo_id: atributo }]);
  }
}

async function gravarAtributo(req: Request, grupo: number, id: number | null) {
  const nome = texto(req.body?.nome, 'Nome', 60, true);
  const valores = lerValores(req.body?.valores);
  try {
    return await transacao(async (c) => {
      const [[igual]]: any = await c.query('SELECT id, ativo FROM cad_produtos_atributos WHERE grupo_id = ? AND nome = ? AND id <> ? FOR UPDATE', [grupo, nome, id ?? 0]);
      if (igual && (igual.ativo || id !== null)) falha(igual.ativo ? 'Atributo já cadastrado.' : 'Já existe um atributo excluído com esse nome. Para usá-lo, inclua de novo.', 409);
      let alvo = id ?? igual?.id ?? null;
      if (alvo === null) {
        const [r] = await c.query<ResultSetHeader>('INSERT INTO cad_produtos_atributos SET ?', [{ grupo_id: grupo, nome, ativo: 1 }]);
        alvo = r.insertId;
      } else if (id !== null) {
        const [r] = await c.query<ResultSetHeader>('UPDATE cad_produtos_atributos SET nome = ? WHERE id = ? AND grupo_id = ? AND ativo = 1', [nome, id, grupo]);
        if (!r.affectedRows) falha('Atributo não encontrado.', 404);
      } else {
        // Volta o excluído: os valores antigos continuam (variações antigas podem usá-los); os da tela que já existem são os mesmos
        await c.query('UPDATE cad_produtos_atributos SET nome = ?, ativo = 1 WHERE id = ?', [nome, alvo]);
        const [antigos]: any = await c.query('SELECT id, valor, codigo_hex FROM cad_produtos_atributos_valores WHERE atributo_id = ?', [alvo]);
        for (const a of antigos) {
          const v = valores.find((x) => x.valor.toLowerCase() === a.valor.toLowerCase());
          if (v) v.id = a.id;
          else valores.push(a);
        }
      }
      await gravarValores(c, alvo, valores);
      return { id: alvo };
    });
  } catch (e: any) {
    if (e?.code === 'ER_DUP_ENTRY') falha('Valor ou atributo repetido.', 409);
    throw e;
  }
}

export function createTabelasRouter() {
  const r = Router();

  for (const [rotaNome, t] of Object.entries(TABELAS)) {
    r.get(`/${rotaNome}`, rota(async (_req, _res, s) => {
      const [l] = await pool.query(`SELECT ${t.select} FROM ${t.tabela} WHERE grupo_id = ?${t.ativo ? ' AND ativo = 1' : ''} ORDER BY ${t.ordem}`, [grupoDa(s)]);
      return l;
    }));
    r.post(`/${rotaNome}`, rota((req, _res, s) => gravar(t, req, grupoDa(s), null)));
    r.put(`/${rotaNome}/:id`, rota((req, _res, s) => gravar(t, req, grupoDa(s), codigo(req))));
    r.delete(`/${rotaNome}/:id`, rota(async (req, _res, s) => {
      const id = codigo(req);
      const grupo = grupoDa(s);
      // Sem `ativo` a linha é apagada de verdade: aí os produtos inativos também contam
      const [[uso]]: any = await pool.query(`SELECT COUNT(*) AS n FROM cad_produtos WHERE grupo_id = ? AND ${t.uso} = ?${t.ativo ? ' AND ativo = 1' : ''}`, [grupo, id]);
      if (Number(uso.n)) falha(`${t.nome} em uso por ${uso.n} produto(s): não pode ser excluída.`, 409);
      if (rotaNome === 'categorias') {
        const [[filha]]: any = await pool.query('SELECT nome FROM cad_produtos_categorias WHERE categoria_pai = ? AND ativo = 1 LIMIT 1', [id]);
        if (filha) falha(`A categoria ${filha.nome} está dentro desta: mude-a ou exclua-a antes.`, 409);
      }
      const [x] = await pool.query<ResultSetHeader>(t.ativo ? `UPDATE ${t.tabela} SET ativo = 0 WHERE id = ? AND grupo_id = ? AND ativo = 1` : `DELETE FROM ${t.tabela} WHERE id = ? AND grupo_id = ?`, [id, grupo]);
      if (!x.affectedRows) falha(`${t.nome} não encontrada.`, 404);
    }));
  }

  r.get('/atributos', rota(async (_req, _res, s) => {
    const [l]: any = await pool.query(
      `SELECT a.id, a.nome, v.id AS valor_id, v.valor, v.codigo_hex FROM cad_produtos_atributos a
         LEFT JOIN cad_produtos_atributos_valores v ON v.atributo_id = a.id
        WHERE a.grupo_id = ? AND a.ativo = 1 ORDER BY a.nome, a.id, v.id`,
      [grupoDa(s)],
    );
    const atributos = new Map<number, { id: number; nome: string; valores: Valor[] }>();
    for (const x of l) {
      const a = atributos.get(x.id) ?? { id: x.id as number, nome: x.nome as string, valores: [] as Valor[] };
      if (x.valor_id) a.valores.push({ id: x.valor_id, valor: x.valor, codigo_hex: x.codigo_hex });
      atributos.set(x.id, a);
    }
    return [...atributos.values()];
  }));
  r.post('/atributos', rota((req, _res, s) => gravarAtributo(req, grupoDa(s), null)));
  r.put('/atributos/:id', rota((req, _res, s) => gravarAtributo(req, grupoDa(s), codigo(req))));
  r.delete('/atributos/:id', rota(async (req, _res, s) => {
    const id = codigo(req);
    const [[uso]]: any = await pool.query(
      'SELECT COUNT(*) AS n FROM cad_produtos_atributos_produtos ap JOIN cad_produtos p ON p.id = ap.produto_id WHERE ap.atributo_id = ? AND p.grupo_id = ? AND p.ativo = 1',
      [id, grupoDa(s)],
    );
    if (Number(uso.n)) falha(`Atributo em uso por ${uso.n} produto(s): não pode ser excluído.`, 409);
    const [x] = await pool.query<ResultSetHeader>('UPDATE cad_produtos_atributos SET ativo = 0 WHERE id = ? AND grupo_id = ? AND ativo = 1', [id, grupoDa(s)]);
    if (!x.affectedRows) falha('Atributo não encontrado.', 404);
  }));

  return r;
}
