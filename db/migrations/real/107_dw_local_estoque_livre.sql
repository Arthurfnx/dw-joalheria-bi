-- =============================================================================
-- 107_dw_local_estoque_livre.sql — locais de estoque cadastráveis.
--
-- Na aplicação os locais deixaram de ser uma lista fixa e viraram um cadastro
-- do administrador (nome com até 60 caracteres). O DW passa a aceitar qualquer
-- local cadastrado. A peça consignada continua chegando só como 'Consignado',
-- sem o nome da pessoa: a extração troca o local marcado como consignação por
-- esse texto e nunca lê a pessoa.
--
-- Idempotente (scripts/run_migrations_real.ps1 reaplica todos os arquivos):
--   - remove o CHECK da lista fixa de dw.dim_produto;
--   - aumenta dw.dim_produto.local_estoque para varchar(60). O PostgreSQL não
--     muda o tipo de coluna usada por view, por isso bi.vw_dim_produto é
--     removida antes e recriada logo depois por db/views/real/bi_views.sql,
--     aplicado em seguida pelo mesmo script (e o SELECT de bi_leitura volta
--     com db/seguranca/bi_leitura_real.sql). Só acontece uma vez: nas
--     execuções seguintes a coluna já tem 60 caracteres.
-- Não edita as migrations 103 e 104, já aplicadas.
-- =============================================================================

ALTER TABLE dw.dim_produto DROP CONSTRAINT IF EXISTS ck_dim_produto_local;

DO $$
BEGIN
    IF (SELECT character_maximum_length
          FROM information_schema.columns
         WHERE table_schema = 'dw' AND table_name = 'dim_produto' AND column_name = 'local_estoque')
       IS DISTINCT FROM 60 THEN
        DROP VIEW IF EXISTS bi.vw_dim_produto;
        ALTER TABLE dw.dim_produto ALTER COLUMN local_estoque TYPE varchar(60);
    END IF;
END
$$;

COMMENT ON COLUMN dw.dim_produto.local_estoque IS
    'Nome do local no cadastro de locais da aplicação (até 60 caracteres). Peça consignada = ''Consignado'', sem o nome da pessoa. Vazio sem local.';
COMMENT ON TABLE dw.dim_produto IS
    'Catálogo do banco operacional. tipo_peca = categoria da aplicação. local_estoque: nome do local cadastrado; Consignado sem o nome da pessoa. preco_sugerido_atual = app.preco_sugerido(produto, data de referência) (RN-68).';
COMMENT ON TABLE staging.produto IS
    'Produtos com material, categoria e subcategoria por nome. local_estoque traz o nome do local cadastrado; peça consignada só como Consignado, sem o nome da pessoa. preco_sugerido_* vêm de app.preco_sugerido (RN-68).';
