// RN-128: os cinco locais fixos viram registros do cadastro de locais e
// nenhuma peça muda de lugar. O banco de teste é montado até a migration
// anterior, recebe peças em todos os locais e só então recebe a migration
// dos locais. Dados de teste inventados.

import { rm } from "node:fs/promises";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { apagarEsquemasDeTeste } from "@/servidor/bd/banco-teste";
import type { Bd } from "@/servidor/bd/conexao";
import { aplicarMigracoes } from "@/servidor/bd/migracoes";
import { conectarComoDono, pastaDeMigracoesAte, urlMigracaoTeste } from "../apoio/banco";

const MIGRACAO = "0012_locais_estoque.sql";

let pastaAnterior: string;
let pastaAteEsta: string;
let dono: Bd;

beforeAll(async () => {
  await apagarEsquemasDeTeste(urlMigracaoTeste());
  pastaAnterior = await pastaDeMigracoesAte(MIGRACAO);
  pastaAteEsta = await pastaDeMigracoesAte(MIGRACAO, true);
  await aplicarMigracoes({ url: urlMigracaoTeste(), pasta: pastaAnterior });
  dono = conectarComoDono();
  await sql`insert into app.material (nome) values ('Prata')`.execute(dono);
  await sql`insert into app.categoria (nome) values ('Brinco')`.execute(dono);
  await sql`insert into app.consignatario (nome) values ('Pessoa de teste')`.execute(dono);
});

afterAll(async () => {
  await dono?.destroy();
  if (pastaAnterior) await rm(pastaAnterior, { recursive: true, force: true });
  if (pastaAteEsta) await rm(pastaAteEsta, { recursive: true, force: true });
});

describe("RN-128: migração dos locais fixos", () => {
  it("os cinco locais viram registros, as peças continuam onde estavam e a lista fixa deixa de existir", async () => {
    const locais: [string, string | null, boolean][] = [
      ["LOC-1", "Estoque", false],
      ["LOC-2", "Armário", false],
      ["LOC-3", "Maleta 1", false],
      ["LOC-4", "Maleta 2", false],
      ["LOC-5", "Consignado", true],
      ["LOC-6", null, false],
    ];
    for (const [codigo, local, consignado] of locais) {
      await sql`
        insert into app.produto (codigo, descricao, material_id, categoria_id, modo_controle, local_estoque, consignatario_id)
        select ${codigo}, 'Peça de teste', m.id, c.id, 'UNITARIO', ${local},
               case when ${consignado}::boolean then (select id from app.consignatario limit 1) end
          from app.material m, app.categoria c
      `.execute(dono);
    }
    const antes = await sql<{ codigo: string; local_estoque: string | null; consignatario_id: string | null }>`
      select codigo, local_estoque, consignatario_id from app.produto order by codigo
    `.execute(dono);

    const resultado = await aplicarMigracoes({ url: urlMigracaoTeste(), pasta: pastaAteEsta });
    expect(resultado.aplicadas).toEqual([MIGRACAO]);

    const cadastro = await sql<{ nome: string; consignado: boolean; ativo: boolean }>`
      select nome, consignado, ativo from app.local_estoque order by id
    `.execute(dono);
    expect(cadastro.rows).toEqual([
      { nome: "Estoque", consignado: false, ativo: true },
      { nome: "Armário", consignado: false, ativo: true },
      { nome: "Maleta 1", consignado: false, ativo: true },
      { nome: "Maleta 2", consignado: false, ativo: true },
      { nome: "Consignado", consignado: true, ativo: true },
    ]);

    const depois = await sql<{ codigo: string; local_estoque: string | null; consignatario_id: string | null; local_alterado_em: Date | null }>`
      select codigo, local_estoque, consignatario_id, local_alterado_em from app.produto order by codigo
    `.execute(dono);
    expect(depois.rows.map((r) => ({ codigo: r.codigo, local_estoque: r.local_estoque, consignatario_id: r.consignatario_id }))).toEqual(antes.rows);
    expect(depois.rows.every((r) => r.local_alterado_em === null)).toBe(true);

    // A lista fixa saiu; um local novo passa a ser aceito depois de cadastrado.
    const checks = await sql<{ n: number }>`
      select count(*)::int as n from pg_constraint
       where conrelid = 'app.produto'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%Maleta 1%'
    `.execute(dono);
    expect(checks.rows[0].n).toBe(0);
    await sql`insert into app.local_estoque (nome) values ('Vitrine de teste')`.execute(dono);
    await sql`update app.produto set local_estoque = 'Vitrine de teste' where codigo = 'LOC-6'`.execute(dono);
    const fora = await sql`update app.produto set local_estoque = 'Lugar fora do cadastro' where codigo = 'LOC-6'`
      .execute(dono)
      .catch((e: unknown) => e);
    expect((fora as { code?: string }).code).toBe("NJ006");
  });
});
