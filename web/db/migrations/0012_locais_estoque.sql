-- Locais de estoque cadastráveis e mudança de peças em lote (especificação,
-- seção 3.3B, RN-128 a RN-137).
--
-- Os locais deixam de ser uma lista fixa no CHECK de app.produto e passam a
-- ser um cadastro do administrador (app.local_estoque). Os cinco locais de
-- hoje viram registros com os mesmos nomes, e nenhuma peça muda de lugar.
--
-- O produto continua guardando o nome do local (menor mudança possível): a
-- coluna passa a ser chave estrangeira para app.local_estoque(nome) com
-- ON UPDATE CASCADE, de modo que renomear o local atualiza as peças.
--
-- "Consignado" é especial: não pode ser renomeado, inativado nem perder a
-- marca, e continua exigindo a pessoa (regra da migration 0011, que compara o
-- local com o texto 'Consignado' e por isso segue valendo).

-- ---------------------------------------------------------------------------
-- RN-128: cadastro de locais. Nome único sem diferenciar maiúsculas.
-- ---------------------------------------------------------------------------
create table app.local_estoque (
  id            bigint generated always as identity primary key,
  nome          text not null unique
                check (nome <> '' and nome = btrim(nome) and char_length(nome) <= 60),
  consignado    boolean not null default false,
  ativo         boolean not null default true,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  -- RN-129: a marca só pode estar no registro "Consignado".
  constraint local_estoque_consignado_ck check (not consignado or nome = 'Consignado')
);
create unique index local_estoque_nome_ci_ux on app.local_estoque (lower(nome));
create unique index local_estoque_um_consignado_ux on app.local_estoque ((true)) where consignado;

insert into app.local_estoque (nome, consignado) values
  ('Estoque', false),
  ('Armário', false),
  ('Maleta 1', false),
  ('Maleta 2', false),
  ('Consignado', true);

-- ---------------------------------------------------------------------------
-- Ligação com o produto: o CHECK da lista fixa dá lugar à chave estrangeira.
-- ---------------------------------------------------------------------------
do $$
declare
  v_restricao text;
begin
  for v_restricao in
    select conname from pg_constraint
     where conrelid = 'app.produto'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) like '%Maleta 1%'
  loop
    execute format('alter table app.produto drop constraint %I', v_restricao);
  end loop;
end;
$$;

alter table app.produto
  add constraint produto_local_estoque_fk
  foreign key (local_estoque) references app.local_estoque (nome) on update cascade;
create index produto_local_estoque_ix on app.produto (local_estoque);

-- RN-134: momento da última mudança de local (ou de pessoa, no Consignado).
alter table app.produto add column local_alterado_em timestamptz;

-- Conferência: nenhuma peça mudou de lugar e todas apontam para um local cadastrado.
do $$
begin
  if exists (
    select 1 from app.produto p
     where p.local_estoque is not null
       and not exists (select 1 from app.local_estoque l where l.nome = p.local_estoque)
  ) then
    raise exception 'Migração dos locais recusada: há peça com local fora do cadastro.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- RN-129 e RN-131: o registro "Consignado" não muda de nome, não é inativado
-- e não perde a marca; nenhum outro ganha a marca; um local com peça com saldo
-- não é inativado.
-- ---------------------------------------------------------------------------
create function app.validar_local_estoque() returns trigger
language plpgsql
set search_path = app, pg_temp
as $$
declare
  v_pecas integer;
begin
  if tg_op = 'INSERT' then
    if new.consignado then
      raise exception 'Só o local Consignado tem a marca de consignação.' using errcode = 'NJ005';
    end if;
    return new;
  end if;

  if old.consignado and (new.nome <> old.nome or not new.ativo or not new.consignado) then
    raise exception 'O local Consignado não pode ser renomeado, inativado nem perder a marca.'
      using errcode = 'NJ005';
  end if;
  if not old.consignado and new.consignado then
    raise exception 'Só o local Consignado tem a marca de consignação.' using errcode = 'NJ005';
  end if;

  if old.ativo and not new.ativo then
    select count(*) into v_pecas
      from app.produto p
      join app.saldo_estoque s on s.produto_id = p.id
     where p.local_estoque = old.nome
       and s.quantidade > 0;
    if v_pecas > 0 then
      raise exception 'Não é possível inativar: o local ainda tem % peça(s) com saldo.', v_pecas
        using errcode = 'NJ005';
    end if;
  end if;

  new.atualizado_em := now();
  return new;
end;
$$;

create trigger local_estoque_validar
  before insert or update on app.local_estoque
  for each row execute function app.validar_local_estoque();

-- ---------------------------------------------------------------------------
-- RN-130: local inativo não é atribuído a uma peça que não o tinha.
-- RN-134: registra quando o local (ou a pessoa da consignação) mudou.
-- A atualização em cascata de um local renomeado não conta como mudança: o
-- nome antigo já não existe no cadastro quando ela chega aqui.
-- ---------------------------------------------------------------------------
create function app.validar_produto_local() returns trigger
language plpgsql
set search_path = app, pg_temp
as $$
begin
  if tg_op = 'UPDATE' then
    if new.local_estoque is not distinct from old.local_estoque then
      if new.consignatario_id is distinct from old.consignatario_id then
        new.local_alterado_em := now();
      end if;
      return new;
    end if;
    if old.local_estoque is not null and new.local_estoque is not null
       and not exists (select 1 from app.local_estoque where nome = old.local_estoque) then
      return new;
    end if;
    new.local_alterado_em := now();
  end if;

  if new.local_estoque is not null then
    perform 1 from app.local_estoque where nome = new.local_estoque and ativo for share;
    if not found then
      raise exception 'Local de estoque inexistente ou inativo.' using errcode = 'NJ006';
    end if;
  end if;
  return new;
end;
$$;

create trigger produto_local_ativo
  before insert or update of local_estoque, consignatario_id on app.produto
  for each row execute function app.validar_produto_local();

-- ---------------------------------------------------------------------------
-- Privilégios. SELECT para nobreza_aplicacao vem do privilégio padrão da
-- migration 0004. A aplicação cria locais e altera só nome e situação; a
-- marca de consignação é fixa. A mudança em lote é um UPDATE em app.produto,
-- que o papel já tem.
-- nobreza_leitura_dw lê só id, nome e marca (a extração precisa do nome).
-- ---------------------------------------------------------------------------
grant insert (nome), update (nome, ativo) on app.local_estoque to nobreza_aplicacao;

revoke all on app.local_estoque from nobreza_leitura_dw;
grant select (id, nome, consignado) on app.local_estoque to nobreza_leitura_dw;

revoke execute on function app.validar_local_estoque() from public;
revoke execute on function app.validar_produto_local() from public;
