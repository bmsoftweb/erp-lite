import { Router } from 'express';
import type { IronSession } from 'iron-session';
import nodemailer from 'nodemailer';
import { TIPOS_ATUACAO, UFS } from '../lib/listas.js';
import { rotaAdmin } from './auth.js';
import { digitos, flag, texto } from './campos.js';
import { carregarPfx, type InfoCertificado } from './certificado.js';
import { masterPool as pool } from './db.js';
import { empresaDa } from './empresa.js';
import { falha } from './http.js';
import type { SessionData } from './session.js';

/**
 * Configurações da empresa do usuário, o que no Pro fica no erp-master: dados (sys_empresas), certificado A1
 * (sys_empresas_certificados, lido pelo erp-nfe e pelo erp-nfs) e e-mail (sys_empresas_smtp). Mesmas tabelas e regras.
 * O CNPJ não muda aqui: identifica o cliente e o emitente das notas, e só a BMsoft troca.
 * Nenhuma rota devolve o arquivo do certificado nem senhas.
 */

/** Data do certificado no horário de Brasília, como o MySQL grava ("aaaa-mm-dd hh:mm:ss") */
const dataBrasilia = (d: Date) => d.toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' });

// O Lite tem uma conta de e-mail só, a 'padrao': é a que todo módulo usa quando não há outra da finalidade dele
const FINALIDADE = 'padrao';

/** Senha em branco mantém a gravada (fica de fora) */
function lerSmtp(b: any) {
  const usa_ssl = flag(b?.usa_ssl);
  const porta = Number(b?.porta) || (usa_ssl ? 465 : 587);
  if (!Number.isInteger(porta) || porta < 1 || porta > 65535) falha('Porta inválida.');
  const senha: string = typeof b?.senha === 'string' ? b.senha : '';
  if (senha.length > 255) falha('Senha: no máximo 255 caracteres.');
  return {
    host: texto(b?.host, 'Servidor SMTP', 255, true),
    porta,
    usuario: texto(b?.usuario, 'Usuário', 255),
    remetente: texto(b?.remetente, 'Remetente', 255),
    responder_para: texto(b?.responder_para, 'Responder para', 255),
    usa_ssl,
    usa_tls: flag(b?.usa_tls),
    ...(senha ? { senha } : {}),
  };
}

export function createEmpresaRouter() {
  const r = Router();

  r.get('/empresa', rotaAdmin(async (_req, _res, s) => {
    const [[e]]: any = await pool.query(
      `SELECT id, razao_social, nome_fantasia, cnpj, inscricao_estadual, inscricao_municipal, tipo_atuacao, cep, logradouro, numero,
              complemento, bairro, cidade, uf, telefone, email FROM sys_empresas WHERE id = ?`,
      [empresaDa(s)],
    );
    return e ?? falha('Empresa não encontrada.', 404);
  }));

  r.put('/empresa', rotaAdmin(async (req, _res, s) => {
    const b = req.body ?? {};
    if (!TIPOS_ATUACAO.includes(b.tipo_atuacao)) falha('Informe o tipo de atuação.');
    const uf = String(b.uf ?? '').toUpperCase();
    if (uf && !UFS.includes(uf)) falha('UF inválida.');
    const cep = digitos(b.cep);
    if (cep && cep.length !== 8) falha('O CEP tem 8 dígitos.');
    const telefone = digitos(b.telefone);
    if (telefone.length > 20) falha('Telefone: no máximo 20 dígitos.');
    const dados = {
      razao_social: texto(b.razao_social, 'Razão social', 150, true),
      nome_fantasia: texto(b.nome_fantasia, 'Nome fantasia', 100),
      inscricao_estadual: texto(b.inscricao_estadual, 'Inscrição estadual', 20),
      inscricao_municipal: texto(b.inscricao_municipal, 'Inscrição municipal', 20),
      tipo_atuacao: b.tipo_atuacao as string,
      cep: cep || null,
      logradouro: texto(b.logradouro, 'Logradouro', 150),
      numero: texto(b.numero, 'Número', 10),
      complemento: texto(b.complemento, 'Complemento', 60),
      bairro: texto(b.bairro, 'Bairro', 80),
      cidade: texto(b.cidade, 'Cidade', 80),
      uf: uf || null,
      telefone: telefone || null,
      email: texto(b.email, 'E-mail', 120),
    };
    await pool.query('UPDATE sys_empresas SET ? WHERE id = ?', [dados, empresaDa(s)]);
    // O nome aparece no cabeçalho: atualiza a sessão sem novo login
    s.empresaNome = dados.nome_fantasia || dados.razao_social;
    await (s as IronSession<SessionData>).save();
  }));

  // ---------- Certificado A1 ----------
  r.get('/empresa/certificado', rotaAdmin(async (_req, _res, s) => {
    const [[c]]: any = await pool.query(
      `SELECT nome_arquivo, cnpj, razao_social, numero_serie, emissor, DATE_FORMAT(valido_de, '%Y-%m-%d') AS valido_de,
              DATE_FORMAT(valido_ate, '%Y-%m-%d') AS valido_ate, DATEDIFF(valido_ate, NOW()) AS dias
         FROM sys_empresas_certificados WHERE empresa_id = ?`,
      [empresaDa(s)],
    );
    return { certificado: c ?? null };
  }));

  r.put('/empresa/certificado', rotaAdmin(async (req, _res, s) => {
    const senha = typeof req.body?.senha === 'string' ? req.body.senha : '';
    if (!senha) falha('Informe a senha do certificado.');
    const pfx = Buffer.from(String(req.body?.arquivo ?? ''), 'base64');
    if (!pfx.length) falha('Escolha o arquivo do certificado (.pfx ou .p12).');
    if (pfx.length > 200_000) falha('Arquivo grande demais para um certificado A1.');
    let info: InfoCertificado;
    try {
      info = carregarPfx(pfx, senha).info; // senha errada ou arquivo inválido não chegam ao banco
    } catch (e) {
      return falha((e as Error).message);
    }
    const dados = {
      nome_arquivo: texto(req.body?.nome, 'Nome do arquivo', 160) ?? 'certificado.pfx',
      arquivo: pfx,
      senha,
      cnpj: info.cnpj || null,
      razao_social: info.razaoSocial.slice(0, 160) || null,
      numero_serie: info.numeroSerie.slice(0, 80) || null,
      emissor: info.emissor.slice(0, 255) || null,
      valido_de: dataBrasilia(info.validoDe),
      valido_ate: dataBrasilia(info.validoAte),
    };
    await pool.query('INSERT INTO sys_empresas_certificados SET empresa_id = ?, ? ON DUPLICATE KEY UPDATE ?', [empresaDa(s), dados, dados]);
  }));

  r.delete('/empresa/certificado', rotaAdmin(async (_req, _res, s) => {
    await pool.query('DELETE FROM sys_empresas_certificados WHERE empresa_id = ?', [empresaDa(s)]);
  }));

  // ---------- E-mail ----------
  r.get('/empresa/smtp', rotaAdmin(async (_req, _res, s) => {
    const [[c]]: any = await pool.query(
      `SELECT host, porta, usuario, remetente, responder_para, usa_ssl, usa_tls, COALESCE(senha, '') <> '' AS tem_senha
         FROM sys_empresas_smtp WHERE empresa_id = ? AND finalidade = ?`,
      [empresaDa(s), FINALIDADE],
    );
    return { smtp: c ?? null };
  }));

  r.put('/empresa/smtp', rotaAdmin(async (req, _res, s) => {
    const dados = lerSmtp(req.body);
    await pool.query('INSERT INTO sys_empresas_smtp SET empresa_id = ?, finalidade = ?, ? ON DUPLICATE KEY UPDATE ?', [empresaDa(s), FINALIDADE, dados, dados]);
  }));

  r.delete('/empresa/smtp', rotaAdmin(async (_req, _res, s) => {
    await pool.query('DELETE FROM sys_empresas_smtp WHERE empresa_id = ? AND finalidade = ?', [empresaDa(s), FINALIDADE]);
  }));

  /** Conecta e autentica com o que está na tela, sem enviar e-mail */
  r.post('/empresa/smtp/testar', rotaAdmin(async (req, _res, s) => {
    const d = lerSmtp(req.body);
    let senha = d.senha;
    if (!senha) {
      // A senha gravada só vai para o servidor em que foi gravada: trocou o servidor, tem que digitar de novo
      const [[g]]: any = await pool.query('SELECT host, senha FROM sys_empresas_smtp WHERE empresa_id = ? AND finalidade = ?', [empresaDa(s), FINALIDADE]);
      if (g?.senha && g.host !== d.host) falha('O servidor mudou: digite a senha para testar.');
      senha = g?.senha ?? '';
    }
    const transporte = nodemailer.createTransport({
      host: d.host,
      port: d.porta,
      secure: !!d.usa_ssl || d.porta === 465,
      requireTLS: !!d.usa_tls && !d.usa_ssl,
      auth: d.usuario ? { user: d.usuario, pass: senha } : undefined,
      connectionTimeout: 15_000,
    });
    await transporte.verify().catch((e: Error) => falha(`O servidor recusou a conexão: ${e.message}`));
  }));

  return r;
}
