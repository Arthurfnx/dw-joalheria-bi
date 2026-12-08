// Locais de estoque e mudança de peças em lote (RN-128 a RN-137) contra o
// PostgreSQL do banco de teste, com a aplicação conectada como
// nobreza_aplicacao. Dados de teste inventados.

import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Bd } from "@/servidor/bd/conexao";
import { ErroNegocio, ErroPermissao } from "@/servidor/erros";
import { formatarPonto } from "@/servidor/locais-mudanca";
import { permissaoDaRota, temPermissao, type Ator } from "@/servidor/permissoes";
import { criarCadastro } from "@/servidor/servicos/cadastros";
import { criarConsignatario, definirSituacaoConsignatario } from "@/servidor/servicos/consignatarios";
import { movimentarEstoque } from "@/servidor/servicos/estoque";
import {
  criarLocal,
  definirSituacaoLocal,
  listarLocais,
  listarLocaisParaProduto,
  moverPecas,
  opcoesDeMudanca,
  pecasDaOrigem,
  renomearLocal,
} from "@/servidor/servicos/locais";
import { buscarProdutos, criarProduto, editarProduto, obterProduto } from "@/servidor/servicos/produtos";
import {
  conectarComoAplicacao,
  conectarComoLeituraDw,
  criarAdministradorDeTeste,
  criarUsuarioPronto,
  nomeUnico,
  recriarBancoDeTeste,
} from "../apoio/banco";

let bd: Bd;
let admin: Ator;
let vendedor: Ator;
let prata: string;
let brinco: string;

const local = (localId: string) => formatarPonto({ tipo: "local", localId });
const pessoa = (consignatarioId: string) => formatarPonto({ tipo: "pessoa", consignatarioId });

function codigo(erro: unknown): string | undefined {
  return (erro as { code?: string }).code;
}

async function idDoLocal(nome: string): Promise<string> {
  const l = (await listarLocaisParaProduto(bd, admin)).find((x) => x.nome === nome);
  if (!l) throw new Error(`Local ${nome} não encontrado.`);
  return l.id;
}

async function novoLocal(): Promise<{ id: string; nome: string }> {
  const nome = nomeUnico("Gaveta ");
  return { id: await criarLocal(bd, admin, { nome }), nome };
}

async function novaPessoa(): Promise<string> {
  return criarConsignatario(bd, admin, { nome: nomeUnico("Pessoa de teste ") });
}

async function novoProduto(extra: Record<string, unknown> = {}, saldoInicial: number | null = 1): Promise<string> {
  return criarProduto(bd, admin, {
    produto: {
      codigo: nomeUnico("LOC-").toUpperCase(),
      descricao: "Peça de teste",
      materialId: prata,
      categoriaId: brinco,
      modoControle: "UNITARIO",
      ...extra,
    },
    saldoInicial,
  });
}

async function ondeEsta(ids: string[]) {
  const linhas = await bd
    .selectFrom("app.produto")
    .select(["id", "local_estoque", "consignatario_id", "local_alterado_em"])
    .where("id", "in", ids)
    .orderBy("id")
    .execute();
  return linhas;
}

beforeAll(async () => {
  await recriarBancoDeTeste();
  bd = conectarComoAplicacao();
  admin = (await criarAdministradorDeTeste(bd)).ator;
  vendedor = (await criarUsuarioPronto(bd, admin, "VENDEDOR")).ator;
  prata = await criarCadastro(bd, admin, { tipo: "material", nome: "Prata" });
  brinco = await criarCadastro(bd, admin, { tipo: "categoria", nome: "Brinco" });
});

afterAll(async () => {
  await bd?.destroy();
});

describe("RN-128 a RN-131: cadastro de locais", () => {
  it("os cinco locais existem, com Consignado marcado, e a lista mostra as peças com saldo", async () => {
    const locais = await listarLocais(bd, admin);
    expect(locais.map((l) => [l.nome, l.consignado, l.ativo])).toEqual([
      ["Estoque", false, true],
      ["Armário", false, true],
      ["Maleta 1", false, true],
      ["Maleta 2", false, true],
      ["Consignado", true, true],
    ]);
    const antes = locais.find((l) => l.nome === "Maleta 2")!.pecas;
    await novoProduto({ localEstoque: "Maleta 2" });
    await novoProduto({ localEstoque: "Maleta 2" }, null);
    expect((await listarLocais(bd, admin)).find((l) => l.nome === "Maleta 2")!.pecas).toBe(antes + 1);
  });

  it("nome único sem diferenciar maiúsculas, sem espaços nas pontas e até 60 caracteres", async () => {
    const { nome } = await novoLocal();
    await expect(criarLocal(bd, admin, { nome: nome.toUpperCase() })).rejects.toThrow(/Já existe um local/);
    await expect(criarLocal(bd, admin, { nome: "x".repeat(61) })).rejects.toThrow(/60 caracteres/);
    const id = await criarLocal(bd, admin, { nome: `  ${nomeUnico("Vitrine ")}  ` });
    const criado = (await listarLocais(bd, admin)).find((l) => l.id === id)!;
    expect(criado.nome).toBe(criado.nome.trim());
    const erro = await bd.insertInto("app.local_estoque").values({ nome: " com espaço" }).execute().catch((e: unknown) => e);
    expect(codigo(erro)).toBe("23514");
  });

  it("renomear um local atualiza as peças, sem contar como mudança de local", async () => {
    const { id, nome } = await novoLocal();
    const peca = await novoProduto({ localEstoque: nome });
    const novoNome = nomeUnico("Gaveta renomeada ");
    await renomearLocal(bd, admin, { id, nome: novoNome });
    const [linha] = await ondeEsta([peca]);
    expect(linha).toMatchObject({ local_estoque: novoNome, local_alterado_em: null });
    expect((await buscarProdutos(bd, admin, { local: novoNome })).produtos.map((p) => p.id)).toEqual([peca]);
    // Um local inativo também pode ser renomeado: as peças sem saldo acompanham.
    await movimentarEstoque(bd, admin, { produtoId: peca, tipo: "SAIDA_PERDA", quantidade: 1, dataOcorrencia: "2026-01-02", motivo: "Teste" });
    await definirSituacaoLocal(bd, admin, { id, ativo: false });
    const ultimo = nomeUnico("Gaveta antiga ");
    await renomearLocal(bd, admin, { id, nome: ultimo });
    expect((await ondeEsta([peca]))[0].local_estoque).toBe(ultimo);
  });

  it("Consignado não pode ser renomeado, inativado nem perder a marca, no servidor e no banco", async () => {
    const consignado = await idDoLocal("Consignado");
    await expect(renomearLocal(bd, admin, { id: consignado, nome: "Consignação" })).rejects.toThrow(/não pode ser renomeado/);
    await expect(definirSituacaoLocal(bd, admin, { id: consignado, ativo: false })).rejects.toThrow(/não pode ser inativado/);
    for (const mudanca of [{ nome: "Consignação" }, { ativo: false }]) {
      const erro = await bd.updateTable("app.local_estoque").set(mudanca).where("id", "=", consignado).execute().catch((e: unknown) => e);
      expect(codigo(erro)).toBe("NJ005");
    }
    // A marca não muda nem pelo dono da tabela; o papel da aplicação nem tem o privilégio.
    const semPrivilegio = await sql`update app.local_estoque set consignado = false where id = ${consignado}`
      .execute(bd)
      .catch((e: unknown) => e);
    expect(codigo(semPrivilegio)).toBe("42501");
  });

  it("inativar um local com peça com saldo é recusado; sem saldo, é aceito e o local some das escolhas", async () => {
    const { id, nome } = await novoLocal();
    const peca = await novoProduto({ localEstoque: nome });
    await expect(definirSituacaoLocal(bd, admin, { id, ativo: false })).rejects.toThrow(/ainda tem 1 peça/);
    const erro = await bd.updateTable("app.local_estoque").set({ ativo: false }).where("id", "=", id).execute().catch((e: unknown) => e);
    expect(codigo(erro)).toBe("NJ005");
    await movimentarEstoque(bd, admin, { produtoId: peca, tipo: "SAIDA_PERDA", quantidade: 1, dataOcorrencia: "2026-01-02", motivo: "Teste" });
    await definirSituacaoLocal(bd, admin, { id, ativo: false });
    await expect(definirSituacaoLocal(bd, admin, { id, ativo: false })).rejects.toThrow(/já está inativo/);
    const { destinos } = await opcoesDeMudanca(bd, admin);
    expect(destinos.map((d) => d.valor)).not.toContain(local(id));
    await definirSituacaoLocal(bd, admin, { id, ativo: true });
    expect((await opcoesDeMudanca(bd, admin)).destinos.map((d) => d.valor)).toContain(local(id));
  });

  it("local inativo não é atribuído a uma peça que não o tinha, mas a peça que já está nele continua editável", async () => {
    const { id, nome } = await novoLocal();
    const peca = await novoProduto({ localEstoque: nome }, null);
    await definirSituacaoLocal(bd, admin, { id, ativo: false });
    await expect(novoProduto({ localEstoque: nome })).rejects.toThrow(/Local de estoque inexistente ou inativo/);
    const erro = await bd
      .insertInto("app.produto")
      .values({ codigo: nomeUnico("DIR-").toUpperCase(), descricao: "x", material_id: prata, categoria_id: brinco, modo_controle: "UNITARIO", local_estoque: nome })
      .execute()
      .catch((e: unknown) => e);
    expect(codigo(erro)).toBe("NJ006");
    const outra = await novoProduto({ localEstoque: "Estoque" }, null);
    const direto = await bd.updateTable("app.produto").set({ local_estoque: nome }).where("id", "=", outra).execute().catch((e: unknown) => e);
    expect(codigo(direto)).toBe("NJ006");
    // Editar outra coisa da peça que já está no local inativo funciona.
    const { produto: p } = await obterProduto(bd, admin, peca);
    await editarProduto(bd, admin, {
      id: peca,
      produto: { codigo: p.codigo, descricao: "Descrição nova", materialId: prata, categoriaId: brinco, modoControle: "UNITARIO", localEstoque: nome },
    });
    expect((await ondeEsta([peca]))[0]).toMatchObject({ local_estoque: nome, local_alterado_em: null });
  });

  it("mudar o local pela edição registra o momento da mudança", async () => {
    const peca = await novoProduto({ localEstoque: "Estoque" });
    const { produto: p } = await obterProduto(bd, admin, peca);
    await editarProduto(bd, admin, {
      id: peca,
      produto: { codigo: p.codigo, descricao: p.descricao, materialId: prata, categoriaId: brinco, modoControle: "UNITARIO", localEstoque: "Armário" },
    });
    expect((await obterProduto(bd, admin, peca)).produto.local_alterado_em).toBeInstanceOf(Date);
  });
});

describe("RN-132 a RN-136: mover peças", () => {
  it("de um Consignado – Pessoa para Armário: todas as peças marcadas mudam e o saldo não muda", async () => {
    const joao = await novaPessoa();
    const pecas = [
      await novoProduto({ localEstoque: "Consignado", consignatarioId: joao }),
      await novoProduto({ localEstoque: "Consignado", consignatarioId: joao }),
      await novoProduto({ localEstoque: "Consignado", consignatarioId: joao }),
    ];
    const { pecas: lista, rotulo } = await pecasDaOrigem(bd, admin, pessoa(joao));
    expect(lista.map((p) => p.id).sort()).toEqual([...pecas].sort());
    expect(rotulo).toMatch(/^Consignado – pessoa de teste/i);

    const armario = await idDoLocal("Armário");
    const saldosAntes = await bd.selectFrom("app.saldo_estoque").select(["produto_id", "quantidade"]).where("produto_id", "in", pecas).orderBy("produto_id").execute();
    const movimentosAntes = await bd.selectFrom("app.movimentacao_estoque").select(sql<number>`count(*)::int`.as("n")).executeTakeFirstOrThrow();
    const r = await moverPecas(bd, admin, { origem: pessoa(joao), destino: local(armario), produtos: pecas });
    expect(r).toMatchObject({ quantidade: 3, destino: "Armário" });

    const depois = await ondeEsta(pecas);
    expect(depois.every((p) => p.local_estoque === "Armário" && p.consignatario_id === null)).toBe(true);
    expect(depois.every((p) => p.local_alterado_em instanceof Date)).toBe(true);
    expect(await bd.selectFrom("app.saldo_estoque").select(["produto_id", "quantidade"]).where("produto_id", "in", pecas).orderBy("produto_id").execute()).toEqual(saldosAntes);
    expect(await bd.selectFrom("app.movimentacao_estoque").select(sql<number>`count(*)::int`.as("n")).executeTakeFirstOrThrow()).toEqual(movimentosAntes);
    expect((await pecasDaOrigem(bd, admin, pessoa(joao))).pecas).toEqual([]);
    // Sem peças, a pessoa pode ser inativada.
    await definirSituacaoConsignatario(bd, admin, { id: joao, ativo: false });
  });

  it("de um local para um Consignado – Pessoa, só o subconjunto marcado", async () => {
    const { id: origem, nome } = await novoLocal();
    const maria = await novaPessoa();
    const pecas = [
      await novoProduto({ localEstoque: nome }),
      await novoProduto({ localEstoque: nome }),
      await novoProduto({ localEstoque: nome }),
    ];
    const r = await moverPecas(bd, admin, { origem: local(origem), destino: pessoa(maria), produtos: pecas.slice(0, 2) });
    expect(r.quantidade).toBe(2);
    expect(r.destino).toMatch(/^Consignado – pessoa de teste/i);
    const depois = await ondeEsta(pecas);
    expect(depois.map((p) => [p.local_estoque, p.consignatario_id])).toEqual([
      ["Consignado", maria],
      ["Consignado", maria],
      [nome, null],
    ]);
    // Entre duas pessoas também se move.
    const ana = await novaPessoa();
    await moverPecas(bd, admin, { origem: pessoa(maria), destino: pessoa(ana), produtos: [pecas[0]] });
    expect((await ondeEsta([pecas[0]]))[0]).toMatchObject({ local_estoque: "Consignado", consignatario_id: ana });
  });

  it("recusa tudo, sem mudar nenhuma peça, quando uma delas não está mais na origem ou não tem saldo", async () => {
    const { id: origem, nome } = await novoLocal();
    const pecas = [await novoProduto({ localEstoque: nome }), await novoProduto({ localEstoque: nome })];
    const fora = await novoProduto({ localEstoque: "Estoque" });
    const semSaldo = await novoProduto({ localEstoque: nome }, null);
    const destino = local(await idDoLocal("Maleta 1"));
    const antes = await ondeEsta(pecas);
    await expect(moverPecas(bd, admin, { origem: local(origem), destino, produtos: [...pecas, fora] })).rejects.toThrow(
      /Nenhuma peça foi movida: 1 peça não está mais na origem/,
    );
    await expect(moverPecas(bd, admin, { origem: local(origem), destino, produtos: [...pecas, semSaldo] })).rejects.toThrow(ErroNegocio);
    await expect(moverPecas(bd, admin, { origem: local(origem), destino, produtos: [...pecas, "999999999"] })).rejects.toThrow(ErroNegocio);
    expect(await ondeEsta(pecas)).toEqual(antes);
  });

  it("recusa destino inativo, Consignado sem pessoa, pessoa inativa e origem igual ao destino", async () => {
    const { id: origem, nome } = await novoLocal();
    const pecas = [await novoProduto({ localEstoque: nome })];
    const antes = await ondeEsta(pecas);
    const { id: inativo } = await novoLocal();
    await definirSituacaoLocal(bd, admin, { id: inativo, ativo: false });
    await expect(moverPecas(bd, admin, { origem: local(origem), destino: local(inativo), produtos: pecas })).rejects.toThrow(/destino está inativo/);
    const consignado = await idDoLocal("Consignado");
    await expect(moverPecas(bd, admin, { origem: local(origem), destino: local(consignado), produtos: pecas })).rejects.toThrow(/escolha a pessoa/);
    const inativa = await novaPessoa();
    await definirSituacaoConsignatario(bd, admin, { id: inativa, ativo: false });
    await expect(moverPecas(bd, admin, { origem: local(origem), destino: pessoa(inativa), produtos: pecas })).rejects.toThrow(/consignatário de destino está inativo/);
    await expect(moverPecas(bd, admin, { origem: local(origem), destino: local(origem), produtos: pecas })).rejects.toThrow(/mesmo lugar/);
    await expect(moverPecas(bd, admin, { origem: local(origem), destino: "qualquer", produtos: pecas })).rejects.toThrow(/Escolha o destino/);
    await expect(moverPecas(bd, admin, { origem: local(origem), destino: local(await idDoLocal("Estoque")), produtos: [] })).rejects.toThrow(/ao menos uma peça/);
    expect(await ondeEsta(pecas)).toEqual(antes);
  });

  it("a auditoria registra a operação e cada peça, com o local de antes e o de depois e sem nomes de pessoas", async () => {
    const lucia = await novaPessoa();
    const pecas = [
      await novoProduto({ localEstoque: "Consignado", consignatarioId: lucia }),
      await novoProduto({ localEstoque: "Consignado", consignatarioId: lucia }),
    ];
    const estoque = await idDoLocal("Estoque");
    await moverPecas(bd, admin, { origem: pessoa(lucia), destino: local(estoque), produtos: pecas });

    const operacao = await bd
      .selectFrom("app.auditoria")
      .select(["id", "usuario_id", "entidade_id", "dados_antes", "dados_depois"])
      .where("acao", "=", "MOVER_PECAS")
      .orderBy("id", "desc")
      .executeTakeFirstOrThrow();
    expect(operacao).toMatchObject({
      usuario_id: admin.id,
      entidade_id: estoque,
      dados_antes: { local: "Consignado", consignatario_id: lucia },
      dados_depois: { local: "Estoque", consignatario_id: null, quantidade: 2 },
    });
    const porPeca = await bd
      .selectFrom("app.auditoria")
      .select(["entidade_id", "usuario_id", "dados_antes", "dados_depois"])
      .where("acao", "=", "MUDAR_LOCAL")
      .where("entidade", "=", "produto")
      .where("entidade_id", "in", pecas)
      .orderBy("entidade_id")
      .execute();
    expect(porPeca).toEqual(
      [...pecas].sort().map((id) => ({
        entidade_id: id,
        usuario_id: admin.id,
        dados_antes: { local_estoque: "Consignado", consignatario_id: lucia },
        dados_depois: { local_estoque: "Estoque", consignatario_id: null, operacao_auditoria_id: operacao.id },
      })),
    );
    expect(JSON.stringify([operacao, porPeca])).not.toMatch(/pessoa de teste/i);
  });

  it("as opções: locais ativos e Consignado desdobrado por pessoa (origem só com peças; destino só ativas)", async () => {
    const comPecas = await novaPessoa();
    const semPecas = await novaPessoa();
    await novoProduto({ localEstoque: "Consignado", consignatarioId: comPecas });
    const { origens, destinos } = await opcoesDeMudanca(bd, admin);
    expect(origens.map((o) => o.valor)).toContain(pessoa(comPecas));
    expect(origens.map((o) => o.valor)).not.toContain(pessoa(semPecas));
    expect(destinos.map((o) => o.valor)).toEqual(expect.arrayContaining([pessoa(comPecas), pessoa(semPecas)]));
    const consignado = await idDoLocal("Consignado");
    expect([...origens, ...destinos].map((o) => o.valor)).not.toContain(local(consignado));
  });
});

describe("RN-128 e RN-132: só o administrador", () => {
  it("o vendedor não acessa as telas nem as operações", async () => {
    for (const rota of ["/admin/locais", "/produtos/mover"]) {
      expect(temPermissao("VENDEDOR", permissaoDaRota(rota))).toBe(false);
      expect(temPermissao("ADMINISTRADOR", permissaoDaRota(rota))).toBe(true);
    }
    const estoque = await idDoLocal("Estoque");
    await expect(listarLocais(bd, vendedor)).rejects.toThrow(ErroPermissao);
    await expect(criarLocal(bd, vendedor, { nome: nomeUnico("Gaveta ") })).rejects.toThrow(ErroPermissao);
    await expect(renomearLocal(bd, vendedor, { id: estoque, nome: "Outro" })).rejects.toThrow(ErroPermissao);
    await expect(definirSituacaoLocal(bd, vendedor, { id: estoque, ativo: false })).rejects.toThrow(ErroPermissao);
    await expect(opcoesDeMudanca(bd, vendedor)).rejects.toThrow(ErroPermissao);
    await expect(pecasDaOrigem(bd, vendedor, local(estoque))).rejects.toThrow(ErroPermissao);
    await expect(moverPecas(bd, vendedor, { origem: local(estoque), destino: local(estoque), produtos: ["1"] })).rejects.toThrow(ErroPermissao);
    // A lista de locais para o produto e o filtro, o vendedor vê.
    expect((await listarLocaisParaProduto(bd, vendedor)).length).toBeGreaterThanOrEqual(5);
  });
});

describe("Seção 6A: papel nobreza_leitura_dw", () => {
  let leitura: Bd;
  beforeAll(() => {
    leitura = conectarComoLeituraDw();
  });
  afterAll(async () => {
    await leitura?.destroy();
  });

  it("lê id, nome e marca dos locais, e continua sem ler consignatários", async () => {
    const { rows } = await sql<{ nome: string }>`select id, nome, consignado from app.local_estoque order by id`.execute(leitura);
    expect(rows.length).toBeGreaterThanOrEqual(5);
    for (const consulta of [
      sql`select ativo from app.local_estoque`,
      sql`select nome from app.consignatario`,
      sql`select consignatario_id from app.produto`,
      sql`select local_alterado_em from app.produto`,
    ]) {
      expect(codigo(await consulta.execute(leitura).catch((e: unknown) => e))).toBe("42501");
    }
    expect(codigo(await sql`insert into app.local_estoque (nome) values ('x')`.execute(leitura).catch((e: unknown) => e))).toBe("42501");
  });
});
