// Relatórios (RN-138 a RN-143) contra o banco de teste, com a aplicação
// conectada como nobreza_aplicacao. Dados de teste inventados pelo próprio
// teste; o histórico da planilha e as datas de entrada são gravados pelo dono
// do esquema, como fariam a importação e o cadastro em outra data.

import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Bd } from "@/servidor/bd/conexao";
import { ErroPermissao } from "@/servidor/erros";
import type { Ator } from "@/servidor/permissoes";
import { criarCadastro } from "@/servidor/servicos/cadastros";
import { criarConsignatario } from "@/servidor/servicos/consignatarios";
import { criarProduto } from "@/servidor/servicos/produtos";
import {
  opcoesRelatorios,
  PECAS_POR_PAGINA,
  produtosParados,
  vendasPorPeriodo,
  type FiltrosParados,
  type FiltrosVendas,
} from "@/servidor/servicos/relatorios";
import { cancelarVenda, confirmarVenda } from "@/servidor/servicos/vendas";
import {
  conectarComoAplicacao,
  conectarComoDono,
  criarAdministradorDeTeste,
  criarUsuarioPronto,
  nomeUnico,
  recriarBancoDeTeste,
} from "../apoio/banco";

let bd: Bd;
let dono: Bd;
let admin: Ator;
let vendedor: Ator;

const ids = {} as Record<"ouro" | "prata" | "aco" | "latao" | "cobre" | "anel" | "colar" | "brinco", string>;
const codigos = {} as Record<string, string>;
let pessoaNome: string;

/** Data de referência dos produtos parados: fim de mês, um ano depois de um fevereiro bissexto. */
const HOJE = "2025-03-31";

const TODAS: FiltrosVendas = { materialId: null, tipoId: null, ano: null, mes: null };
const PARADOS: FiltrosParados = { materialId: null, tipoId: null, limiteDias: 90, pagina: 1 };

async function produto(
  materialId: string,
  categoriaId: string,
  saldo: number,
  extra: Record<string, unknown> = {},
): Promise<string> {
  const codigo = nomeUnico("REL-").toUpperCase();
  const id = await criarProduto(bd, admin, {
    produto: {
      codigo,
      descricao: "Peça de teste",
      materialId,
      categoriaId,
      modoControle: saldo > 1 ? "QUANTIDADE" : "UNITARIO",
      ...extra,
    },
    saldoInicial: saldo,
  });
  codigos[id] = codigo;
  return id;
}

/** Entrada no sistema ao meio-dia de São Paulo da data dada (ou no instante exato dado). */
async function entrouEm(id: string, quando: string) {
  const momento = quando.includes("T") ? sql`${quando}::timestamptz` : sql`(${quando}::date + time '12:00') at time zone 'America/Sao_Paulo'`;
  await sql`update app.produto set criado_em = ${momento} where id = ${id}`.execute(dono);
}

function vender(dataVenda: string, itens: { produtoId: string; quantidade?: number; precoPraticado: string }[]) {
  return confirmarVenda(bd, admin, {
    chave: randomUUID(),
    dataVenda,
    observacao: "",
    itens: itens.map((i) => ({ quantidade: 1, ...i })),
  });
}

beforeAll(async () => {
  await recriarBancoDeTeste();
  bd = conectarComoAplicacao();
  dono = conectarComoDono();
  admin = (await criarAdministradorDeTeste(bd)).ator;
  vendedor = (await criarUsuarioPronto(bd, admin, "VENDEDOR")).ator;

  for (const [chave, tipo, nome] of [
    ["ouro", "material", "Ouro"],
    ["prata", "material", "Prata"],
    ["aco", "material", "Aço"],
    ["latao", "material", "Latão"],
    ["cobre", "material", "Cobre"],
    ["anel", "categoria", "Anel"],
    ["colar", "categoria", "Colar"],
    ["brinco", "categoria", "Brinco"],
  ] as const) {
    ids[chave] = await criarCadastro(bd, admin, { tipo, nome });
  }

  // Vendas do sistema.
  await vender("2024-03-05", [{ produtoId: await produto(ids.ouro, ids.anel, 1), precoPraticado: "100,00" }]);
  const lote = await produto(ids.ouro, ids.colar, 5);
  await vender("2025-03-07", [
    { produtoId: lote, quantidade: 3, precoPraticado: "20,00" },
    // Item de preço zero: conta nas peças e soma zero na receita.
    { produtoId: await produto(ids.prata, ids.anel, 1), precoPraticado: "0" },
  ]);
  const cancelada = await vender("2025-03-07", [{ produtoId: await produto(ids.prata, ids.anel, 1), precoPraticado: "50,00" }]);
  await cancelarVenda(bd, admin, { id: cancelada.id, motivo: "Teste de cancelamento" });

  // Histórico da planilha (RN-99): cada linha é uma peça.
  const historicos = {
    prataAnel: await produto(ids.prata, ids.anel, 0),
    ouroAnel: await produto(ids.ouro, ids.anel, 0),
    ouroColar: await produto(ids.ouro, ids.colar, 0),
  };
  await dono.transaction().execute(async (trx) => {
    const { rows } = await sql<{ id: string }>`
      insert into app.importacao_lote (arquivo, usuario_id) values ('planilha-de-teste.xlsx', ${admin.id}) returning id`.execute(trx);
    const linhas: Array<[string, string, string | null, boolean]> = [
      [historicos.prataAnel, "2025-03-07", "200.00", false],
      [historicos.prataAnel, "2025-03-31", "0.01", true],
      [historicos.ouroAnel, "2025-04-02", null, false],
      [historicos.ouroColar, "2023-12-31", "15.50", false],
    ];
    for (const [produtoId, data, valor, simbolico] of linhas) {
      await sql`
        insert into app.venda_historica (produto_id, lote_id, data_venda, valor_venda, valor_compra, simbolico)
        values (${produtoId}, ${rows[0].id}, ${data}::date, ${valor}::numeric, null, ${simbolico})`.execute(trx);
    }
  });

  // Produtos parados, todos em Aço: 100 anéis com 5 parados; 5 colares com 4 parados; 1 brinco recente.
  const pessoa = nomeUnico("Pessoa de teste ");
  pessoaNome = pessoa;
  const consignatarioId = await criarConsignatario(bd, admin, { nome: pessoa });
  const entradas: Array<[string, string, number, string, Record<string, unknown>?]> = [
    ["anelHoje", ids.anel, 95, HOJE],
    ["anelBissexto", ids.anel, 5, "2024-02-29", { localEstoque: "Armário" }],
    ["colar90", ids.colar, 1, "2024-12-31"],
    ["colar731", ids.colar, 1, "2023-03-31", { localEstoque: "Consignado", consignatarioId }],
    ["colar121", ids.colar, 1, "2024-11-30"],
    ["colar182", ids.colar, 1, "2024-09-30"],
    ["colar89", ids.colar, 1, "2025-01-01"],
    ["brinco31", ids.brinco, 1, "2025-02-28"],
  ];
  for (const [chave, categoria, saldo, data, extra] of entradas) {
    const id = await produto(ids.aco, categoria, saldo, extra);
    await entrouEm(id, data);
    codigos[chave] = codigos[id];
  }
  // Fora: saldo zero e produto inativo com saldo, ambos antigos.
  await entrouEm(await produto(ids.aco, ids.colar, 0), "2020-01-01");
  const inativo = await produto(ids.aco, ids.colar, 1);
  await entrouEm(inativo, "2020-01-01");
  // RN-24 impede desativar com saldo; o gatilho é suspenso só para provar que a consulta também filtra o inativo.
  await dono.transaction().execute(async (trx) => {
    await sql`alter table app.produto disable trigger produto_validar`.execute(trx);
    await sql`update app.produto set ativo = false where id = ${inativo}`.execute(trx);
    await sql`alter table app.produto enable trigger produto_validar`.execute(trx);
  });

  // Paginação: 51 produtos em Latão.
  for (let i = 0; i < PECAS_POR_PAGINA + 1; i += 1) await produto(ids.latao, ids.brinco, 1);

  // Fuso: 01h00 UTC do dia 31 ainda é dia 30 em São Paulo.
  await entrouEm(await produto(ids.cobre, ids.anel, 1), "2025-03-31T01:00:00Z");
}, 120000);

afterAll(async () => {
  await bd?.destroy();
  await dono?.destroy();
});

describe("Vendas por período (RN-139, RN-140)", () => {
  it("RN-139: sem filtro, uma linha por ano com venda, somando sistema e planilha", async () => {
    const r = await vendasPorPeriodo(bd, admin, TODAS);
    expect(r.nivel).toBe("ano");
    expect(r.periodos).toEqual([
      { periodo: "2023", pecas: 1, receita: "15.50" },
      { periodo: "2024", pecas: 1, receita: "100.00" },
      { periodo: "2025", pecas: 7, receita: "260.00" },
    ]);
    expect(r.total).toEqual({ pecas: 9, receita: "375.50" });
  });

  it("RN-139: com ano, só os meses com venda daquele ano", async () => {
    const r = await vendasPorPeriodo(bd, admin, { ...TODAS, ano: 2025 });
    expect(r.nivel).toBe("mes");
    expect(r.periodos).toEqual([
      { periodo: "2025-03", pecas: 6, receita: "260.00" },
      { periodo: "2025-04", pecas: 1, receita: "0.00" },
    ]);
    expect(r.total).toEqual({ pecas: 7, receita: "260.00" });
  });

  it("RN-139: com ano e mês, todos os dias do mês, com zero onde não houve venda", async () => {
    const r = await vendasPorPeriodo(bd, admin, { ...TODAS, ano: 2025, mes: 3 });
    expect(r.nivel).toBe("dia");
    expect(r.periodos).toHaveLength(31);
    expect(r.periodos[0]).toEqual({ periodo: "2025-03-01", pecas: 0, receita: "0.00" });
    expect(r.periodos[6]).toEqual({ periodo: "2025-03-07", pecas: 5, receita: "260.00" });
    expect(r.periodos[30]).toEqual({ periodo: "2025-03-31", pecas: 1, receita: "0.00" });
    expect(r.total).toEqual({ pecas: 6, receita: "260.00" });
  });

  it("RN-139: fevereiro de ano bissexto tem 29 dias, mesmo sem vendas", async () => {
    const r = await vendasPorPeriodo(bd, admin, { ...TODAS, ano: 2024, mes: 2 });
    expect(r.periodos).toHaveLength(29);
    expect(r.periodos.at(-1)!.periodo).toBe("2024-02-29");
    expect(r.total).toEqual({ pecas: 0, receita: "0.00" });
  });

  it("RN-140: venda cancelada fica fora", async () => {
    // A cancelada (R$ 50,00, Prata) foi no mesmo dia 07/03/2025: o dia soma 260,00, não 310,00.
    const r = await vendasPorPeriodo(bd, admin, { ...TODAS, materialId: ids.prata });
    expect(r.periodos).toEqual([{ periodo: "2025", pecas: 3, receita: "200.00" }]);
  });

  it("RN-140: na planilha, valor simbólico e vazio contam nas peças e ficam fora da receita", async () => {
    const r = await vendasPorPeriodo(bd, admin, { ...TODAS, ano: 2025, mes: 4 });
    expect(r.periodos[1]).toEqual({ periodo: "2025-04-02", pecas: 1, receita: "0.00" });
    const marco = await vendasPorPeriodo(bd, admin, { ...TODAS, ano: 2025, mes: 3, materialId: ids.prata });
    expect(marco.periodos[30]).toEqual({ periodo: "2025-03-31", pecas: 1, receita: "0.00" });
    expect(marco.total).toEqual({ pecas: 3, receita: "200.00" });
  });

  it("RN-140: filtros de material e de tipo de peça, combinados com a hierarquia", async () => {
    const colar = await vendasPorPeriodo(bd, admin, { ...TODAS, tipoId: ids.colar });
    expect(colar.periodos).toEqual([
      { periodo: "2023", pecas: 1, receita: "15.50" },
      { periodo: "2025", pecas: 3, receita: "60.00" },
    ]);
    const ouroAnel = await vendasPorPeriodo(bd, admin, { ...TODAS, materialId: ids.ouro, tipoId: ids.anel });
    expect(ouroAnel.periodos).toEqual([
      { periodo: "2024", pecas: 1, receita: "100.00" },
      { periodo: "2025", pecas: 1, receita: "0.00" },
    ]);
    const ouroAnelMeses = await vendasPorPeriodo(bd, admin, { ...TODAS, materialId: ids.ouro, tipoId: ids.anel, ano: 2025 });
    expect(ouroAnelMeses.periodos).toEqual([{ periodo: "2025-04", pecas: 1, receita: "0.00" }]);
  });

  it("RN-139: mês sem ano é ignorado (volta ao nível dos anos)", async () => {
    const r = await vendasPorPeriodo(bd, admin, { ...TODAS, mes: 3 });
    expect(r.nivel).toBe("ano");
    expect(r.total.pecas).toBe(9);
  });
});

describe("Produtos parados (RN-141 a RN-143)", () => {
  const aco = () => ({ ...PARADOS, materialId: ids.aco });

  it("RN-141: tempo parado em anos, meses e dias pela diferença de calendário, com as datas de borda", async () => {
    const r = await produtosParados(bd, admin, aco(), HOJE);
    expect(r.hoje).toBe(HOJE);
    const tempo = (chave: string) => r.pecas.linhas.find((l) => l.codigo === codigos[chave])!.tempo;
    expect(tempo("anelHoje")).toEqual({ anos: 0, meses: 0, dias: 0, totalDias: 0 });
    // 29/02/2024 (bissexto) até 31/03/2025.
    expect(tempo("anelBissexto")).toEqual({ anos: 1, meses: 1, dias: 2, totalDias: 396 });
    // Fim de mês até fim de mês: meses inteiros.
    expect(tempo("colar90")).toEqual({ anos: 0, meses: 3, dias: 0, totalDias: 90 });
    expect(tempo("colar731")).toEqual({ anos: 2, meses: 0, dias: 0, totalDias: 731 });
    expect(tempo("colar121")).toEqual({ anos: 0, meses: 4, dias: 1, totalDias: 121 });
    expect(tempo("colar182")).toEqual({ anos: 0, meses: 6, dias: 1, totalDias: 182 });
    expect(tempo("colar89")).toEqual({ anos: 0, meses: 2, dias: 30, totalDias: 89 });
    expect(tempo("brinco31")).toEqual({ anos: 0, meses: 1, dias: 3, totalDias: 31 });
  });

  it("RN-141: a data de entrada é a de criado_em no fuso de São Paulo", async () => {
    const r = await produtosParados(bd, admin, { ...PARADOS, materialId: ids.cobre }, HOJE);
    expect(r.pecas.linhas).toHaveLength(1);
    expect(r.pecas.linhas[0].dataEntrada).toBe("2025-03-30");
    expect(r.pecas.linhas[0].tempo).toEqual({ anos: 0, meses: 0, dias: 1, totalDias: 1 });
  });

  it("RN-142: peças paradas, % com uma casa e média ponderada pelo saldo, por material e tipo", async () => {
    const r = await produtosParados(bd, admin, aco(), HOJE);
    expect(r.grupos.map((g) => [g.tipo, g.emEstoque, g.parados, g.percentual])).toEqual([
      ["Colar", 5, 4, "80.0"],
      ["Anel", 100, 5, "5.0"],
      ["Brinco", 1, 0, "0.0"],
    ]);
    const [colar, anel, brinco] = r.grupos;
    expect(colar.material).toBe("Aço");
    // (90 + 731 + 121 + 182 + 89) ÷ 5 = 242,6 → 243 dias.
    expect(colar.media.totalDias).toBe(243);
    expect(colar.maisAntiga).toEqual({ anos: 2, meses: 0, dias: 0, totalDias: 731 });
    // (5 × 396 + 95 × 0) ÷ 100 = 19,8 → 20 dias.
    expect(anel.media).toEqual({ anos: 0, meses: 0, dias: 20, totalDias: 20 });
    expect(anel.maisAntiga).toEqual({ anos: 1, meses: 1, dias: 2, totalDias: 396 });
    expect(brinco.media).toEqual({ anos: 0, meses: 1, dias: 3, totalDias: 31 });
  });

  it("RN-142: linha de total com as mesmas regras", async () => {
    const r = await produtosParados(bd, admin, aco(), HOJE);
    // 9 paradas em 106 peças = 8,49%; média (1980 + 1213 + 31) ÷ 106 = 30,4 → 30 dias.
    expect(r.total).toEqual({
      emEstoque: 106,
      parados: 9,
      percentual: "8.5",
      maisAntiga: { anos: 2, meses: 0, dias: 0, totalDias: 731 },
      // 30 dias antes de 31/03 é 01/03: ainda não fecha um mês.
      media: { anos: 0, meses: 0, dias: 30, totalDias: 30 },
    });
  });

  it("RN-142: o limite define o que é parada; empate na % desempata por peças paradas", async () => {
    const r = await produtosParados(bd, admin, { ...aco(), limiteDias: 30 }, HOJE);
    expect(r.grupos.map((g) => [g.tipo, g.parados, g.percentual])).toEqual([
      ["Colar", 5, "100.0"],
      ["Brinco", 1, "100.0"],
      ["Anel", 5, "5.0"],
    ]);
    // O limite não esconde peças da lista.
    expect(r.pecas.total).toBe(8);
  });

  it("RN-142: o filtro de tipo de peça restringe a tabela e a lista", async () => {
    const r = await produtosParados(bd, admin, { ...aco(), tipoId: ids.colar }, HOJE);
    expect(r.grupos).toHaveLength(1);
    expect(r.total?.emEstoque).toBe(5);
    expect(r.pecas.total).toBe(5);
  });

  it("RN-143: produto inativo e saldo zero ficam fora; lista das paradas há mais tempo para as mais recentes", async () => {
    const r = await produtosParados(bd, admin, aco(), HOJE);
    expect(r.pecas.total).toBe(8);
    expect(r.pecas.linhas.map((l) => l.tempo.totalDias)).toEqual([731, 396, 182, 121, 90, 89, 31, 0]);
    const consignada = r.pecas.linhas[0];
    expect(consignada).toMatchObject({ material: "Aço", tipo: "Colar", local: "Consignado", consignatarioNome: pessoaNome, saldo: 1 });
    expect(consignada.dataEntrada).toBe("2023-03-31");
    expect(r.pecas.linhas[1]).toMatchObject({ local: "Armário", consignatarioNome: null, saldo: 5 });
  });

  it("RN-143: lista paginada com 50 por página, informando o total", async () => {
    const latao = { ...PARADOS, materialId: ids.latao };
    const p1 = await produtosParados(bd, admin, latao, HOJE);
    expect(p1.pecas).toMatchObject({ total: 51, pagina: 1, paginas: 2 });
    expect(p1.pecas.linhas).toHaveLength(50);
    const p2 = await produtosParados(bd, admin, { ...latao, pagina: 2 }, HOJE);
    expect(p2.pecas.linhas).toHaveLength(1);
    // Página além da última volta à última.
    const alem = await produtosParados(bd, admin, { ...latao, pagina: 99 }, HOJE);
    expect(alem.pecas.pagina).toBe(2);
  });

  it("RN-142: sem peças em estoque nos filtros, sem total", async () => {
    const r = await produtosParados(bd, admin, { ...PARADOS, materialId: ids.prata, tipoId: ids.colar }, HOJE);
    expect(r.total).toBeNull();
    expect(r.grupos).toEqual([]);
    expect(r.pecas).toEqual({ linhas: [], total: 0, pagina: 1, paginas: 1 });
  });

  it("RN-141: sem data fixada, vale hoje em São Paulo", async () => {
    const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
    const r = await produtosParados(bd, admin, { ...PARADOS, materialId: ids.latao });
    expect(r.hoje).toBe(hoje);
    expect(r.pecas.linhas[0].tempo.totalDias).toBe(0);
  });
});

describe("Acesso (RN-138)", () => {
  it("RN-138: o vendedor não acessa os relatórios", async () => {
    await expect(opcoesRelatorios(bd, vendedor)).rejects.toBeInstanceOf(ErroPermissao);
    await expect(vendasPorPeriodo(bd, vendedor, TODAS)).rejects.toBeInstanceOf(ErroPermissao);
    await expect(produtosParados(bd, vendedor, PARADOS)).rejects.toBeInstanceOf(ErroPermissao);
  });

  it("RN-138: o administrador recebe as opções de filtro do cadastro", async () => {
    const o = await opcoesRelatorios(bd, admin);
    expect(o.materiais.map((m) => m.nome)).toEqual(["Aço", "Cobre", "Latão", "Ouro", "Prata"]);
    expect(o.tipos.map((t) => t.nome)).toEqual(["Anel", "Brinco", "Colar"]);
  });
});
