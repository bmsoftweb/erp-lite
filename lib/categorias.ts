/** Categorias em árvore: cada uma logo abaixo da que a contém, em qualquer número de níveis */

export interface NoCategoria { id?: number; categoria_pai?: number | null }
/** caminho: ids das que a contêm, da raiz para baixo (o tamanho é o nível); filhas: quantas estão direto dentro dela */
export type NaArvore<T> = T & { caminho: number[]; filhas: number };

export function arvoreCategorias<T extends NoCategoria>(lista: T[]): NaArvore<T>[] {
  const ids = new Set(lista.map((c) => c.id));
  const filhasDe = new Map<number | null, T[]>();
  for (const c of lista) {
    // Pai excluído (o Pro deixa excluir a categoria com subcategorias): a filha aparece na raiz, não some
    const pai = c.categoria_pai && ids.has(c.categoria_pai) ? c.categoria_pai : null;
    filhasDe.set(pai, [...(filhasDe.get(pai) ?? []), c]);
  }
  const saida: NaArvore<T>[] = [];
  const vistas = new Set<number>();
  const incluir = (c: T, caminho: number[]) => {
    if (vistas.has(c.id!)) return;
    vistas.add(c.id!);
    const filhas = filhasDe.get(c.id!) ?? [];
    saida.push({ ...c, caminho, filhas: filhas.length });
    filhas.forEach((f) => incluir(f, [...caminho, c.id!]));
  };
  (filhasDe.get(null) ?? []).forEach((c) => incluir(c, []));
  lista.forEach((c) => incluir(c, [])); // as que sobraram estão em ciclo (uma dentro da outra)
  return saida;
}

/** Nome com recuo, para as opções de um select */
export const nomeRecuado = (c: { nome: string; caminho: number[] }) => ' '.repeat(c.caminho.length * 4) + c.nome;
