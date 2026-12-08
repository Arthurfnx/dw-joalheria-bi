-- Consignatários (especificação, seção 3.3A, RN-116 a RN-127).
--
-- O texto livre produto.consignado_com dá lugar a um cadastro de pessoas
-- (app.consignatario), com anexos de contrato guardados no próprio banco, e o
-- produto passa a apontar para a pessoa por chave estrangeira.
--
-- Os nomes já digitados são migrados aqui, na mesma transação: um consignatário
-- por nome diferente (comparado sem diferenciar maiúsculas e sem espaços nas
-- pontas, guardando a grafia da peça de menor id), e as peças passam a apontar
-- para ele. Se alguma peça consignada ficar sem pessoa, a migration aborta.
--
-- O papel nobreza_leitura_dw não recebe nada das tabelas novas nem da coluna
-- nova (seção 6A): nomes e CPF nunca chegam ao DW.

-- ---------------------------------------------------------------------------
-- RN-117: CPF com 11 dígitos e dígitos verificadores corretos. Nulo passa
-- (o CPF é opcional); sequências de um só dígito repetido são recusadas.
-- ---------------------------------------------------------------------------
create function app.cpf_valido(p_cpf text) returns boolean
language plpgsql immutable strict
set search_path = app, pg_temp
as $$
declare
  v_soma   integer;
  v_digito integer;
  i        integer;
begin
  if p_cpf !~ '^[0-9]{11}$' or p_cpf ~ '^(.)\1{10}$' then
    return false;
  end if;
  for v_posicao in 10..11 loop
    v_soma := 0;
    for i in 1..(v_posicao - 1) loop
      v_soma := v_soma + substr(p_cpf, i, 1)::integer * (v_posicao + 1 - i);
    end loop;
    v_digito := (v_soma * 10) % 11;
    if v_digito = 10 then
      v_digito := 0;
    end if;
    if v_digito <> substr(p_cpf, v_posicao, 1)::integer then
      return false;
    end if;
  end loop;
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- RN-116 e RN-117: só o nome é obrigatório. Textos sem espaços nas pontas e
-- nunca vazios (vazio é gravado como nulo pela aplicação).
-- ---------------------------------------------------------------------------
create table app.consignatario (
  id            bigint generated always as identity primary key,
  nome          text not null check (nome <> '' and nome = btrim(nome) and length(nome) <= 120),
  cpf           text unique check (app.cpf_valido(cpf)),
  telefone      text check (telefone <> '' and telefone = btrim(telefone) and length(telefone) <= 40),
  endereco      text check (endereco <> '' and endereco = btrim(endereco) and length(endereco) <= 300),
  observacao    text check (observacao <> '' and observacao = btrim(observacao) and length(observacao) <= 1000),
  ativo         boolean not null default true,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index consignatario_nome_ix on app.consignatario (lower(nome));

-- ---------------------------------------------------------------------------
-- RN-121: anexos em PDF, JPG ou PNG, até 10 MB. O banco confere também a
-- assinatura (primeiros bytes) de acordo com o tipo, além da aplicação.
-- ---------------------------------------------------------------------------
create table app.consignatario_anexo (
  id               bigint generated always as identity primary key,
  consignatario_id bigint not null references app.consignatario,
  nome_arquivo     text not null check (btrim(nome_arquivo) <> '' and length(nome_arquivo) <= 200),
  tipo             text not null check (tipo in ('application/pdf', 'image/jpeg', 'image/png')),
  tamanho_bytes    integer not null check (tamanho_bytes between 1 and 10485760),
  conteudo         bytea not null,
  enviado_em       timestamptz not null default now(),
  enviado_por      bigint not null references app.usuario,
  check (octet_length(conteudo) = tamanho_bytes),
  check (case tipo
           when 'application/pdf' then substring(conteudo from 1 for 5) = '\x255044462d'::bytea
           when 'image/jpeg'      then substring(conteudo from 1 for 3) = '\xffd8ff'::bytea
           when 'image/png'       then substring(conteudo from 1 for 8) = '\x89504e470d0a1a0a'::bytea
         end)
);
create index consignatario_anexo_pessoa_ix on app.consignatario_anexo (consignatario_id);

-- ---------------------------------------------------------------------------
-- Produto: a pessoa passa a ser uma chave estrangeira.
-- ---------------------------------------------------------------------------
alter table app.produto add column consignatario_id bigint references app.consignatario;
create index produto_consignatario_ix on app.produto (consignatario_id) where consignatario_id is not null;

-- Migração dos nomes já digitados (inclusive de peças consignadas já sem saldo).
with nomes as (
  select distinct on (lower(btrim(consignado_com))) btrim(consignado_com) as nome
    from app.produto
   where consignado_com is not null
   order by lower(btrim(consignado_com)), id
),
criados as (
  insert into app.consignatario (nome)
  select nome from nomes order by nome
  returning id, nome
)
insert into app.auditoria (usuario_id, acao, entidade, entidade_id, dados_antes, dados_depois)
select null, 'CRIAR', 'consignatario', id::text, null,
       jsonb_build_object('id', id, 'nome', nome, 'cpf', null, 'ativo', true,
                          'origem', 'MIGRACAO_0011_CONSIGNATARIOS')
  from criados;

with ligados as (
  update app.produto p
     set consignatario_id = c.id,
         atualizado_em = now()
    from app.consignatario c
   where p.consignado_com is not null
     and lower(c.nome) = lower(btrim(p.consignado_com))
  returning p.id, p.consignado_com, p.consignatario_id
)
insert into app.auditoria (usuario_id, acao, entidade, entidade_id, dados_antes, dados_depois)
select null, 'ALTERAR', 'produto', id::text,
       jsonb_build_object('consignado_com', consignado_com),
       jsonb_build_object('consignatario_id', consignatario_id, 'origem', 'MIGRACAO_0011_CONSIGNATARIOS')
  from ligados;

-- Conferência: nenhuma peça consignada sem pessoa e nenhum nome deixado para trás.
do $$
declare
  v_sem_pessoa integer;
  v_nao_ligadas integer;
begin
  select count(*) into v_sem_pessoa
    from app.produto where local_estoque = 'Consignado' and consignatario_id is null;
  select count(*) into v_nao_ligadas
    from app.produto where consignado_com is not null and consignatario_id is null;
  if v_sem_pessoa > 0 or v_nao_ligadas > 0 then
    raise exception 'Migração dos consignatários recusada: % peça(s) consignada(s) sem pessoa e % nome(s) sem ligação.',
      v_sem_pessoa, v_nao_ligadas;
  end if;
end;
$$;

-- A regra antiga (local Consignado ⇔ nome preenchido) sai junto com a coluna.
do $$
declare
  v_restricao text;
begin
  for v_restricao in
    select conname from pg_constraint
     where conrelid = 'app.produto'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) like '%consignado_com%'
  loop
    execute format('alter table app.produto drop constraint %I', v_restricao);
  end loop;
end;
$$;
alter table app.produto drop column consignado_com;

-- RN-122: local Consignado se e somente se houver pessoa. "is not distinct
-- from" fecha a brecha do nulo: sem local, também não há pessoa.
alter table app.produto
  add constraint produto_consignado_tem_pessoa_ck
  check ((local_estoque is not distinct from 'Consignado') = (consignatario_id is not null));

-- ---------------------------------------------------------------------------
-- RN-122 e RN-125: a peça só passa a apontar para uma pessoa ativa. A linha da
-- pessoa fica bloqueada em modo compartilhado até o fim da transação, para que
-- uma inativação simultânea espere e veja a peça.
-- ---------------------------------------------------------------------------
create function app.validar_produto_consignatario() returns trigger
language plpgsql
set search_path = app, pg_temp
as $$
begin
  if new.consignatario_id is not null
     and (tg_op = 'INSERT' or new.consignatario_id is distinct from old.consignatario_id) then
    perform 1 from app.consignatario where id = new.consignatario_id and ativo for share;
    if not found then
      raise exception 'Consignatário inexistente ou inativo.' using errcode = 'NJ006';
    end if;
  end if;
  return new;
end;
$$;

create trigger produto_consignatario_ativo
  before insert or update of consignatario_id on app.produto
  for each row execute function app.validar_produto_consignatario();

-- RN-124: não inativa quem ainda tem peça consignada com saldo.
create function app.validar_inativacao_consignatario() returns trigger
language plpgsql
set search_path = app, pg_temp
as $$
declare
  v_pecas integer;
begin
  if old.ativo and not new.ativo then
    select count(*) into v_pecas
      from app.produto p
      join app.saldo_estoque s on s.produto_id = p.id
     where p.consignatario_id = old.id
       and p.local_estoque = 'Consignado'
       and s.quantidade > 0;
    if v_pecas > 0 then
      raise exception 'Não é possível inativar: a pessoa ainda tem % peça(s) consignada(s) com saldo.', v_pecas
        using errcode = 'NJ005';
    end if;
  end if;
  return new;
end;
$$;

create trigger consignatario_inativacao
  before update of ativo on app.consignatario
  for each row execute function app.validar_inativacao_consignatario();

-- ---------------------------------------------------------------------------
-- Importação das planilhas: a linha CONSIGNADA encontra (entre os ativos, pelo
-- nome sem diferenciar maiúsculas) ou cria o consignatário, em vez de gravar o
-- nome no produto. O restante é igual à versão da migration 0009.
-- ---------------------------------------------------------------------------
create or replace function app.importar_lote(
  p_usuario_id bigint,
  p_arquivo    text,
  p_linhas     jsonb,
  p_categorias jsonb
) returns bigint
language plpgsql security definer
set search_path = app, pg_temp
as $$
declare
  v_hoje          date := (now() at time zone 'America/Sao_Paulo')::date;
  v_lote          bigint;
  v_linha         record;
  v_produto       bigint;
  v_material      bigint;
  v_categoria     bigint;
  v_usa_tam       boolean;
  v_consignatario bigint;
  v_contagens     jsonb := '{}';
begin
  perform app._exigir_perfil(p_usuario_id, array['ADMINISTRADOR']);

  -- RN-101: só num banco sem produtos. O bloqueio impede duas importações simultâneas.
  lock table app.produto in share row exclusive mode;
  if exists (select 1 from app.produto) then
    raise exception 'Importação recusada: o banco já tem produtos. A importação é feita uma única vez.'
      using errcode = 'NJ005';
  end if;

  insert into app.importacao_lote (arquivo, usuario_id) values (p_arquivo, p_usuario_id)
    returning id into v_lote;

  create temp table _imp on commit drop as
  select x.*,
         upper(btrim(coalesce(x.codigo, ''))) as cod,
         nullif(btrim(coalesce(x.descricao, '')), '') as descr,
         upper(btrim(coalesce(x.local_planilha, ''))) as local_n,
         null::text as material,
         null::text as rejeicao,
         null::text as categoria,
         null::text as situacao,
         null::text as local_estoque,
         null::text as consignado_nome,
         null::text as tamanho_final,
         null::date as data_aquisicao
    from jsonb_to_recordset(p_linhas) as x(
      fonte text, arquivo text, aba text, linha integer, codigo text, descricao text,
      chave_categoria text, valor_compra numeric, peso numeric, tamanho text,
      tamanho_original text, indice numeric, local_planilha text, data_compra date,
      data_compra_invalida boolean, valor_venda numeric, data_venda date,
      data_venda_invalida boolean);

  create temp table _ocorrencia (aba text, linha integer, codigo text, tipo text, motivo text) on commit drop;

  -- RN-91 e RN-92: rejeições, na ordem de prioridade do motivo.
  update _imp set rejeicao = 'Código vazio' where cod = '';
  update _imp set rejeicao = 'Linha de serviço' where rejeicao is null and cod ~* '^SERVI[CÇ]O$';
  update _imp set material = case
      when fonte = 'CLS' then 'Ouro'
      when cod ~ '^R07[0-9]+$' then 'Prata'
      when cod ~ '^[0-9]+-[0-9]+$' then 'Folheado'
    end
   where rejeicao is null;
  update _imp set rejeicao = 'Padrão de código desconhecido' where rejeicao is null and material is null;
  update _imp set rejeicao = 'Descrição vazia' where rejeicao is null and descr is null;
  -- Código do CLS igual ao de FOLHEADOS ou RAMON: as duas ocorrências saem.
  update _imp i set rejeicao = 'Código coincide entre o CLS e outra fonte'
   where rejeicao is null
     and exists (select 1 from _imp o
                  where o.cod = i.cod and o.cod <> ''
                    and (o.fonte = 'CLS') <> (i.fonte = 'CLS'));
  -- Código repetido dentro da mesma fonte: todas as ocorrências saem.
  update _imp i set rejeicao = 'Código repetido'
   where rejeicao is null
     and (select count(*) from _imp o where o.fonte = i.fonte and o.cod = i.cod) > 1;
  -- RAMON só traz as peças que não estão em FOLHEADOS.
  update _imp i set rejeicao = 'Peça já existe em FOLHEADOS'
   where rejeicao is null and fonte = 'RAMON'
     and exists (select 1 from _imp o where o.fonte = 'FOLHEADOS' and o.cod = i.cod);

  insert into _ocorrencia
  select aba, linha, nullif(cod, ''), 'REJEITADA', rejeicao from _imp where rejeicao is not null;

  -- RN-93: categoria pela tabela de grafias; fora dela, "A classificar".
  update _imp set categoria = coalesce(p_categorias ->> chave_categoria, 'A classificar')
   where rejeicao is null;
  insert into _ocorrencia
  select aba, linha, cod, 'REVISAR', 'Categoria a classificar'
    from _imp where rejeicao is null and categoria = 'A classificar';

  -- RN-95 e RN-96: situação pela data de venda e pelo local.
  update _imp set
    situacao = case
      when fonte = 'CLS' then 'EM_ESTOQUE'
      when data_venda is not null then 'VENDIDA'
      when coalesce(data_venda_invalida, false) then 'REVISAR'
      when local_n in ('ESTOQUE', 'NOVO', 'ARMARIO', 'ARMÁRIO', 'MALETA 1', '2 MALETA', 'MALETA 2') then 'EM_ESTOQUE'
      when local_n = 'VENDIDO' then 'VENDIDA'
      when local_n = 'SUMIU' then 'PERDIDA'
      when local_n = '' then 'REVISAR'
      else 'CONSIGNADA'
    end
   where rejeicao is null;
  update _imp set
    local_estoque = case
      when fonte = 'CLS' then 'Estoque'
      when situacao = 'CONSIGNADA' then 'Consignado'
      when situacao <> 'EM_ESTOQUE' then null
      when local_n in ('ESTOQUE', 'NOVO') then 'Estoque'
      when local_n in ('ARMARIO', 'ARMÁRIO') then 'Armário'
      when local_n = 'MALETA 1' then 'Maleta 1'
      else 'Maleta 2'
    end,
    consignado_nome = case when situacao = 'CONSIGNADA' then btrim(local_planilha) end
   where rejeicao is null;

  insert into _ocorrencia
  select aba, linha, cod, 'REVISAR', motivo from (
    select aba, linha, cod, 'Venda registrada com local diferente de VENDIDO' as motivo
      from _imp where rejeicao is null and fonte <> 'CLS' and data_venda is not null and local_n <> 'VENDIDO'
    union all
    select aba, linha, cod, 'Data de venda inválida'
      from _imp where rejeicao is null and fonte <> 'CLS' and data_venda is null and coalesce(data_venda_invalida, false)
    union all
    select aba, linha, cod, 'Local do estoque vazio'
      from _imp where rejeicao is null and fonte <> 'CLS' and data_venda is null
                  and not coalesce(data_venda_invalida, false) and local_n = ''
    union all
    select aba, linha, cod, 'Data de compra inválida ou futura'
      from _imp where rejeicao is null
                  and (coalesce(data_compra_invalida, false) or data_compra > v_hoje)
  ) r;
  update _imp set data_aquisicao = case when data_compra <= v_hoje then data_compra end
   where rejeicao is null;

  -- RN-12: materiais e categorias são criados pela importação quando faltam.
  insert into app.material (nome)
  select distinct material from _imp i
   where rejeicao is null
     and not exists (select 1 from app.material m where lower(m.nome) = lower(i.material));
  insert into app.categoria (nome, usa_tamanho)
  select distinct categoria, lower(categoria) in ('anel', 'aliança') from _imp i
   where rejeicao is null
     and not exists (select 1 from app.categoria c where lower(c.nome) = lower(i.categoria));

  -- RN-94A: tamanho só em categoria que usa tamanho; o resto fica na origem, para revisão.
  update _imp i set tamanho_final = i.tamanho
    from app.categoria c
   where i.rejeicao is null and lower(c.nome) = lower(i.categoria) and c.usa_tamanho;
  insert into _ocorrencia
  select aba, linha, cod, 'REVISAR', 'Tamanho em categoria que não usa tamanho'
    from _imp where rejeicao is null and tamanho_final is null and tamanho_original is not null;

  for v_linha in select * from _imp where rejeicao is null order by fonte, linha loop
    select id into v_material from app.material where lower(nome) = lower(v_linha.material);
    select id, usa_tamanho into v_categoria, v_usa_tam from app.categoria where lower(nome) = lower(v_linha.categoria);

    -- RN-127: um consignatário por nome, reaproveitado entre as linhas e entre importações.
    v_consignatario := null;
    if v_linha.consignado_nome is not null then
      select id into v_consignatario
        from app.consignatario
       where ativo and lower(nome) = lower(v_linha.consignado_nome)
       order by id
       limit 1;
      if v_consignatario is null then
        insert into app.consignatario (nome) values (v_linha.consignado_nome)
          returning id into v_consignatario;
      end if;
    end if;

    insert into app.produto
      (codigo, descricao, material_id, categoria_id, modo_controle, peso_gramas, tamanho,
       indice_preco, valor_aquisicao, data_aquisicao, local_estoque, consignatario_id)
    values
      (v_linha.cod, v_linha.descr, v_material, v_categoria, 'UNITARIO',
       case when v_linha.peso > 0 then round(v_linha.peso, 3) end,
       v_linha.tamanho_final,
       case when v_linha.indice > 0 then round(v_linha.indice, 4) end,
       case when v_linha.fonte <> 'CLS' and v_linha.valor_compra >= 0 then round(v_linha.valor_compra, 2) end,
       case when v_linha.fonte <> 'CLS' then v_linha.data_aquisicao end,
       v_linha.local_estoque, v_consignatario)
    returning id into v_produto;

    insert into app.produto_origem
      (produto_id, lote_id, aba, linha, arquivo, local_original, tamanho_original, situacao_original)
    values
      (v_produto, v_lote, v_linha.aba, v_linha.linha, v_linha.arquivo,
       nullif(btrim(coalesce(v_linha.local_planilha, '')), ''), v_linha.tamanho_original, v_linha.situacao);

    -- RN-97: saldo 1 para peças em estoque e consignadas, pela função de escrita.
    if v_linha.situacao in ('EM_ESTOQUE', 'CONSIGNADA') then
      perform app._movimentar(v_produto, 'IMPLANTACAO', 1, v_hoje, null,
        case when v_linha.fonte <> 'CLS' and v_linha.valor_compra >= 0 then round(v_linha.valor_compra, 2) end,
        p_usuario_id);
    end if;

    -- RN-99: venda da planilha, sem cliente; R$ 0,01 é simbólico.
    if v_linha.data_venda is not null then
      insert into app.venda_historica (produto_id, lote_id, data_venda, valor_venda, valor_compra, simbolico)
      values (v_produto, v_lote, v_linha.data_venda,
              case when v_linha.valor_venda >= 0 then round(v_linha.valor_venda, 2) end,
              case when v_linha.valor_compra >= 0 then round(v_linha.valor_compra, 2) end,
              coalesce(round(v_linha.valor_venda, 2) = 0.01, false));
    end if;
  end loop;

  insert into app.importacao_ocorrencia (lote_id, aba, linha, codigo, tipo, motivo)
  select v_lote, aba, linha, codigo, tipo, motivo from _ocorrencia order by aba, linha, tipo;

  -- RN-103 e RN-105: contagens por aba.
  select coalesce(jsonb_object_agg(aba, dados), '{}') into v_contagens from (
    select i.aba, jsonb_build_object(
      'lidas',             count(*),
      'importadas',        count(*) filter (where rejeicao is null),
      'rejeitadas',        count(*) filter (where rejeicao is not null),
      'em_estoque',        count(*) filter (where situacao = 'EM_ESTOQUE'),
      'consignadas',       count(*) filter (where situacao = 'CONSIGNADA'),
      'vendidas',          count(*) filter (where situacao = 'VENDIDA'),
      'perdidas',          count(*) filter (where situacao = 'PERDIDA'),
      'a_revisar',         count(*) filter (where situacao = 'REVISAR'),
      'vendas_historicas', count(*) filter (where rejeicao is null and data_venda is not null),
      'ocorrencias_revisar', (select count(*) from _ocorrencia o where o.aba = i.aba and o.tipo = 'REVISAR')
    ) as dados
      from _imp i
     group by i.aba
  ) c;

  update app.importacao_lote set concluido_em = now(), contagens = v_contagens where id = v_lote;
  return v_lote;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privilégios. SELECT nas tabelas novas vem do privilégio padrão da migration
-- 0004 para nobreza_aplicacao; UPDATE em produto já cobre a coluna nova.
-- O anexo é removido de fato (RN-121): é o único DELETE do papel da aplicação.
-- ---------------------------------------------------------------------------
grant insert, update on app.consignatario       to nobreza_aplicacao;
grant insert, delete on app.consignatario_anexo to nobreza_aplicacao;

revoke execute on function app.cpf_valido(text) from public;
revoke execute on function app.validar_produto_consignatario() from public;
revoke execute on function app.validar_inativacao_consignatario() from public;
grant execute on function app.cpf_valido(text) to nobreza_aplicacao;

revoke execute on function app.importar_lote(bigint, text, jsonb, jsonb) from public;
grant execute on function app.importar_lote(bigint, text, jsonb, jsonb) to nobreza_aplicacao;

-- nobreza_leitura_dw: nada nas tabelas novas nem em produto.consignatario_id.
-- As concessões dele em produto são por coluna (migration 0008); esta
-- revogação só documenta e garante o estado esperado.
revoke all on app.consignatario, app.consignatario_anexo from nobreza_leitura_dw;
revoke all (consignatario_id) on app.produto from nobreza_leitura_dw;
