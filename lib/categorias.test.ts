import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arvoreCategorias, caminhoCategoria } from './categorias';

const ver = (l: { id: number; categoria_pai: number | null }[]) => arvoreCategorias(l).map((c) => `${c.caminho.join('>')}/${c.id}(${c.filhas})`);

test('sub e sub-sub logo abaixo da que as contém', () => {
  assert.deepEqual(ver([{ id: 1, categoria_pai: 3 }, { id: 2, categoria_pai: null }, { id: 3, categoria_pai: 4 }, { id: 4, categoria_pai: null }]), ['/2(0)', '/4(1)', '4/3(1)', '4>3/1(0)']);
});

test('pai excluído vai para a raiz e ciclo não some nem trava', () => {
  assert.deepEqual(ver([{ id: 1, categoria_pai: 99 }, { id: 2, categoria_pai: 3 }, { id: 3, categoria_pai: 2 }]), ['/1(0)', '/2(1)', '2/3(1)']);
});

test('caminho da raiz até a escolhida', () => {
  const a = arvoreCategorias([{ id: 1, nome: 'IPA', categoria_pai: 2 }, { id: 2, nome: 'Cervejas', categoria_pai: 3 }, { id: 3, nome: 'Bebidas', categoria_pai: null }]);
  assert.equal(caminhoCategoria(a, 1), 'Bebidas / Cervejas / IPA');
  assert.equal(caminhoCategoria(a, 3), 'Bebidas');
  assert.equal(caminhoCategoria(a, null), '');
});
