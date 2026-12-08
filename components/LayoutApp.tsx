import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import Sidebar from '@/components/Sidebar';
import { AvisoErro } from '@/components/AvisoErro';
import { MenuFiscal } from '@/components/MenuFiscal';
import { TelaHeader } from '@/components/TelaHeader';
import { api } from '@/lib/api';
import { MENU } from '@/lib/menu';

/** Casca das telas logadas: menu, cabeçalho e rodapé, uma vez só. O título de cada tela vem do menu (lib/menu.ts) */

export interface Usuario { userName: string; empresaNome: string; admin: boolean }
const UsuarioCtx = createContext<{ usuario: Usuario; recarregar: () => void }>(null!);
export const useUsuario = () => useContext(UsuarioCtx);

/** O botão de recarregar do cabeçalho chama o que a tela ativa registrou */
const RefreshCtx = createContext<{ registrar: (fn: (() => void) | null) => void }>({ registrar: () => {} });

/** A tela registra como se recarrega (o botão só aparece nas que registram) */
export function useRefreshDaTela(fn: () => void) {
  const { registrar } = useContext(RefreshCtx);
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    registrar(() => ref.current());
    return () => registrar(null);
  }, [registrar]);
}

/** O BaixaDialog do Pro pergunta pelo operador e pelo caixa do computador, que o Lite não tem */
export const useCaixaRestrito = () => false;
export const useCaixaDoComputador = (): [number | null] => [null];

export const LayoutApp: React.FC = () => {
  const { pathname } = useLocation();
  const [usuario, setUsuario] = useState<Usuario | null>(null);
  const [erro, setErro] = useState('');
  const [refresh, setRefresh] = useState<(() => void) | null>(null);
  const registrar = useCallback((fn: (() => void) | null) => setRefresh(() => fn), []);
  // Sem sessão, o api() volta para o login
  const recarregar = useCallback(() => void api<Usuario>('/api/user').then(setUsuario).catch((e) => setErro(e.message)), []);
  useEffect(recarregar, [recarregar]);

  // Enquanto o sistema está aberto, a cada minuto: transmite as NFC-e em contingência (PAF-NFC-e, Requisito III) e acerta a
  // venda da nota cancelada no emissor. A NFC-e que passou do prazo de cancelar pede NF-e de estorno (igual ao erp-vendas)
  const [estorno, setEstorno] = useState('');
  useEffect(() => {
    const rodar = () => void fetch('/api/nfce/contingencia', { method: 'POST' })
      .then((r) => (r.ok ? r.json() : null))
      .then((r) => {
        if (!r) return;
        const lista: { numero: number; chave: string }[] = r.estornos ?? [];
        setEstorno(lista.length ? `Emita NF-e de estorno (Anexo 11, art. 106) para a(s) NFC-e ${lista.map((e) => `nº ${e.numero} (${e.chave})`).join(', ')}: a tentativa normal foi autorizada junto com a contingência e passou do prazo de cancelamento.` : '');
      })
      .catch(() => {});
    rodar();
    const id = setInterval(rodar, 60_000);
    return () => clearInterval(id);
  }, []);

  // A tela só abre sabendo quem é o usuário: a de administrador não pisca para quem não é
  if (!usuario) return <div className="min-h-screen bg-elegant-bg">{erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}</div>;

  const grupo = MENU.find((g) => g.itens.some((i) => i.href === pathname));
  const tela = grupo?.itens.find((i) => i.href === pathname);
  return (
    <UsuarioCtx.Provider value={{ usuario, recarregar }}>
      <RefreshCtx.Provider value={{ registrar }}>
        <div className="min-h-screen bg-elegant-bg font-sans text-elegant-text">
          <Sidebar />
          <div className="lg:ml-[var(--larg-menu)] h-screen flex flex-col min-w-0 overflow-hidden">
            <TelaHeader titulo={tela?.name ?? ''} subtitulo={tela?.subtitulo ?? ''} empresaNome={usuario.empresaNome} onRefresh={refresh ?? undefined} />
            <div className="flex-1 min-h-0 flex flex-col">{(grupo?.admin || tela?.admin) && !usuario.admin ? <Navigate to="/painel" replace /> : <Outlet />}</div>
            <footer className="h-6 shrink-0 px-4 flex items-center gap-4 overflow-hidden whitespace-nowrap border-t border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 text-[10px] text-stone-500 dark:text-stone-400">
              <span>Versão {__APP_VERSION__}</span>
              <span className="truncate">Empresa: {usuario.empresaNome}</span>
              <span className="truncate">Usuário: {usuario.userName}</span>
              <MenuFiscal />
            </footer>
          </div>
        </div>
        {estorno && <AvisoErro mensagem={estorno} tom="alerta" onFechar={() => setEstorno('')} />}
      </RefreshCtx.Provider>
    </UsuarioCtx.Provider>
  );
};
