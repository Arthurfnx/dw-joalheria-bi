# Nobreza Jóias — aplicação web

Aplicação de estoque, vendas e compras da Nobreza Jóias. Next.js (App Router) + React + TypeScript, com PostgreSQL 18 local. Inclui login e perfis, usuários, cadastros de domínio, auditoria, produtos, estoque (saídas, ajustes e consignação), vendas, preço do ouro, importação das planilhas, indicadores e a tela de relatórios (vendas por período e produtos parados), lida direto do banco do sistema.

Especificação: `docs/app_web/especificacao.md`.

## Requisitos

- Node.js 22 (22.12 ou mais recente)
- PostgreSQL 18 local (serviço `postgresql-x64-18`). Se o `psql` não estiver no PATH, defina `PG_BIN` com a pasta `bin` da instalação, por exemplo `C:\Program Files\PostgreSQL\18\bin`.

## 1. Criar os bancos e os papéis (uma vez)

O script `db/bootstrap/01_criar_bancos_e_papeis.sql` cria os bancos `nobreza_app` e `nobreza_app_teste` e os papéis `nobreza_migracao` (dono do esquema, aplica as migrations) e `nobreza_aplicacao` (conexão da aplicação, com privilégio mínimo). Ele é executado **pelo administrador do PostgreSQL**; a aplicação nunca usa a conta `postgres`. O script não apaga nada e para com erro se algum objeto já existir.

Na pasta `web/`, no PowerShell, escolha duas senhas diferentes:

```powershell
& "$env:PG_BIN\psql.exe" -U postgres -d postgres -v senha_migracao='SENHA_DA_MIGRACAO' -v senha_aplicacao='SENHA_DA_APLICACAO' -f db/bootstrap/01_criar_bancos_e_papeis.sql
```

Depois, o script `db/bootstrap/02_criar_papel_leitura_dw.sql` cria o papel `nobreza_leitura_dw` como NOLOGIN, sem senha. Ele servia ao ETL do Data Warehouse, que deixou de fazer parte do produto: as migrations 0008, 0011 e 0012 ainda o citam (a 0008 aborta se ele não existir) e a 0013 revoga tudo o que elas deram. **Execute este script antes de `npm run db:migrar`**.

```powershell
& "$env:PG_BIN\psql.exe" -U postgres -d postgres -f db/bootstrap/02_criar_papel_leitura_dw.sql
```

## 2. Configurar o ambiente

Copie `.env.example` para `.env` (o `.env` não é versionado) e preencha:

| Variável | Valor |
|---|---|
| `DATABASE_URL` | `postgresql://nobreza_aplicacao:SENHA_DA_APLICACAO@localhost:5432/nobreza_app` |
| `DATABASE_URL_MIGRACAO` | `postgresql://nobreza_migracao:SENHA_DA_MIGRACAO@localhost:5432/nobreza_app` |
| `DATABASE_URL_TESTE` | `postgresql://nobreza_aplicacao:SENHA_DA_APLICACAO@localhost:5432/nobreza_app_teste` |
| `DATABASE_URL_TESTE_MIGRACAO` | `postgresql://nobreza_migracao:SENHA_DA_MIGRACAO@localhost:5432/nobreza_app_teste` |

Senhas com caracteres especiais (`@`, `:`, `/`, `#`, `%`) precisam ser codificadas na URL, por exemplo `@` vira `%40`.

## 3. Instalar, migrar e criar o administrador

```powershell
npm install
npm run db:migrar
npm run usuario:criar-admin
```

- `db:migrar` aplica, em ordem e cada uma na sua transação, as migrations pendentes de `db/migrations/` em `nobreza_app`, e registra nome, SHA-256 e data em `migracao.historico`. Executado de novo, não faz nada. Se um arquivo já aplicado tiver mudado (ou sumido), a execução é recusada: migration aplicada não se edita, corrige-se com uma nova.
- `usuario:criar-admin` pede nome, login e senha no terminal (a senha sem eco, duas vezes). Só funciona enquanto não houver administrador ativo; os demais usuários são criados pela tela **Usuários**.

## 4. Importar as planilhas (uma única vez)

```powershell
npm run importar:planilhas -- --folheados "<caminho da planilha de folheados e prata>" --ouro "<caminho da planilha CLS>" --login <login do administrador>
```

- Os arquivos são abertos somente para leitura. A coluna de cliente nunca é lida.
- Só roda num banco sem produtos, e tudo entra numa única transação: um erro no meio não deixa nada gravado.
- O terminal mostra só contagens por aba e motivos agrupados, além da conferência (lidas = importadas + rejeitadas; soma dos saldos = peças em estoque e consignadas).
- As linhas rejeitadas ou a revisar ficam na tela **Importação**, com aba, linha e código.
- Grafias de categoria aceitas: `src/servidor/importacao/categorias.ts`. Palavra fora da tabela vira "A classificar".

## 5. Executar

```powershell
npm run dev
```

Abra `http://localhost:3000`. Para produção local: `npm run build` e `npm run start`.

**Pelo celular, na mesma rede:** inicie com o endereço do computador na rede, por exemplo `npx next dev --hostname 192.168.0.10`, e abra `http://192.168.0.10:3000` no celular. Em `npm run start` fora de `localhost` o cookie de sessão é `Secure` e exige HTTPS.

## 6. Testar

```powershell
npm run test
```

- Os testes unitários (`testes/unidade/`) não usam banco.
- Os testes de integração (`testes/integracao/`) usam `nobreza_app_teste`: apagam e recriam os esquemas `app` e `migracao` e aplicam as migrations com `DATABASE_URL_TESTE_MIGRACAO`, e exercitam a aplicação com `DATABASE_URL_TESTE` (papel `nobreza_aplicacao`), para que os privilégios também sejam testados. A rotina recusa qualquer banco cujo nome não termine em `_teste`, conferido na cadeia de conexão e no servidor.

Outras verificações: `npm run typecheck`, `npm run lint`, `npm run build`.

## 7. Gerar o instalador para o computador do cliente

O sistema roda no computador do cliente (Windows) sem nada na nuvem: um instalador único coloca em `%LOCALAPPDATA%\NobrezaJoias\` o lançador `Nobreza Jóias.exe`, um Node.js e um PostgreSQL 18 portáteis e o servidor deste projeto (saída `standalone` do Next.js). Funcionamento e pastas: `docs/app_web/especificacao.md`, seção 6B. Manual do cliente: `docs/app_web/manual_instalacao.md`.

O pacote leva os dados reais (um dump de `nobreza_app`): o dump e o instalador ficam sempre em `data/processed/` (fora do Git).

1. Gere o dump com o papel dono do esquema (na pasta `web/`):

   ```powershell
   & "$env:PG_BIN\pg_dump.exe" -Fc -d "<DATABASE_URL_MIGRACAO>" -f ..\data\processed\pacote\nobreza_app_pacote.dump
   ```

2. Monte o pacote e gere o instalador (na raiz do repositório):

   ```powershell
   powershell -ExecutionPolicy Bypass -File instalador\montar-pacote.ps1 -Dump data\processed\pacote\nobreza_app_pacote.dump
   ```

   | Parâmetro | Padrão | Uso |
   |---|---|---|
   | `-Dump` | (obrigatório) | Dados iniciais da instalação |
   | `-PgDir` | `C:\Program Files\PostgreSQL\18` | De onde saem `bin`, `lib` e `share` do PostgreSQL |
   | `-Saida` | `data\processed\pacote` | Precisa ficar dentro de `data\processed` e não pode ter espaços no caminho (limitação do IExpress) |
   | `-SemBuild` | desligado | Reaproveita o `npm run build` e o lançador já compilados |

   O script roda `npm run build` e `npx tsc -p tsconfig.lancador.json` (lançador em `scripts/local/`, saída em `web/.lancador/`), copia o `node.exe` da máquina, o PostgreSQL e as DLLs do Visual C++, compila `instalador/lancador/NobrezaJoias.cs` com o `csc.exe` do .NET Framework que vem no Windows, confere que nenhum `.env` entrou no pacote e gera o instalador com `tar.exe` e `iexpress.exe`, também do Windows. Nada é instalado na máquina de desenvolvimento.

3. Sai `data\processed\pacote\Instalar Nobreza Jóias.exe` (cerca de 90 MB). A pasta `montagem\programa` é o conteúdo instalado.

Para testar uma instalação sem tocar na pasta padrão, defina antes de executar o instalador (com `/Q`, sem telas): `NOBREZA_DESTINO` (outra pasta), `NOBREZA_SEM_ATALHOS=1` e `NOBREZA_INSTALACAO_SILENCIOSA=1`. No primeiro uso, `NOBREZA_PORTA_BANCO` e `NOBREZA_PORTA_APP` trocam as portas padrão (54329 e 3210), e `NOBREZA_BACKUPS` troca a pasta de backups. `Nobreza Jóias.exe --sem-janela` sobe o sistema sem abrir o Edge, e `Nobreza Jóias.exe --parar` encerra uma execução em andamento.

## Estrutura

```
web/
  db/bootstrap/        script de criação dos bancos e papéis (executado pelo administrador do PostgreSQL)
  db/migrations/       migrations SQL numeradas
  scripts/             comandos de linha (db:migrar, usuario:criar-admin, importar:planilhas)
  scripts/local/       lançador e restauração de backup da instalação no computador do cliente
  src/servidor/        camada de servidor: acesso a dados, regras, permissões (sem React)
  src/web/             ponte entre o Next.js (cookies, cabeçalhos) e a camada de servidor
  src/app/             telas e ações de servidor do Next.js
  src/componentes/     componentes de interface (estilo shadcn/ui, só com Tailwind)
  testes/              testes unitários e de integração (Vitest)
```

As telas e as ações de servidor apenas chamam `src/servidor/`; é lá que a entrada é validada e a permissão do perfil é verificada, em toda operação.

## Perfis nesta etapa

| Tela | Administrador | Vendedor |
|---|---|---|
| Início, trocar a própria senha, sair | Sim | Sim |
| Produtos: consultar, ver saldo e histórico | Sim | Sim, sem valor de aquisição, custo e consignado com |
| Produtos: cadastrar, editar, desativar; saída ou ajuste | Sim | Não |
| Preço do ouro, Importação | Sim | Não |
| Relatórios | Sim | Não |
| Usuários, Cadastros, Configurações, Auditoria | Sim | Não |
