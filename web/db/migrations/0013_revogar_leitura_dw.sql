-- O sistema passa a rodar só no computador do cliente e o Data Warehouse deixa
-- de fazer parte do produto (especificação, seção 6A). O papel
-- nobreza_leitura_dw perde todo privilégio no banco: tabelas, colunas,
-- funções, sequências, esquemas e a conexão ao próprio banco.
--
-- O papel continua existindo (as migrations 0008, 0011 e 0012 o citam, e a
-- criação de um banco do zero precisa delas). Nas instalações locais ele é
-- criado NOLOGIN.
--
-- Revogar o privilégio da tabela também revoga os privilégios por coluna dados
-- pelas migrations 0008 e 0012. A conferência no fim aborta a migration se
-- sobrar qualquer concessão.

do $$
declare
  papel oid := (select oid from pg_roles where rolname = 'nobreza_leitura_dw');
  restantes text;
begin
  if papel is null then
    return;
  end if;

  revoke all on all tables in schema app from nobreza_leitura_dw;
  revoke all on all sequences in schema app from nobreza_leitura_dw;
  revoke all on all routines in schema app from nobreza_leitura_dw;
  revoke all on schema app from nobreza_leitura_dw;
  revoke all on all tables in schema migracao from nobreza_leitura_dw;
  revoke all on schema migracao from nobreza_leitura_dw;
  -- A conexão foi dada pelo script de criação do papel, fora das migrations.
  execute format('revoke all on database %I from nobreza_leitura_dw', current_database());

  select string_agg(objeto, ', ' order by objeto) into restantes
  from (
    select 'tabela ' || c.oid::regclass::text as objeto
    from pg_class c, aclexplode(c.relacl) a
    where a.grantee = papel
    union
    select 'coluna ' || c.oid::regclass::text || '.' || t.attname
    from pg_attribute t
    join pg_class c on c.oid = t.attrelid, aclexplode(t.attacl) a
    where a.grantee = papel
    union
    select 'função ' || p.oid::regprocedure::text
    from pg_proc p, aclexplode(p.proacl) a
    where a.grantee = papel
    union
    select 'esquema ' || n.nspname
    from pg_namespace n, aclexplode(n.nspacl) a
    where a.grantee = papel
    union
    select 'banco ' || d.datname
    from pg_database d, aclexplode(d.datacl) a
    where a.grantee = papel and d.datname = current_database()
  ) s;

  if restantes is not null then
    raise exception 'O papel nobreza_leitura_dw ainda tem privilégios: %', restantes;
  end if;
end;
$$;
