# Histórico de versões

Mais recente primeiro. PATCH a cada envio ao GitHub; MAJOR/MINOR só quando pedido.

## 0.1.12 — 2026-12-14

- Entrada (login e link do Master): o banco do login é procurado sempre a partir do banco padrão. A sessão antiga do navegador ("Manter Conectado" de um banco que não existe mais, como o bmerp_000000) não derruba mais a entrada com "Banco de dados indisponível".
- Tabelas fiscais oficiais: só o super atualiza (vindo do erp-estoque).
- Banco padrão do ERP passa a ser o bmerp_000001.

## 0.1.11 — 2026-12-10

- Login: "Manter Conectado" (sessão de 30 dias, até Sair), o último usuário já preenchido e a senha lembrada cifrada pelo servidor (o campo mostra só pontinhos; senha trocada pede de novo). Campos que o navegador reconhece para salvar a senha.
- Saiu o "Lembrar neste dispositivo" (guardava a senha só em base64).

## 0.1.10 — 2026-12-10

- Permissões do financeiro por perfil: só os perfis do grupo (perfis agora são de cada grupo no BM-Master); trazido do erp-financ.

## 0.1.9 — 2026-12-10

- Janela de espera ao emitir a nota e nas ações do DAV que falam com a SEFAZ ou a prefeitura (`ProgressoModal`, vindo do erp-vendas; animação em `app/lite.css`).
- Cliente com vários e-mails no cadastro (separados por ; ou ,): o XML da NF-e/NFS-e leva só o primeiro (vindo do erp-vendas).
- Modo claro/escuro: o botão NFe do DAV abre o emissor no mesmo modo do Lite (`comTema` em `lib/api.ts`).

## 0.1.8 — 2026-12-10

- Pedido com item em produção (erp-producao): o item ligado a uma OP não cancelada aparece com o ícone da fábrica e o número da OP, não sai do pedido, não troca de variante e não fica com menos do que coube às ordens (vindo do erp-vendas).
- Teste de ponta a ponta passa a gravar no banco bmerp_999999, empresa 9991 de demonstração, entrando pelo login como em produção.

## 0.1.7 — 2026-12-09

- Regiões passam a ser do grupo de empresas (`cad_regioes.grupo_id`): o cadastro de pessoas lista só as regiões do grupo e recusa região de outro grupo.

## 0.1.6 — 2026-12-09

- Banco do ERP por login, igual ao Master e aos módulos do Pro: quem está em `bmsoft.login_banco` abre o banco dele; os demais, o banco padrão. O cadastro de usuários mantém a tabela (login único entre os bancos).
- Tela de login: o fundo é uma cena de empresa completa (prédio, loja, depósito, caminhão, nota, gráfico, pessoas e carrinho), no estilo do erp-producao.
- Baixa de estoque da venda (do erp-vendas): item de pedido reservado pela produção solta a reserva e sai do lote reservado.

## 0.1.5 — 2026-12-08

- Painel: os módulos aparecem como organograma, com todas as telas à vista embaixo de cada um; no celular continuam os cartões por seção.
- Estoque: o material em poder de terceiros (localização do tipo `terceiros`, do erp-producao) fica fora do saldo disponível; não é escolhido como local de baixa nem de entrada e continua no custo médio.
- Pesquisa de produtos: a coluna Disponível não soma mais as localizações virtuais (avarias) nem as de terceiros.

## 0.1.4 — 2026-12-08

- Pesquisa de produtos (vendas e notas de entrada): acha por parte do código de barras, a partir de 4 dígitos, inclusive o das variações. Com menos, só o código inteiro.

## 0.1.3 — 2026-12-07

- PAF-NFC-e de SC (Atos DIAT 54 e 56/2026), sem mesas, combustível e Requisições Externas: MENU FISCAL no rodapé de todas as telas, para qualquer usuário, com Identificação do PAF, Registros do PAF (estoque total ou parcial), Controle dos DAV e Exportação de XML. Login e impressão de orçamento e pedido mostram o aviso de menu inacessível.
- Cada variação é uma mercadoria nos arquivos do PAF, com código, preço e estoque próprios. Sem código de barras, o código dela passa a ter só números (9 + id com 10 dígitos), o mesmo na nota, no orçamento, no pedido e nos arquivos.
- Trocar a variação de um item do orçamento ou pedido cancela o item e inclui outro, com registro no log do PAF.
- NFC-e automática dos orçamentos e pedidos com mais de 180 dias nos grupos do Lite. Na Vercel, precisa da variável CRON_SECRET.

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
