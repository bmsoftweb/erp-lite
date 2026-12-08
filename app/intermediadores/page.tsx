import React, { useCallback, useEffect, useState } from 'react';
import { Pencil, Store } from 'lucide-react';
import { useRefreshDaTela } from '@/components/LayoutApp';
import { ListaCrm } from '@/components/ListaCrm';
import { FormCrm, Campo, INPUT_CLASS } from '@/components/FormCrm';
import { BotaoAcao } from '@/components/MenuAcoes';
import { AvisoErro } from '@/components/AvisoErro';
import { Toggle } from '@/components/Toggle';
import { api } from '@/lib/api';
import { mascaraDocumento } from '@/lib/documento';

interface Intermediador {
  id?: number;
  codigo: string;
  tipo: 'P' | 'T';
  nome_fantasia: string;
  cnpj: string;
  identificacao: string;
  ativo: number | boolean;
}

const TIPOS = { P: 'Pagamento', T: 'Transação' };
const NOVO: Intermediador = { codigo: '', tipo: 'P', nome_fantasia: '', cnpj: '', identificacao: '', ativo: true };
/** Sugestão para o código novo: o próximo depois do maior (a loja pode trocar) */
const proximoCodigo = (l: Intermediador[]) => String(Math.max(0, ...l.map((i) => Number(i.codigo) || 0)) + 1).padStart(3, '0').slice(-3);

/** Mesma tabela do erp-pdv (Mais › Intermediadores): o caixa e a venda usam os dois cadastros */
export default function IntermediadoresPage() {
  const [linhas, setLinhas] = useState<Intermediador[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [form, setForm] = useState<Intermediador | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erroForm, setErroForm] = useState('');
  const [erro, setErro] = useState('');
  /** CNPJ da empresa logada: o intermediador de pagamento com ele é o "próprio estabelecimento" */
  const [cnpjEmpresa, setCnpjEmpresa] = useState('');

  const carregar = useCallback(async () => {
    try {
      const [l, e] = await Promise.all([api<Intermediador[]>('/api/intermediadores'), api<{ cnpj: string }>('/api/intermediadores/empresa')]);
      setLinhas(l);
      setCnpjEmpresa(e.cnpj);
    } catch (e: any) {
      setErro(e.message);
    } finally {
      setCarregando(false);
    }
  }, []);
  useEffect(() => void carregar(), [carregar]);
  useRefreshDaTela(carregar);

  const muda = (campo: keyof Intermediador, valor: unknown) => setForm((f) => (f ? { ...f, [campo]: valor } : f));
  const abrir = (i: Intermediador) => (setErroForm(''), setForm({ ...i }));

  const salvar = async () => {
    if (!form) return;
    setSalvando(true);
    setErroForm('');
    try {
      await api(form.id ? `/api/intermediadores/${form.id}` : '/api/intermediadores', form.id ? 'PATCH' : 'POST', form);
      setForm(null);
      await carregar();
    } catch (e: any) {
      setErroForm(e.message);
    } finally {
      setSalvando(false);
    }
  };

  const sel = (e: React.FocusEvent<HTMLInputElement>) => e.target.select();
  // Sem o próprio estabelecimento, a venda não preenche sozinha dinheiro, boleto e crédito em loja
  const semProprio = !carregando && cnpjEmpresa.length === 14 && !linhas.some((i) => i.tipo === 'P' && i.cnpj === cnpjEmpresa);
  const cadastrarProprio = () =>
    abrir({ ...NOVO, codigo: proximoCodigo(linhas), nome_fantasia: 'PROPRIO ESTABELECIMENTO', cnpj: cnpjEmpresa, identificacao: 'LOJA' });

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0">
      {form ? (
        <FormCrm
          id="intermediadores"
          onSubmit={(e) => (e.preventDefault(), salvar())}
          onCancel={() => setForm(null)}
          saving={salvando}
          erro={erroForm}
          onFecharErro={() => setErroForm('')}
          rodape={form.id ? `Intermediador ${form.codigo}` : 'Inclusão'}
        >
          <Campo rotulo="Código" dica={form.id ? 'Não muda depois de incluído: o Registros do PAF usa ele' : 'Numérico com 3 dígitos, de livre escolha da loja'}>
            <input required disabled={!!form.id} inputMode="numeric" maxLength={3} value={form.codigo} onFocus={sel} onChange={(e) => muda('codigo', e.target.value.replace(/\D/g, '').slice(0, 3))} className={`${INPUT_CLASS} font-mono`} />
          </Campo>
          <Campo rotulo="Tipo" dica="Pagamento: maquininha, banco, carteira digital ou a própria loja (vai nas parcelas). Transação: marketplace ou aplicativo de entrega (vai no cabeçalho da venda)">
            <select required value={form.tipo} onChange={(e) => muda('tipo', e.target.value)} className={INPUT_CLASS}>
              <option value="P">Pagamento</option>
              <option value="T">Transação</option>
            </select>
          </Campo>
          <Campo rotulo="Nome fantasia" span={2}>
            <input autoFocus required maxLength={60} value={form.nome_fantasia} onFocus={sel} onChange={(e) => muda('nome_fantasia', e.target.value)} className={INPUT_CLASS} />
          </Campo>
          <Campo rotulo="CNPJ" dica="Com o CNPJ da própria empresa, é o padrão do dinheiro, boleto e crédito em loja nas vendas">
            <input required inputMode="numeric" value={mascaraDocumento(form.cnpj)} onFocus={sel} onChange={(e) => muda('cnpj', e.target.value.replace(/\D/g, '').slice(0, 14))} className={`${INPUT_CLASS} font-mono`} />
          </Campo>
          <Campo rotulo="Identificação" span={2} dica="Identificação do estabelecimento no intermediador (código de cliente, loja ou login)">
            <input required maxLength={60} value={form.identificacao} onFocus={sel} onChange={(e) => muda('identificacao', e.target.value)} className={INPUT_CLASS} />
          </Campo>
          <Campo rotulo="Ativo">
            <Toggle checked={!!Number(form.ativo)} onChange={(v) => muda('ativo', v)} />
          </Campo>
        </FormCrm>
      ) : (
        <ListaCrm
          className="flex-1"
          id="intermediadores"
          linhas={linhas}
          carregando={carregando}
          chave={(r) => r.id!}
          onNovo={() => abrir({ ...NOVO, codigo: proximoCodigo(linhas) })}
          onEditar={abrir}
          vazio="Nenhum intermediador. Use “Cadastrar próprio estabelecimento” e cadastre os das maquininhas."
          barraExtra={
            semProprio && (
              <button
                type="button"
                onClick={cadastrarProprio}
                title="Abre o intermediador da própria loja já preenchido (pagamento, CNPJ da empresa): o padrão do dinheiro, boleto e crédito em loja nas vendas"
                className="flex items-center gap-1.5 border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 hover:bg-stone-50 dark:hover:bg-stone-800 text-stone-700 dark:text-stone-200 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer shrink-0 whitespace-nowrap"
              >
                <Store className="w-3.5 h-3.5" />
                <span>Cadastrar próprio estabelecimento</span>
              </button>
            )
          }
          colunas={[
            { key: 'codigo', label: 'Código', largura: 80 },
            { key: 'tipo', label: 'Tipo', largura: 110, render: (r) => TIPOS[r.tipo] },
            { key: 'nome_fantasia', label: 'Nome fantasia', largura: 260 },
            { key: 'cnpj', label: 'CNPJ', largura: 160, render: (r) => mascaraDocumento(r.cnpj) },
            { key: 'identificacao', label: 'Identificação', largura: 200 },
            { key: 'ativo', label: 'Ativo', alinhar: 'centro', largura: 70, render: (r) => (Number(r.ativo) ? 'Sim' : 'Não') },
          ]}
          acoes={(r) => <BotaoAcao icone={Pencil} titulo="Editar" descricao="Abre o intermediador para edição (sem exclusão: inative o que não vale mais)" onClick={() => abrir(r)} />}
        />
      )}
      {erro && <AvisoErro mensagem={erro} onFechar={() => setErro('')} />}
    </div>
  );
}
