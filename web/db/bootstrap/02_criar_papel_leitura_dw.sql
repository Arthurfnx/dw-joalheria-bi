-- =============================================================================
-- Nobreza Jóias — papel nobreza_leitura_dw (especificação, seção 6A)
--
-- O papel era usado pelo ETL do Data Warehouse, que deixou de fazer parte do
-- produto. Ele continua sendo criado porque as migrations 0008, 0011 e 0012 o
-- citam (a 0008 aborta se ele não existir); a migration 0013 revoga tudo o
-- que elas deram. Por isso o papel é NOLOGIN e não tem senha.
--
-- Executado uma vez, pelo administrador do PostgreSQL, conectado ao banco
-- postgres, ANTES de `npm run db:migrar`. Não apaga nada e falha se o papel
-- já existir.
--
-- Uso (PowerShell, a partir da pasta web/):
--
--   & "$env:PG_BIN\psql.exe" -U postgres -d postgres `
--       -f db/bootstrap/02_criar_papel_leitura_dw.sql
-- =============================================================================

\set ON_ERROR_STOP on

create role nobreza_leitura_dw
  nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls;

\echo 'Papel nobreza_leitura_dw criado (NOLOGIN). Execute agora npm run db:migrar.'
