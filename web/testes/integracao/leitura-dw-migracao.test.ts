// Seção 6A: o Data Warehouse deixou de fazer parte do produto e o papel
// nobreza_leitura_dw perde todo privilégio no banco. O banco de teste é
// montado até a migration anterior (com as concessões das 0008 e 0012) e só
// então recebe a migration que as revoga.

import { rm } from "node:fs/promises";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { apagarEsquemasDeTeste } from "@/servidor/bd/banco-teste";
import type { Bd } from "@/servidor/bd/conexao";
import { aplicarMigracoes } from "@/servidor/bd/migracoes";
import { conectarComoDono, pastaDeMigracoesAte, urlMigracaoTeste } from "../apoio/banco";

const MIGRACAO = "0013_revogar_leitura_dw.sql";

let pastaAnterior: string;
let pastaAteEsta: string;
let dono: Bd;

/** Concessões do papel em tabelas, colunas, funções e esquemas do banco atual. */
async function concessoesDoPapel(): Promise<string[]> {
  const { rows } = await sql<{ objeto: string }>`
    with papel as (select oid from pg_roles where rolname = 'nobreza_leitura_dw')
    select 'tabela ' || c.oid::regclass::text as objeto
      from pg_class c, aclexplode(c.relacl) a, papel where a.grantee = papel.oid
    union
    select 'coluna ' || c.oid::regclass::text || '.' || t.attname
      from pg_attribute t join pg_class c on c.oid = t.attrelid, aclexplode(t.attacl) a, papel
     where a.grantee = papel.oid
    union
    select 'função ' || p.oid::regprocedure::text
      from pg_proc p, aclexplode(p.proacl) a, papel where a.grantee = papel.oid
    union
    select 'esquema ' || n.nspname
      from pg_namespace n, aclexplode(n.nspacl) a, papel where a.grantee = papel.oid
    order by 1
  `.execute(dono);
  return rows.map((r) => r.objeto);
}

beforeAll(async () => {
  await apagarEsquemasDeTeste(urlMigracaoTeste());
  pastaAnterior = await pastaDeMigracoesAte(MIGRACAO);
  pastaAteEsta = await pastaDeMigracoesAte(MIGRACAO, true);
  await aplicarMigracoes({ url: urlMigracaoTeste(), pasta: pastaAnterior });
  dono = conectarComoDono();
});

afterAll(async () => {
  await dono?.destroy();
  if (pastaAnterior) await rm(pastaAnterior, { recursive: true, force: true });
  if (pastaAteEsta) await rm(pastaAteEsta, { recursive: true, force: true });
});

describe("Seção 6A: papel nobreza_leitura_dw sem privilégios", () => {
  it("antes da migration o papel lê o que as migrations 0008 e 0012 deram", async () => {
    const antes = await concessoesDoPapel();
    expect(antes).toContain("esquema app");
    expect(antes).toContain("tabela app.venda");
    expect(antes).toContain("coluna app.produto.codigo");
    expect(antes).toContain("coluna app.local_estoque.nome");
  });

  it("depois da migration não sobra nenhuma concessão, nem a conexão ao banco", async () => {
    const resultado = await aplicarMigracoes({ url: urlMigracaoTeste(), pasta: pastaAteEsta });
    expect(resultado.aplicadas).toEqual([MIGRACAO]);
    expect(await concessoesDoPapel()).toEqual([]);

    const { rows } = await sql<{ conecta: boolean; esquema: boolean; tabela: boolean; coluna: boolean }>`
      select has_database_privilege('nobreza_leitura_dw', current_database(), 'CONNECT') as conecta,
             has_schema_privilege('nobreza_leitura_dw', 'app', 'USAGE') as esquema,
             has_table_privilege('nobreza_leitura_dw', 'app.venda', 'SELECT') as tabela,
             has_column_privilege('nobreza_leitura_dw', 'app.produto', 'codigo', 'SELECT') as coluna
    `.execute(dono);
    expect(rows[0]).toMatchObject({ conecta: false, esquema: false, tabela: false, coluna: false });
  });

  it("o papel continua existindo, para que um banco novo ainda possa ser criado do zero", async () => {
    const { rows } = await sql<{ existe: boolean }>`
      select exists (select 1 from pg_roles where rolname = 'nobreza_leitura_dw') as existe
    `.execute(dono);
    expect(rows[0].existe).toBe(true);
  });
});
