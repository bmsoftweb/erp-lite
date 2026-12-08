import React, { useCallback, useEffect, useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { useRefreshDaTela, useUsuario } from '@/components/LayoutApp';
import { ListaCrm } from '@/components/ListaCrm';
import { FormCrm, Campo, INPUT_CLASS } from '@/components/FormCrm';
import { BotaoAcao, Vazio } from '@/components/MenuAcoes';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { AvisoErro } from '@/components/AvisoErro';
import { Toggle } from '@/components/Toggle';
import { api, dataBr } from '@/lib/api';

interface Usuario { id: number; nome: string | null; login: string; nivel: 'admin' | 'user'; ativo: number; ultimo_acesso: string | null }
interface Form { id?: number; nome: string; login: string; senha: string; nivel: 'admin' | 'user'; ativo: boolean }

const NIVEL = { admin: 'Administrador', user: 'Usuário' };
const sel = (e: React.FocusEvent<HTMLInputElement>) => e.target.select();

/** Usuários da empresa. Administrador vê tudo; usuário não vê a seção Configurações */
export default function UsuariosPage() {
  const eu = useUsuario().usuario.userName;
  const [linhas, setLinhas] = useState<Usuario[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [form, setForm] = useState<Form | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [excluir, setExcluir] = useState<Usuario | null>(null);
  const [erro, setErro] = useState('');

  const carregar = useCallback(async () => {
    try {
      setLinhas(await api<Usuario[]>('/api/usuarios'));
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }, []);
  useEffect(() => void carregar(), [carregar]);
  useRefreshDaTela(carregar);

  const muda = (p: Partial<Form>) => setForm((f) => f && { ...f, ...p });
  const abrir = (u: Usuario) => (setErro(''), setForm({ id: u.id, nome: u.nome ?? '', login: u.login, senha: '', nivel: u.nivel, ativo: !!u.ativo }));

  const salvar = async () => {
    if (!form) return;
    setSalvando(true);
    setErro('');
    try {
      const { id, ...corpo } = form;
      await api(id ? `/api/usuarios/${id}` : '/api/usuarios', id ? 'PUT' : 'POST', corpo);
      setForm(null);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      {form ? (
        <FormCrm id="usuarios" onSubmit={(e) => (e.preventDefault(), salvar())} onCancel={() => setForm(null)} saving={salvando} rodape={form.id ? `Usuário #${form.id}` : 'Inclusão'}>
          <Campo rotulo="Nome" span={2}>
            <input autoFocus required maxLength={150} value={form.nome} onFocus={sel} onChange={(e) => muda({ nome: e.target.value })} className={INPUT_CLASS} />
          </Campo>
          <Campo rotulo="Login">
            <input required maxLength={60} autoComplete="off" value={form.login} onFocus={sel} onChange={(e) => muda({ login: e.target.value })} className={INPUT_CLASS} />
          </Campo>
          <Campo rotulo="Senha" dica={form.id ? 'Em branco = não altera.' : 'Em branco = o usuário define no primeiro acesso.'}>
            <input type="password" minLength={4} autoComplete="new-password" value={form.senha} onFocus={sel} onChange={(e) => muda({ senha: e.target.value })} className={INPUT_CLASS} />
          </Campo>
          <Campo rotulo="Nível" dica={form.nivel === 'admin' ? 'Acesso a tudo, inclusive Configurações.' : 'Tudo, menos a seção Configurações.'}>
            <select required value={form.nivel} onChange={(e) => muda({ nivel: e.target.value as Form['nivel'] })} className={INPUT_CLASS}>
              {Object.entries(NIVEL).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
            </select>
          </Campo>
          <Campo rotulo="Ativo">
            <div className="h-[34px] flex items-center"><Toggle checked={form.ativo} onChange={(v) => muda({ ativo: v })} /></div>
          </Campo>
        </FormCrm>
      ) : (
        <ListaCrm
          className="flex-1"
          id="usuarios"
          linhas={linhas}
          carregando={carregando}
          chave={(u) => u.id}
          onNovo={() => (setErro(''), setForm({ nome: '', login: '', senha: '', nivel: 'user', ativo: true }))}
          onEditar={abrir}
          vazio="Nenhum usuário."
          colunas={[
            { key: 'nome', label: 'Nome', largura: 260 },
            { key: 'login', label: 'Login', largura: 180 },
            { key: 'nivel', label: 'Nível', largura: 130, render: (u) => NIVEL[u.nivel] },
            { key: 'ultimo_acesso', label: 'Último acesso', alinhar: 'centro', largura: 140, render: (u) => u.ultimo_acesso && `${dataBr(u.ultimo_acesso)} ${u.ultimo_acesso.slice(11)}` },
            { key: 'ativo', label: 'Ativo', alinhar: 'centro', largura: 70, render: (u) => (u.ativo ? 'Sim' : 'Não') },
          ]}
          acoes={(u) => (
            <>
              <BotaoAcao icone={Pencil} titulo="Editar" descricao="Abre o usuário para edição" onClick={() => abrir(u)} />
              {u.ativo && u.login !== eu ? <BotaoAcao icone={Trash2} titulo="Excluir" descricao="Inativa o usuário (pede confirmação)" tom="perigo" onClick={() => setExcluir(u)} /> : <Vazio icone={Trash2} titulo="Excluir" />}
            </>
          )}
        />
      )}
      {excluir && (
        <ConfirmDialog
          titulo="Excluir usuário"
          mensagem={`Excluir “${excluir.nome || excluir.login}”? Ele fica inativo e perde o acesso na hora; o que já lançou continua no nome dele.`}
          onConfirmar={async () => {
            await api(`/api/usuarios/${excluir.id}`, 'DELETE');
            setExcluir(null);
            await carregar();
          }}
          onCancelar={() => setExcluir(null)}
        />
      )}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </div>
  );
}
