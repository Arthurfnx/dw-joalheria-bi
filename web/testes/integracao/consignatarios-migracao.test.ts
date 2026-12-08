// RN-127: migração dos nomes já digitados em produto.consignado_com para o
// cadastro de consignatários. O banco de teste é montado até a migration
// anterior, recebe peças com grafias diferentes do mesmo nome e só então
// recebe a migration dos consignatários. Dados de teste inventados.

import { rm } from "node:fs/promises";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { apagarEsquemasDeTeste } from "@/servidor/bd/banco-teste";
import type { Bd } from "@/servidor/bd/conexao";
import { aplicarMigracoes } from "@/servidor/bd/migracoes";
import { conectarComoDono, pastaDeMigracoesAte, urlMigracaoTeste } from "../apoio/banco";

const MIGRACAO = "0011_consignatarios.sql";

let pastaAnterior: string;
let pastaAteEsta: string;
let dono: Bd;

async function inserirProduto(codigo: string, local: string | null, consignadoCom: string | null): Promise<string> {
  const { rows } = await sql<{ id: string }>`
    insert into app.produto (codigo, descricao, material_id, categoria_id, modo_controle, local_estoque, consignado_com)
    select ${codigo}, 'Peça de teste', m.id, c.id, 'UNITARIO', ${local}, ${consignadoCom}
      from app.material m, app.categoria c
    returning id
  `.execute(dono);
  return rows[0].id;
}

beforeAll(async () => {
  await apagarEsquemasDeTeste(urlMigracaoTeste());
  // Pastas com as migrations anteriores à dos consignatários e até ela.
  pastaAnterior = await pastaDeMigracoesAte(MIGRACAO);
  pastaAteEsta = await pastaDeMigracoesAte(MIGRACAO, true);
  await aplicarMigracoes({ url: urlMigracaoTeste(), pasta: pastaAnterior });
  dono = conectarComoDono();
  await sql`insert into app.material (nome) values ('Prata')`.execute(dono);
  await sql`insert into app.categoria (nome) values ('Brinco')`.execute(dono);
});

afterAll(async () => {
  await dono?.destroy();
  if (pastaAnterior) await rm(pastaAnterior, { recursive: true, force: true });
  if (pastaAteEsta) await rm(pastaAteEsta, { recursive: true, force: true });
});

describe("RN-127: migração dos nomes antigos", () => {
  it("com uma peça que não respeita a regra nova, a migração aborta e nada é aplicado", async () => {
    // A regra antiga deixava passar nome sem local (o nulo não era comparado).
    const torta = await inserirProduto("MIG-TORTA", null, "Pessoa Sem Local Teste");
    await expect(aplicarMigracoes({ url: urlMigracaoTeste(), pasta: pastaAteEsta })).rejects.toThrow(
      /Falha ao aplicar 0011_consignatarios\.sql/,
    );
    const existe = await sql<{ existe: boolean }>`select to_regclass('app.consignatario') is not null as existe`.execute(dono);
    expect(existe.rows[0].existe).toBe(false);
    await sql`update app.produto set codigo = 'MIG-0', consignado_com = null where id = ${torta}`.execute(dono);
  });

  it("um consignatário por nome diferente, com a primeira grafia, e as peças ligadas a ele", async () => {
    const p1 = await inserirProduto("MIG-1", "Consignado", "Maria Teste");
    const p2 = await inserirProduto("MIG-2", "Consignado", "  MARIA TESTE ");
    const p3 = await inserirProduto("MIG-3", "Consignado", "maria teste");
    const p4 = await inserirProduto("MIG-4", "Consignado", "João Teste");
    const p5 = await inserirProduto("MIG-5", "Estoque", null);
    const p6 = await inserirProduto("MIG-6", null, null);

    const resultado = await aplicarMigracoes({ url: urlMigracaoTeste(), pasta: pastaAteEsta });
    expect(resultado.aplicadas).toEqual([MIGRACAO]);

    const pessoas = await sql<{ id: string; nome: string; cpf: string | null; ativo: boolean }>`
      select id, nome, cpf, ativo from app.consignatario order by nome
    `.execute(dono);
    expect(pessoas.rows.map((p) => [p.nome, p.cpf, p.ativo])).toEqual([
      ["João Teste", null, true],
      ["Maria Teste", null, true],
    ]);
    const [joao, maria] = pessoas.rows.map((p) => p.id);

    const produtos = await sql<{ id: string; consignatario_id: string | null }>`
      select id, consignatario_id from app.produto order by id
    `.execute(dono);
    expect(produtos.rows).toEqual([
      { id: expect.any(String), consignatario_id: null },
      { id: p1, consignatario_id: maria },
      { id: p2, consignatario_id: maria },
      { id: p3, consignatario_id: maria },
      { id: p4, consignatario_id: joao },
      { id: p5, consignatario_id: null },
      { id: p6, consignatario_id: null },
    ]);

    // A coluna de texto livre e a regra antiga deixaram de existir.
    const coluna = await sql<{ n: number }>`
      select count(*)::int as n from information_schema.columns
       where table_schema = 'app' and table_name = 'produto' and column_name = 'consignado_com'
    `.execute(dono);
    expect(coluna.rows[0].n).toBe(0);

    // Cada pessoa criada e cada peça ligada ficam na auditoria.
    const auditoria = await sql<{ entidade: string; acao: string; n: number }>`
      select entidade, acao, count(*)::int as n from app.auditoria
       where dados_depois ->> 'origem' = 'MIGRACAO_0011_CONSIGNATARIOS'
       group by entidade, acao order by entidade
    `.execute(dono);
    expect(auditoria.rows).toEqual([
      { entidade: "consignatario", acao: "CRIAR", n: 2 },
      { entidade: "produto", acao: "ALTERAR", n: 4 },
    ]);
  });

  it("depois da migração, a regra nova vale para as peças antigas", async () => {
    const erro = await sql`update app.produto set consignatario_id = null where codigo = 'MIG-1'`.execute(dono).catch((e: unknown) => e);
    expect((erro as { code?: string }).code).toBe("23514");
  });
});
