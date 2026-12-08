import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Building2, FileKey2, Mail, Plug, ShieldCheck, Trash2 } from 'lucide-react';
import { useUsuario } from '@/components/LayoutApp';
import { FormCrm, Campo, INPUT_CLASS } from '@/components/FormCrm';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { AvisoErro } from '@/components/AvisoErro';
import { Toggle } from '@/components/Toggle';
import { api, dataBr, foneBr } from '@/lib/api';
import { formatarCnpj } from '@/lib/cnpj';
import { NOME_ATUACAO, TIPOS_ATUACAO, UFS } from '@/lib/listas';

/** Configurações da empresa: dados, certificado digital e e-mail, uma aba cada */

const ABAS = [
  ['dados', Building2, 'Dados'],
  ['certificado', ShieldCheck, 'Certificado digital'],
  ['email', Mail, 'E-mail'],
] as const;
const BOTAO =
  'inline-flex shrink-0 items-center gap-1.5 h-[34px] px-3 rounded-md text-xs font-medium text-stone-600 dark:text-stone-300 border border-stone-300 dark:border-stone-700 cursor-pointer hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-50 disabled:cursor-not-allowed';
const sel = (e: React.FocusEvent<HTMLInputElement>) => e.target.select();
const so = (v: string, max: number) => v.replace(/\D/g, '').slice(0, max);

type Aviso = { texto: string; tom: 'erro' | 'sucesso' } | null;

/** Executa a ação mostrando o resultado no canto da tela */
function useAcao() {
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<Aviso>(null);
  const executar = useCallback(async (fn: () => Promise<unknown>, sucesso?: string) => {
    setOcupado(true);
    setAviso(null);
    try {
      await fn();
      if (sucesso) setAviso({ texto: sucesso, tom: 'sucesso' });
    } catch (e) {
      setAviso({ texto: (e as Error).message, tom: 'erro' });
    } finally {
      setOcupado(false);
    }
  }, []);
  return { ocupado, executar, mensagem: aviso && <AvisoErro key={aviso.texto} mensagem={aviso.texto} tom={aviso.tom} onFechar={() => setAviso(null)} /> };
}

type Empresa = Record<
  'razao_social' | 'nome_fantasia' | 'cnpj' | 'inscricao_estadual' | 'inscricao_municipal' | 'tipo_atuacao' | 'cep' | 'logradouro' | 'numero' | 'complemento' | 'bairro' | 'cidade' | 'uf' | 'telefone' | 'email',
  string | null
> & { id: number };

const Dados: React.FC = () => {
  const { recarregar } = useUsuario();
  const [f, setF] = useState<Empresa | null>(null);
  const { ocupado, executar, mensagem } = useAcao();
  const carregar = useCallback(() => executar(async () => setF(await api<Empresa>('/api/empresa'))), [executar]);
  useEffect(() => void carregar(), [carregar]);
  if (!f) return <>{mensagem}</>;

  const muda = (campo: keyof Empresa, valor: string) => setF({ ...f, [campo]: valor });
  const texto = (campo: Exclude<keyof Empresa, 'id'>, max: number, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <input maxLength={max} value={f[campo] ?? ''} onFocus={sel} onChange={(e) => muda(campo, e.target.value)} className={INPUT_CLASS} {...extra} />
  );
  return (
    <FormCrm
      id="empresa"
      saving={ocupado}
      rodape={`Empresa #${f.id}`}
      onCancel={carregar}
      onSubmit={(e) => {
        e.preventDefault();
        void executar(async () => {
          await api('/api/empresa', 'PUT', f);
          recarregar();
        }, 'Dados da empresa gravados.');
      }}
    >
      <Campo rotulo="Razão social" span={2}>{texto('razao_social', 150, { required: true })}</Campo>
      <Campo rotulo="Nome fantasia" span={2}>{texto('nome_fantasia', 100)}</Campo>
      <Campo rotulo="CNPJ" dica="Para trocar o CNPJ, fale com a BMsoft.">
        <input disabled value={formatarCnpj(f.cnpj ?? '')} className={`${INPUT_CLASS} tabular-nums`} />
      </Campo>
      <Campo rotulo="Inscrição estadual">{texto('inscricao_estadual', 20)}</Campo>
      <Campo rotulo="Inscrição municipal">{texto('inscricao_municipal', 20)}</Campo>
      <Campo rotulo="Tipo de atuação">
        <select required value={f.tipo_atuacao ?? ''} onChange={(e) => muda('tipo_atuacao', e.target.value)} className={INPUT_CLASS}>
          <option value="">Selecione…</option>
          {TIPOS_ATUACAO.map((t) => <option key={t} value={t}>{NOME_ATUACAO[t]}</option>)}
        </select>
      </Campo>
      <Campo rotulo="CEP">
        <input inputMode="numeric" value={(f.cep ?? '').replace(/^(\d{5})(\d)/, '$1-$2')} onFocus={sel} onChange={(e) => muda('cep', so(e.target.value, 8))} className={`${INPUT_CLASS} tabular-nums`} />
      </Campo>
      <Campo rotulo="Logradouro" span={2}>{texto('logradouro', 150)}</Campo>
      <Campo rotulo="Número">{texto('numero', 10)}</Campo>
      <Campo rotulo="Complemento">{texto('complemento', 60)}</Campo>
      <Campo rotulo="Bairro">{texto('bairro', 80)}</Campo>
      <Campo rotulo="Cidade">{texto('cidade', 80)}</Campo>
      <Campo rotulo="UF">
        <select value={f.uf ?? ''} onChange={(e) => muda('uf', e.target.value)} className={INPUT_CLASS}>
          <option value="" />
          {UFS.map((u) => <option key={u} value={u}>{u}</option>)}
        </select>
      </Campo>
      <Campo rotulo="Telefone">
        <input inputMode="tel" value={foneBr(f.telefone)} onFocus={sel} onChange={(e) => muda('telefone', so(e.target.value, 11))} className={`${INPUT_CLASS} tabular-nums`} />
      </Campo>
      <Campo rotulo="E-mail" span={3}>{texto('email', 120, { type: 'email' })}</Campo>
      {mensagem}
    </FormCrm>
  );
};

interface Certificado { nome_arquivo: string; cnpj: string | null; razao_social: string | null; numero_serie: string | null; emissor: string | null; valido_de: string; valido_ate: string; dias: number }

const lerBase64 = (f: File) =>
  new Promise<string>((ok, erro) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(',')[1] ?? '');
    r.onerror = () => erro(new Error('Não foi possível ler o arquivo.'));
    r.readAsDataURL(f);
  });

const CertificadoDigital: React.FC = () => {
  // undefined = carregando; null = sem certificado
  const [c, setC] = useState<Certificado | null | undefined>();
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [senha, setSenha] = useState('');
  const [removendo, setRemovendo] = useState(false);
  const seletor = useRef<HTMLInputElement>(null);
  const { ocupado, executar, mensagem } = useAcao();
  const ler = async () => setC((await api<{ certificado: Certificado | null }>('/api/empresa/certificado')).certificado);
  useEffect(() => void executar(ler), [executar]);

  const limpar = () => {
    setArquivo(null);
    setSenha('');
    if (seletor.current) seletor.current.value = '';
  };
  const cor = !c || c.dias < 0 ? 'text-rose-600' : c.dias <= 30 ? 'text-amber-600' : 'text-emerald-600';
  return (
    <FormCrm
      saving={ocupado}
      rodape="Usado na emissão de NF-e e NFS-e"
      onCancel={limpar}
      onSubmit={(e) => {
        e.preventDefault();
        void executar(async () => {
          if (!arquivo) throw new Error('Escolha o arquivo do certificado (.pfx ou .p12).');
          await api('/api/empresa/certificado', 'PUT', { arquivo: await lerBase64(arquivo), nome: arquivo.name, senha });
          limpar();
          await ler();
        }, 'Certificado gravado.');
      }}
    >
      {c !== undefined && (
        <div className="flex items-start justify-between gap-4 p-4 rounded-lg border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 text-xs">
          {c ? (
            <div className="space-y-1 min-w-0">
              <p className="text-sm font-bold text-stone-800 dark:text-stone-100">{c.razao_social || c.nome_arquivo}</p>
              {c.cnpj && <p className="tabular-nums">CNPJ {formatarCnpj(c.cnpj)}</p>}
              <p className="tabular-nums">
                Válido de {dataBr(c.valido_de)} a {dataBr(c.valido_ate)} · <span className={`font-semibold ${cor}`}>{c.dias < 0 ? 'vencido' : `vence em ${c.dias} dia(s)`}</span>
              </p>
              <p className="text-stone-500 break-words">{c.emissor}</p>
            </div>
          ) : (
            <p className="text-stone-500">Nenhum certificado gravado. Sem ele, a empresa não emite notas.</p>
          )}
          {c && (
            <button type="button" onClick={() => setRemovendo(true)} title="Remover o certificado" className={BOTAO}>
              <Trash2 className="w-3.5 h-3.5" /> Remover
            </button>
          )}
        </div>
      )}
      <Campo rotulo={c ? 'Novo certificado' : 'Certificado'} span={2} dica="Arquivo .pfx ou .p12 do certificado A1.">
        <input ref={seletor} type="file" accept=".pfx,.p12" className="hidden" onChange={(e) => setArquivo(e.target.files?.[0] ?? null)} />
        <button type="button" data-obrigatorio onClick={() => seletor.current?.click()} className={`campo-botao ${INPUT_CLASS} flex items-center gap-2 text-left cursor-pointer`}>
          <FileKey2 className="w-3.5 h-3.5 shrink-0 text-stone-400" />
          <span className={`truncate ${arquivo ? '' : 'text-stone-400 font-normal'}`}>{arquivo?.name ?? 'Escolher arquivo…'}</span>
        </button>
      </Campo>
      <Campo rotulo="Senha do certificado" span={2} dica="Conferida com o arquivo antes de gravar; não volta para a tela.">
        <input type="password" required autoComplete="new-password" value={senha} onFocus={sel} onChange={(e) => setSenha(e.target.value)} className={INPUT_CLASS} />
      </Campo>
      {mensagem}
      {removendo && (
        <ConfirmDialog
          titulo="Remover certificado?"
          mensagem="O certificado será apagado. Sem ele, a emissão de notas para até um novo ser gravado."
          confirmar="Remover"
          onConfirmar={async () => {
            await api('/api/empresa/certificado', 'DELETE');
            setRemovendo(false);
            await ler();
          }}
          onCancelar={() => setRemovendo(false)}
        />
      )}
    </FormCrm>
  );
};

interface Smtp { host: string; porta: string; usuario: string; senha: string; remetente: string; responder_para: string; usa_ssl: boolean; usa_tls: boolean }
const SMTP_VAZIO: Smtp = { host: '', porta: '587', usuario: '', senha: '', remetente: '', responder_para: '', usa_ssl: false, usa_tls: true };

const Email: React.FC = () => {
  const [f, setF] = useState<Smtp | null>(null);
  const [gravado, setGravado] = useState<{ tem_senha: boolean } | null>(null);
  const [removendo, setRemovendo] = useState(false);
  const { ocupado, executar, mensagem } = useAcao();
  const ler = async () => {
    const { smtp: s } = await api('/api/empresa/smtp');
    setGravado(s && { tem_senha: !!s.tem_senha });
    setF(s ? { host: s.host, porta: String(s.porta), usuario: s.usuario ?? '', senha: '', remetente: s.remetente ?? '', responder_para: s.responder_para ?? '', usa_ssl: !!s.usa_ssl, usa_tls: !!s.usa_tls } : SMTP_VAZIO);
  };
  useEffect(() => void executar(ler), [executar]);
  if (!f) return <>{mensagem}</>;

  const muda = (p: Partial<Smtp>) => setF({ ...f, ...p });
  const texto = (campo: 'host' | 'usuario' | 'remetente' | 'responder_para', extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <input maxLength={255} autoComplete="off" value={f[campo]} onFocus={sel} onChange={(e) => muda({ [campo]: e.target.value })} className={INPUT_CLASS} {...extra} />
  );
  return (
    <FormCrm
      id="empresa_email"
      saving={ocupado}
      rodape="Conta que envia as notas e os documentos por e-mail"
      onCancel={() => executar(ler)}
      onSubmit={(e) => {
        e.preventDefault();
        void executar(async () => {
          await api('/api/empresa/smtp', 'PUT', f);
          await ler();
        }, 'Conta de e-mail gravada.');
      }}
    >
      <Campo rotulo="Servidor SMTP" span={2}>
        <div className="flex gap-2">
          {texto('host', { required: true, placeholder: 'smtp.provedor.com.br', autoFocus: !gravado })}
          <button type="button" title="Gmail" data-dica-desc="Preenche servidor, porta e segurança do Gmail. Falta o endereço e a senha de app da conta Google" onClick={() => muda({ host: 'smtp.gmail.com', porta: '587', usa_ssl: false, usa_tls: true })} className={BOTAO}>
            <Mail className="w-3.5 h-3.5" /> Gmail
          </button>
        </div>
      </Campo>
      <Campo rotulo="Porta" dica="Em branco: 465 com SSL, 587 sem.">
        <input inputMode="numeric" value={f.porta} onFocus={sel} onChange={(e) => muda({ porta: so(e.target.value, 5) })} className={`${INPUT_CLASS} text-right tabular-nums`} />
      </Campo>
      <Campo rotulo="Segurança">
        <div className="flex flex-col gap-1.5 py-1">
          <Toggle size="sm" checked={f.usa_ssl} onChange={(v) => muda({ usa_ssl: v, porta: v ? '465' : '587' })} label="SSL (porta 465)" />
          <Toggle size="sm" checked={f.usa_tls} onChange={(v) => muda({ usa_tls: v })} label="Exigir STARTTLS" />
        </div>
      </Campo>
      <Campo rotulo="Usuário" span={2}>{texto('usuario')}</Campo>
      <Campo rotulo="Senha" span={2} dica="Não volta para a tela. Em branco mantém a gravada.">
        <input type="password" maxLength={255} autoComplete="new-password" value={f.senha} onFocus={sel} onChange={(e) => muda({ senha: e.target.value })} placeholder={gravado?.tem_senha ? '•••••• (gravada)' : ''} className={INPUT_CLASS} />
      </Campo>
      <Campo rotulo="Remetente" span={2} dica='Endereço que aparece no "De". Em branco: o usuário.'>{texto('remetente', { placeholder: 'Empresa <contato@empresa.com.br>' })}</Campo>
      <Campo rotulo="Responder para" span={2} dica="Endereço que recebe as respostas. Em branco: o remetente.">{texto('responder_para')}</Campo>
      <Campo rotulo="Conexão" span={2}>
        <div className="flex gap-2">
          <button type="button" disabled={ocupado || !f.host.trim()} title="Testar conexão" data-dica-desc="Conecta e autentica com os dados da tela, sem enviar e-mail" onClick={() => executar(() => api('/api/empresa/smtp/testar', 'POST', f), 'Conexão com o servidor funcionando.')} className={BOTAO}>
            <Plug className="w-3.5 h-3.5" /> Testar conexão
          </button>
          {gravado && (
            <button type="button" disabled={ocupado} title="Remover a conta de e-mail" onClick={() => setRemovendo(true)} className={BOTAO}>
              <Trash2 className="w-3.5 h-3.5" /> Remover
            </button>
          )}
        </div>
      </Campo>
      {mensagem}
      {removendo && (
        <ConfirmDialog
          titulo="Remover conta de e-mail?"
          mensagem="A conta será apagada e o sistema deixa de enviar notas e documentos por e-mail."
          confirmar="Remover"
          onConfirmar={async () => {
            await api('/api/empresa/smtp', 'DELETE');
            setRemovendo(false);
            await ler();
          }}
          onCancelar={() => setRemovendo(false)}
        />
      )}
    </FormCrm>
  );
};

export default function EmpresaPage() {
  const [aba, setAba] = useState<(typeof ABAS)[number][0]>('dados');
  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      <div role="tablist" className="flex shrink-0 overflow-x-auto bg-stone-100 dark:bg-stone-950 border-b border-stone-200 dark:border-stone-800">
        {ABAS.map(([chave, Icone, nome]) => (
          <button
            key={chave}
            type="button"
            role="tab"
            aria-selected={aba === chave}
            onClick={() => setAba(chave)}
            className={`flex items-center gap-2 px-4 py-2.5 text-xs font-semibold whitespace-nowrap border-r border-stone-200 dark:border-stone-800 border-b-2 cursor-pointer ${
              aba === chave ? 'bg-white dark:bg-stone-900 text-blue-700 dark:text-blue-400 border-b-blue-600' : 'border-b-transparent text-stone-600 dark:text-stone-400 hover:bg-stone-200/60 dark:hover:bg-stone-800/60'
            }`}
          >
            <Icone className="w-3.5 h-3.5" />
            {nome}
          </button>
        ))}
      </div>
      {aba === 'dados' ? <Dados /> : aba === 'certificado' ? <CertificadoDigital /> : <Email />}
    </div>
  );
}
