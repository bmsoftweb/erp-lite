import React, { useState, useEffect } from 'react';
import { useRouter } from '@/lib/nav';
import { User, Lock, ArrowRight, Loader2, Eye, EyeOff, Layers, Sun, Moon, ShoppingCart } from 'lucide-react';
import { useTheme } from '@/context/ThemeContext';
import { AvisoErro } from '@/components/AvisoErro';
import { Toggle } from '@/components/Toggle';
import { escolherManter, guardarLembrete, guardarLogin, lembreteDe, manterConectado, ultimoLogin } from '@/lib/sessaoLembrada';

const LABEL = 'block text-[10px] font-bold uppercase tracking-widest ml-1 mb-1.5 text-stone-400 dark:text-stone-500';
const INPUT = 'w-full bg-stone-50 dark:bg-stone-800/80 p-3 text-sm font-medium text-stone-800 dark:text-stone-100 placeholder:text-stone-400 placeholder:font-normal transition-all';
/** O que o campo Senha mostra enquanto vale a senha lembrada (só pontinhos; a senha real não está no navegador) */
const SENHA_LEMBRADA = '********';
const ICONE = 'absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-stone-400 dark:text-stone-500 pointer-events-none';

export default function LoginPage() {
  // O usuário já vem com o último que entrou neste navegador; com ele, o foco vai para a senha
  const [login, setLogin] = useState(ultimoLogin);
  const [comLogin] = useState(() => Boolean(ultimoLogin()));
  // Senha lembrada (cifrada pelo servidor): o campo vem preenchido e o login manda o lembrete no lugar da senha
  const [lembrete, setLembrete] = useState(() => lembreteDe(ultimoLogin()));
  const [password, setPassword] = useState(() => (lembrete ? SENHA_LEMBRADA : ''));
  const [manter, setManter] = useState(manterConectado);
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [isCheckingSession, setIsCheckingSession] = useState(true);
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();

  useEffect(() => {
    const checkSession = async () => {
      try {
        const res = await fetch('/api/user');
        if (res.ok) router.push('/painel');
      } catch {
        // Sem sessão ou erro: fica no login
      } finally {
        setIsCheckingSession(false);
      }
    };
    checkSession();
  }, [router]);

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    entrar();
  };

  const entrar = async () => {
    setIsLoading(true);
    setError('');

    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ login: login.trim(), ...(lembrete ? { lembrete } : { senha: password }), manter }),
      });

      const data = await res.json();

      if (res.ok) {
        escolherManter(manter);
        guardarLogin(login.trim());
        guardarLembrete(login, data.lembrete);
        // Oferece ao navegador guardar o usuário e a senha (o login recarrega a página logo em seguida)
        const Cred = (window as unknown as { PasswordCredential?: new (d: { id: string; password: string }) => Credential }).PasswordCredential;
        if (Cred && !lembrete) await navigator.credentials.store(new Cred({ id: login.trim(), password })).catch(() => undefined);
        // Recarrega a página: nada do usuário anterior (preferências de lista, nome) fica na memória
        window.location.href = '/painel';
      } else {
        setError(data.error || 'Falha ao autenticar. Verifique suas credenciais.');
        // Senha lembrada recusada (trocada ou desta não vale mais): esquece e pede a digitada
        if (lembrete) {
          guardarLembrete(login, null);
          setLembrete('');
          setPassword('');
        }
      }
    } catch {
      setError('Ocorreu um erro ao conectar ao servidor.');
    } finally {
      setIsLoading(false);
    }
  };

  if (isCheckingSession) {
    return (
      <div className="min-h-screen bg-white dark:bg-stone-900 flex items-center justify-center font-sans">
        <Loader2 className="animate-spin text-stone-400" size={32} />
      </div>
    );
  }

  /** Marca: ícone + nome, no painel esquerdo e, no celular, acima do formulário */
  const marca = (
    <div className="flex items-center gap-2.5">
      <div className="w-9 h-9 bg-indigo-600 rounded-xl flex items-center justify-center shadow-lg shadow-indigo-200/50 dark:shadow-none shrink-0">
        <Layers className="w-5 h-5 text-white" />
      </div>
      <span className="text-sm font-black tracking-wider uppercase text-stone-800 dark:text-stone-100">BM-ERP Lite</span>
    </div>
  );

  return (
    <main className="min-h-screen flex relative bg-white dark:bg-stone-900 text-stone-900 dark:text-white font-sans">
      {/* Painel esquerdo: identidade visual (oculto em telas pequenas) */}
      <div className="hidden lg:flex lg:w-1/2 relative overflow-hidden flex-col p-12 bg-white dark:bg-stone-950 isolate">
        <div className="absolute inset-0 -z-10 pointer-events-none overflow-hidden">
          <svg
            viewBox="0 0 440 440"
            aria-hidden="true"
            className="absolute top-1/2 right-[6%] -translate-y-1/2 w-[min(460px,72%)] text-indigo-200 dark:text-indigo-400/25"
          >
            {/* Uma empresa inteira, no estilo do desenho do erp-producao; a máscara vaza janelas, portas e o texto da nota */}
            <defs>
              <mask id="fundo-vazados">
                <rect width="440" height="440" fill="white" />
                {Array.from({ length: 15 }, (_, n) => <rect key={n} x={178 + (n % 3) * 31} y={82 + Math.floor(n / 3) * 38} width={22} height={22} rx={3} />)}
                <rect x="205" y="282" width="30" height="50" rx="3" />
                <rect x="312" y="254" width="54" height="44" rx="4" />
                <rect x="382" y="254" width="28" height="78" rx="3" />
                <rect x="32" y="252" width="96" height="80" rx="3" />
                {[[62, 42], [80, 42], [98, 26]].map(([y, w]) => <rect key={y} x={46} y={y} width={w} height={8} rx={4} />)}
              </mask>
              <mask id="fundo-nota">
                <rect width="440" height="440" fill="white" />
                <circle cx="112" cy="132" r="40" />
              </mask>
              <mask id="fundo-moeda">
                <rect width="440" height="440" fill="white" />
                <text x="112" y="147" textAnchor="middle" fontSize="42" fontWeight="900">$</text>
              </mask>
            </defs>
            <g fill="currentColor">
              {/* Fiscal e financeiro: nota, moeda e gráfico */}
              <g mask="url(#fundo-nota)"><path mask="url(#fundo-vazados)" d="M30 48a8 8 0 0 1 8-8h46l22 22v76a8 8 0 0 1-8 8H38a8 8 0 0 1-8-8z" opacity={0.6} /></g>
              <circle mask="url(#fundo-moeda)" cx="112" cy="132" r="33" opacity={0.9} />
              {[150, 134, 112, 84].map((y, n) => <rect key={y} x={304 + n * 31} y={y} width={22} height={186 - y} rx={4} opacity={0.5 + n * 0.08} />)}
              <path d="M304 124l36-20 28-22 42-42M386 38h26v26" fill="none" stroke="currentColor" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" opacity={0.75} />
              {/* Estoque: depósito com caixas; a empresa; vendas: loja com toldo */}
              <path mask="url(#fundo-vazados)" d="M12 332V226l68-38 68 38v106z" opacity={0.75} />
              {[[42, 298], [82, 298], [62, 262]].map(([x, y]) => <rect key={x} x={x} y={y} width={36} height={32} rx={4} opacity={0.65} />)}
              <path mask="url(#fundo-vazados)" d="M160 332V68a8 8 0 0 1 8-8h104a8 8 0 0 1 8 8v264z" opacity={0.95} />
              <path mask="url(#fundo-vazados)" d="M298 332V232h126v100z" opacity={0.75} />
              {[0, 1, 2, 3, 4].map((n) => <path key={n} d={`M${291 + n * 28} 198h28v30a14 14 0 0 1-28 0z`} opacity={n % 2 ? 0.55 : 1} />)}
              <rect x="4" y="332" width="432" height="8" rx="4" opacity={0.9} />
              {/* Compras: caminhão; cadastros: pessoas; e o carrinho do cliente */}
              <g opacity={0.7}>
                <path d="M30 356a5 5 0 0 1 5-5h78a5 5 0 0 1 5 5v42H30zM123 366h22l18 17v15h-40z" />
                <circle cx="56" cy="402" r="11" /><circle cx="140" cy="402" r="11" />
              </g>
              {[208, 244, 280].map((x, n) => (
                <path key={x} d={`M${x - 10} 364a10 10 0 1 0 20 0a10 10 0 1 0-20 0M${x - 15} 412v-17a15 15 0 0 1 30 0v17z`} opacity={n === 1 ? 0.9 : 0.6} />
              ))}
              <rect x="10" y="414" width="420" height="10" rx="5" opacity={0.9} />
            </g>
            <ShoppingCart x={334} y={350} width={64} height={64} strokeWidth={2.4} opacity={0.8} />
          </svg>
          <div className="absolute top-[15%] left-[10%] w-[280px] h-[280px] rounded-[40%] rotate-12 blur-3xl bg-indigo-100/70 dark:bg-indigo-500/10" />
          <div className="absolute bottom-[10%] right-[5%] w-[220px] h-[220px] rounded-[45%] -rotate-12 blur-2xl bg-blue-100/60 dark:bg-blue-500/10" />
        </div>

        {marca}

        <div className="flex-1 flex flex-col justify-center">
          <h1 className="text-6xl font-black leading-[0.95] tracking-tight text-stone-900 dark:text-white">
            Sua empresa<br />
            <span className="text-blue-600 dark:text-blue-400">num só lugar</span>
          </h1>
          <p className="mt-4 text-sm font-medium max-w-xs text-stone-500 dark:text-stone-400">
            Vendas, compras, estoque, financeiro e notas fiscais no mesmo sistema.
          </p>
        </div>
      </div>

      {/* Painel direito: formulário de login */}
      <div className="w-full lg:w-1/2 flex items-center justify-center p-6 relative bg-stone-50 dark:bg-stone-900">
        <button
          type="button"
          onClick={toggleTheme}
          title={theme === 'light' ? 'Ativar modo escuro' : 'Ativar modo claro'}
          className="absolute top-6 right-6 z-20 p-2 rounded-xl border border-stone-200 dark:border-stone-700 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors cursor-pointer"
        >
          {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
        </button>

        <div className="w-full max-w-md">
          <div className="flex lg:hidden mb-8">{marca}</div>

          <h2 className="text-3xl font-black tracking-tight text-stone-900 dark:text-white">Login</h2>
          <p className="text-sm font-medium mt-1.5 text-stone-500 dark:text-stone-400">
            Entre com o usuário e a senha do sistema BMsoft. No primeiro acesso, a senha digitada passa a ser a sua.
          </p>

          {error && <AvisoErro mensagem={error} onFechar={() => setError('')} />}

          <form onSubmit={handleLogin} className="flex flex-col gap-5 mt-8">

            <div>
              <label htmlFor="input-login-usuario" className={LABEL}>Usuário</label>
              <div className="relative">
                <User className={ICONE} />
                <input
                  id="input-login-usuario"
                  name="username"
                  type="text"
                  required
                  autoFocus={!comLogin}
                  autoComplete="username"
                  value={login}
                  onChange={(e) => {
                    setLogin(e.target.value);
                    setError('');
                    // Outro usuário: a senha lembrada é só a dele
                    const l = lembreteDe(e.target.value);
                    setLembrete(l);
                    setPassword(l ? SENHA_LEMBRADA : '');
                  }}
                  onFocus={(e) => e.target.select()}
                  className={`${INPUT} pl-11`}
                  placeholder="seu usuário"
                />
              </div>
            </div>

            <div>
              <label htmlFor="input-login-senha" className={LABEL}>Senha</label>
              <div className="relative">
                <Lock className={ICONE} />
                <input
                  id="input-login-senha"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoFocus={comLogin && !lembrete}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => {
                    setError('');
                    // Digitou: vale a senha digitada, não a lembrada
                    if (lembrete) {
                      setLembrete('');
                      setPassword(e.target.value.replace(SENHA_LEMBRADA, ''));
                    } else setPassword(e.target.value);
                  }}
                  onFocus={(e) => e.target.select()}
                  className={`${INPUT} pl-11 pr-10`}
                  placeholder="••••••••"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  disabled={Boolean(lembrete)}
                  className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-stone-400 hover:text-stone-600 dark:hover:text-stone-200 cursor-pointer"
                  tabIndex={-1}
                  title={showPassword ? 'Esconder a senha' : 'Mostrar a senha'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <Toggle
              id="input-login-manter"
              checked={manter}
              onChange={setManter}
              label="Manter Conectado"
              title="Continua conectado ao fechar e reabrir o navegador, por até 30 dias ou até clicar em Sair. Não use em computador de outras pessoas."
            />

            <button
              type="submit"
              disabled={isLoading}
              // Usuário e senha lembrados: só falta clicar em Entrar
              autoFocus={Boolean(lembrete)}
              className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-3.5 rounded-xl shadow-lg shadow-indigo-200 dark:shadow-none transition-all flex items-center justify-center gap-2 mt-2 group disabled:opacity-70 cursor-pointer"
            >
              {isLoading ? (
                <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              ) : (
                <>
                  <span className="uppercase tracking-wide">Entrar</span>
                  <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                </>
              )}
            </button>
          </form>

          <div className="flex items-center justify-between mt-8 pt-4 border-t border-stone-200 dark:border-stone-800 text-[10px] font-bold uppercase tracking-wider text-stone-400 dark:text-stone-500">
            <span>BM-ERP Lite by BMsoft Sistemas</span>
            <span className="normal-case">© {new Date().getFullYear()}</span>
          </div>
        </div>
      </div>

    </main>
  );
}
