# Histórico de versões

Mais recente primeiro. PATCH a cada envio ao GitHub; MAJOR/MINOR só quando pedido.

## 0.1.2 — 2026-12-07

- Categoria do produto e "Dentro de" do cadastro de categorias: o campo mostra o caminho inteiro da escolhida (Bebidas / Refrigerantes) e ficou com o dobro da largura. A lista aberta continua com recuo por nível.

## 0.1.1 — 2026-12-07

- Categorias: o grid mostra categorias, subcategorias e os níveis abaixo em árvore, com seta para abrir e recolher, como no erp-estoque. As listas de escolha da categoria (no próprio cadastro e no produto) aparecem com recuo por nível.
- Menu: Produtos e Atributos passam de Estoque para Cadastros.
- Projeto renomeado de erp-all-in-one para erp-lite.

## 0.1.0 — 2026-12-07

- Primeira versão do BM-ERP Lite: Vendas, Compras, Estoque e Financeiro num sistema só, no mesmo banco do ERP modular (Pro).
- Login direto na empresa, sem o Master, com menu único por seção.
- Cadastros, produtos com variações (cor e tamanho) e movimentos de estoque.
- Orçamentos, pedidos e vendas com NF-e, NFC-e e NFS-e pelos emissores erp-nfe e erp-nfs.
- Entrada de notas de compra por XML ou SEFAZ, com estoque e contas a pagar.
- Contas a receber e a pagar, caixa e bancos, boleto e Pix pelo erp-bancos, e Painel.
- `sincronizar.mjs` e `ajustes.mjs` trazem os arquivos comuns dos módulos do Pro antes do dev e do build.
