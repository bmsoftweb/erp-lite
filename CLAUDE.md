# BM-ERP Lite (erp-lite)

@../../_claude/web.md

Sistema único com o básico de Vendas, Compras, Estoque e Financeiro. Escopo, o que é só do Pro e fases: `../extras/PLANO.md`.
Modelo 1 (Vite + React + Express), a partir do erp-financ.

## Ligação com o Pro
- Mesmos bancos e mesmas tabelas do Pro. Não criar tabela nem coluna só do Lite.
- `sincronizar.mjs` traz os arquivos comuns do erp-financ, erp-master, erp-estoque, erp-vendas e erp-compras (lista no próprio script) antes do dev e do build.
  **Nunca editar esses arquivos aqui**, só no módulo de origem. Ao aproveitar outro arquivo do Pro sem mudar, incluir na lista.
- `ajustes.mjs`: o que o Lite troca dentro de um arquivo do Pro ao copiar (trecho → trecho). Só para o que não dá para fazer por
  fora. Se o Pro mudar o trecho, a sincronização para e diz qual ajuste rever.
- `sincronizado.json` (hash das cópias) vai para o repositório.

## Estrutura
- Login direto na `sys_usuarios.empresa_id`, sem Master e sem escolha de filial. A marca de edição (`sys_grupos.config.edicao`, no Master) é
  conferida nos logins do Pro; aqui entra qualquer grupo. `conferirUsuario` (`server/auth.ts`) relê
  usuário e empresa em toda chamada; rota de configuração usa `rotaAdmin`.
- Banco do ERP por login, igual ao Pro (`server/banco.ts`, sincronizado do erp-master; regras no CLAUDE.md de lá): `bmsoft.login_banco` tem só as
  exceções; login fora dela abre o `MYSQL_DATABASE`. O banco vai na sessão (`bancoDaSessao`) e o pool já é o do usuário. Cache em memória por
  id leva `bancoAtual()` na chave; id mandado a outro app vai com `refBanco`. O cadastro de usuários mantém a tabela
  (`registrarLogin`). O cron dos 180 dias só vê o banco padrão.
- Tela de login (`app/page.tsx`): "Manter Conectado" (`/api/login` recebe `manter`: cookie iron-session de 30 dias em vez de 14, `sessaoMantida` no `server/session.ts`), último usuário no campo e senha lembrada cifrada pelo servidor (`lembrete` no lugar da `senha`, AES-GCM derivado do `SESSION_SECRET`; só `lib/sessaoLembrada.ts` guarda no navegador).
- `lib/menu.ts` é a fonte única do menu, títulos, atalhos do Painel e telas em construção (`fase`): tirar `fase` ao entregar.
- `npm run teste -- <porta>`: ponta a ponta pela API com o servidor rodando. **Grava** no banco de testes `bmerp_999999`, empresa 9991
  (demonstração), e apaga o que criou (usuários `lite.teste.*` e as linhas deles no `bmsoft.login_banco`, cadastros `LITE TESTE%`, as vendas e o
  financeiro deles). O servidor acha o banco pelo login, então o `MYSQL_DATABASE` do `.env` tem de ser outro. Para antes de gravar se o grupo da empresa
  não for de demonstração. A instância com os emissores de mentira sobe numa porta fora do mapa de portas (ex.: 3996), nunca na de outro app.
  A nota e o ciclo completo só rodam com a 9991 cadastrada como emitente no erp-nfe desse banco.
- `server/acessoLogin.ts` (do erp-financ) é o do login e respeita o `nivel`. `server/acessoErp.ts` (do erp-estoque) serve só
  às consultas do PAF: o `abrirSessao` dele faz todo usuário virar admin, não usar.
- Cadastros são do grupo (`grupoDa`); estoque, vendedores e planos são da empresa (`empresaDa`).
- Os routers do Pro vêm inteiros; `server/app.ts` responde 404 nas rotas que são só do Pro (`SO_NO_PRO`, `varianteDoPro`).
  Ao sincronizar um router novo, conferir o que bloquear.

## Produtos e estoque
- `server/variacoes.ts` grava a grade inteira numa transação. A combinação de uma variação gravada não muda; variação com
  estoque não sai; produto com estoque não liga nem desliga as variações.
- `server/movimentos.ts`: entrada, saída, perda e contagem (lança a diferença). O servidor escolhe lote e local. Saldo e custo
  médio são do `estoque.ts` do Pro. Estorno só de lançamento manual, uma vez; o de entrada tira o custo dela da média.

## Vendas e fiscal
- Servidor e telas são do erp-vendas (`davs`, `vendas`, `notas`, `naturezas`, `TelaDav`) com ajustes. O que é só do Lite:
  - `server/financ.ts`: crédito, título e cancelamento por chamada direta ao `titulos.ts`, não por HTTP. O que falhar depois da nota
    fica para a rodada agendada do erp-financ, que lê o mesmo banco.
  - `server/variacaoVenda.ts`: pesquisa com uma linha por variação (id `produto-variação`), conferência no servidor, código da nota.
  - `server/vendaLite.ts`: Faturar (todo o saldo de um pedido), `antesDeEmitir` (tudo o que faria o título ou o estoque falhar
    depois da nota) e `/api/abrir/nfe|nfs` (menu que abre o emissor já logado).
- `server/estoqueVenda.ts` é o `estoque.ts` do erp-vendas; o `estoque.ts` daqui é o do erp-estoque.
- PAF-NFC-e de SC (Atos DIAT 54 e 56/2026), sem mesas, combustível e Requisições Externas. Liga em `sys_empresas.paf_uf` (só no Master):
  - MENU FISCAL no rodapé de todas as telas, sem nível de acesso e por cima dos diálogos (`components/MenuFiscal.tsx`; servidor do erp-pdv). Tela fora do
    `LayoutApp` leva o `MenuFiscalInacessivel`. Diálogo novo: z-index até 120.
  - Cada variação é uma mercadoria: código de barras dela ou `codigoItem` (9 + id com 10 dígitos), o mesmo na nota, no DAV e nos arquivos.
  - `server/dav180.ts`: NFC-e dos DAV com mais de 180 dias, só nos grupos com `edicao` lite. Cron da Vercel com `CRON_SECRET`; em desenvolvimento não roda.
- NFC-e igual à do erp-vendas, inclusive a identificação do PAF (nome BM-PDV e `sys_paf.versao`). Com PAF, o modelo sai do cliente:
  sem cliente ou CPF é NFC-e, CNPJ ou CPF com IE é NF-e.
- Venda sem cliente gera título no "Consumidor final" (`consumidorFinal`, `server/financ.ts`): um cadastro por grupo, código
  `CONSUMIDOR`, inativo, criado na primeira venda. Só o título aponta para ele; a venda e a nota continuam sem cliente. No Pro essa
  venda não gera título, então a rodada do erp-financ não cria o que faltar.
- A fila da contingência é transmitida pelas telas abertas (`LayoutApp`, a cada minuto), só da empresa do usuário, e pelo cron do próprio erp-nfe.
  O `agendarContingencia` age em todas as empresas do banco e fica no erp-vendas.
- O teste emite só num emissor de mentira, nunca num de verdade: ver o começo do `server/teste-banco.ts`.

## Compras
- Servidor e tela são do erp-compras (`entradas`, `estoqueEntrada` = o `estoque.ts` de lá, `xmls`, `app/entradas`) com ajustes: sem pedido
  de compra, tolerâncias nem escolha de local (vale a localização padrão do Pro ou o primeiro local físico).
- `server/financCompra.ts`: título a pagar na mesma transação do lançamento e do estorno. Se o título não pode nascer (parâmetros) ou
  ser cancelado (parcela paga), o estoque também não muda. Nota sem parcelas não gera título; a confirmação avisa.
- A conferência do CNPJ do destinatário está desligada no erp-compras (temporário, para teste) e ligada aqui por ajuste: quando religar lá,
  a sincronização para e o ajuste sai.
- SEFAZ: só `POST /api/xmls/nfe/buscar`, em **produção** (só consulta, espera de 1 h); grava as mesmas tabelas do Pro. O teste nunca chama.
- Pré-cadastro do produto pela nota: recusado em grupo com PAF; fica "pendente" na tela até ter grupo tributário.

## Financeiro
- `server/financeiro.ts` monta os routers do erp-financ em `/api/financ` só com as rotas da lista `ROTAS`; o resto é 404.
  Tela nova que usa outra rota do Pro: incluir na lista.
- `server/comum.ts` é do Lite e reexporta o `comumPro.ts` (sincronizado), trocando só `pode`/`exigir`: todo usuário baixa e
  movimenta; estornar e dispensar encargos é do administrador.
- Sem rateio nem centro de custo na tela: o servidor grava 100% na conta do plano escolhida, no centro padrão dos parâmetros.
- Os `useCaixa*` do `LayoutApp` são vazios, só para os arquivos do Pro compilarem.
- Boleto e Pix: `bancos.ts`, `recebimento.ts` e `Cobranca.tsx` do erp-financ (`BANCOS_URL`, `BANCOS_SECRET`). Sem agendador nem webhook: quem
  pergunta o que foi pago é o Contas a receber, ao abrir e no recarregar, só da empresa do usuário. A conta precisa estar ligada ao erp-bancos.
- Painel: `server/painelLite.ts` (vendas e estoque) e o `/financ/painel` do erp-financ.
- `NumberField` não guarda zero (vira vazio): onde zero é resposta válida, tratar vazio como 0.
