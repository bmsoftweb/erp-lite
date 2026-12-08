import React, { useEffect, useState } from 'react';

/**
 * UF do PAF-NFC-e da filial logada (sys_empresas.paf_uf, devolvida pelo /api/user). null = a filial não usa PAF;
 * undefined = ainda não se sabe (sem login, offline ou erro), e aí a tela mostra o que o PAF pede: na dúvida, PAF ligado.
 */
type PafUf = string | null | undefined;
/** grupoPaf: alguma filial do grupo usa o PAF (o cadastro do grupo segue as exigências dele); undefined = não se sabe */
type Paf = { pafUf: PafUf; grupoPaf: boolean | undefined; grupoRestaurante?: boolean };
const NAO_SEI: Paf = { pafUf: undefined, grupoPaf: undefined };

let cache: Promise<Paf> | null = null;
const ouvintes = new Set<() => void>();

const ler = () =>
  (cache ??= fetch('/api/user')
    .then((r) => (r.ok ? r.json() : null))
    .then((u: any): Paf => (u && 'pafUf' in u ? { pafUf: u.pafUf, grupoPaf: u.grupoPaf, grupoRestaurante: !!u.grupoRestaurante } : NAO_SEI))
    .catch((): Paf => NAO_SEI)
    .then((p) => {
      if (p.pafUf === undefined) cache = null; // sem resposta: tenta de novo na próxima leitura
      return p;
    }));

/** Chamado no login: outra filial sem recarregar a página (as telas abertas releem) */
export const esquecerPaf = () => {
  cache = null;
  ouvintes.forEach((f) => f());
};

function usePaf(): Paf {
  const [paf, setPaf] = useState<Paf>(NAO_SEI);
  useEffect(() => {
    let vivo = true;
    const atualizar = () => void ler().then((v) => vivo && setPaf(v));
    atualizar();
    ouvintes.add(atualizar);
    return () => {
      vivo = false;
      ouvintes.delete(atualizar);
    };
  }, []);
  return paf;
}

export const usePafUf = (): PafUf => usePaf().pafUf;

/** O cadastro do grupo segue o PAF? false só quando se sabe que nenhuma filial do grupo usa: na dúvida, exige */
export const useGrupoPaf = (): boolean => usePaf().grupoPaf !== false;

/** Alguma filial do grupo é bar/restaurante (PAF-NFC-e, Bloco II): mostra a marca "Vai para a cozinha" no produto */
export const useGrupoRestaurante = (): boolean => !!usePaf().grupoRestaurante;

/** Mostra o conteúdo só quando a filial usa (ou pode usar) o PAF: some só quando se sabe que não usa */
export const SoComPaf: React.FC<{ children: React.ReactNode }> = ({ children }) => (usePafUf() === null ? null : <>{children}</>);
