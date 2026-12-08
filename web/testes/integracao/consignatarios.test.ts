// Consignatários (RN-116 a RN-127) contra o PostgreSQL do banco de teste, com
// a aplicação conectada como nobreza_aplicacao. Dados de teste inventados.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TAMANHO_MAXIMO_ANEXO } from "@/servidor/arquivos";
import type { Bd } from "@/servidor/bd/conexao";
import { ErroNegocio, ErroPermissao, ErroValidacao } from "@/servidor/erros";
import type { Ator } from "@/servidor/permissoes";
import { criarCadastro } from "@/servidor/servicos/cadastros";
import {
  anexarArquivo,
  criarConsignatario,
  definirSituacaoConsignatario,
  editarConsignatario,
  ErroAnexo,
  listarConsignatarios,
  listarConsignatariosAtivos,
  listarConsignatariosParaFiltro,
  obterAnexo,
  obterConsignatario,
  removerAnexo,
} from "@/servidor/servicos/consignatarios";
import { movimentarEstoque } from "@/servidor/servicos/estoque";
import { buscarProdutos, criarProduto, editarProduto, obterProduto } from "@/servidor/servicos/produtos";
import {
  conectarComoAplicacao,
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

// CPFs de teste com dígitos verificadores válidos.
const CPF_A = "52998224725";
const CPF_B = "11144477735";

const PDF = () => new TextEncoder().encode("%PDF-1.4\n% arquivo de teste\n%%EOF\n");
const PNG = () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

function codigo(erro: unknown): string | undefined {
  return (erro as { code?: string }).code;
}

async function novaPessoa(extra: Record<string, unknown> = {}): Promise<string> {
  return criarConsignatario(bd, admin, { nome: nomeUnico("Pessoa de teste "), ...extra });
}

async function novoProduto(extra: Record<string, unknown> = {}, saldoInicial: number | null = 1): Promise<string> {
  return criarProduto(bd, admin, {
    produto: { codigo: nomeUnico("CSG-").toUpperCase(), descricao: "Peça de teste", materialId: prata, categoriaId: brinco, modoControle: "UNITARIO", ...extra },
    saldoInicial,
  });
}

/** Campos do produto como a tela de edição os envia. */
async function camposAtuais(id: string) {
  const { produto: p } = await obterProduto(bd, admin, id);
  return {
    codigo: p.codigo,
    descricao: p.descricao,
    materialId: p.material_id,
    categoriaId: p.categoria_id,
    modoControle: p.modo_controle,
    localEstoque: p.local_estoque,
    consignatarioId: p.consignatario_id,
  };
}

async function auditoriaDe(entidade: string, entidadeId: string) {
  return bd
    .selectFrom("app.auditoria")
    .select(["acao", "dados_antes", "dados_depois"])
    .where("entidade", "=", entidade)
    .where("entidade_id", "=", entidadeId)
    .orderBy("id")
    .execute();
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

describe("RN-116 e RN-117: cadastro", () => {
  it("só o nome é obrigatório; CPF com máscara é gravado só com dígitos", async () => {
    const id = await criarConsignatario(bd, admin, { nome: "  Pessoa Completa Teste  ", cpf: "529.982.247-25", telefone: " (11) 90000-0000 ", endereco: "Rua de Teste, 1" });
    const { pessoa } = await obterConsignatario(bd, admin, id);
    expect(pessoa).toMatchObject({ nome: "Pessoa Completa Teste", cpf: CPF_A, telefone: "(11) 90000-0000", endereco: "Rua de Teste, 1", observacao: null, ativo: true });
    const soNome = await criarConsignatario(bd, admin, { nome: "Pessoa Só Nome Teste", cpf: "", telefone: "" });
    expect((await obterConsignatario(bd, admin, soNome)).pessoa).toMatchObject({ cpf: null, telefone: null, cadastroIncompleto: true });
    await expect(criarConsignatario(bd, admin, { nome: "   " })).rejects.toThrow(/Informe o nome/);
  });

  it("CPF inválido é recusado pelo servidor e pelo banco", async () => {
    await expect(novaPessoa({ cpf: "529.982.247-24" })).rejects.toThrow(/CPF inválido/);
    await expect(novaPessoa({ cpf: "111.111.111-11" })).rejects.toThrow(/CPF inválido/);
    await expect(novaPessoa({ cpf: "123" })).rejects.toBeInstanceOf(ErroValidacao);
    const erro = await bd.insertInto("app.consignatario").values({ nome: "Direto", cpf: "52998224724" }).execute().catch((e: unknown) => e);
    expect(codigo(erro)).toBe("23514");
  });

  it("CPF repetido é recusado, com ou sem máscara", async () => {
    await novaPessoa({ cpf: CPF_B });
    await expect(novaPessoa({ cpf: "111.444.777-35" })).rejects.toThrow(/Já existe um consignatário com este CPF/);
    const outro = await novaPessoa();
    await expect(editarConsignatario(bd, admin, { id: outro, nome: "Outro", cpf: CPF_B })).rejects.toBeInstanceOf(ErroNegocio);
  });

  it("aviso de cadastro incompleto: sem CPF, telefone, endereço ou contrato", async () => {
    const id = await criarConsignatario(bd, admin, { nome: "Quase Completa Teste", cpf: "390.533.447-05", telefone: "1", endereco: "Rua" });
    expect((await obterConsignatario(bd, admin, id)).pessoa.cadastroIncompleto).toBe(true);
    await anexarArquivo(bd, admin, { consignatarioId: id, nomeArquivo: "contrato.pdf", conteudo: PDF() });
    expect((await obterConsignatario(bd, admin, id)).pessoa.cadastroIncompleto).toBe(false);
    const lista = await listarConsignatarios(bd, admin, { q: "Quase Completa" });
    expect(lista).toEqual([expect.objectContaining({ id, cadastroIncompleto: false, pecasConsignadas: 0 })]);
  });
});

describe("RN-118: o vendedor vê só o nome", () => {
  it("recebe o nome no estoque, mas não o CPF nem os demais dados", async () => {
    const pessoa = await criarConsignatario(bd, admin, { nome: "Pessoa Vista Pelo Vendedor", cpf: "981.725.460-76", telefone: "Telefone secreto", endereco: "Endereço secreto", observacao: "Observação secreta" });
    const id = await novoProduto({ localEstoque: "Consignado", consignatarioId: pessoa });
    const visto = await obterProduto(bd, vendedor, id);
    expect(visto.produto.consignatarioNome).toBe("Pessoa Vista Pelo Vendedor");
    const lista = await buscarProdutos(bd, vendedor, { consignatarioId: pessoa });
    expect(lista.produtos).toEqual([expect.objectContaining({ id, localEstoque: "Consignado", consignatarioNome: "Pessoa Vista Pelo Vendedor" })]);
    const texto = JSON.stringify([visto, lista, await listarConsignatariosParaFiltro(bd, vendedor)]);
    for (const segredo of ["98172546076", "Telefone secreto", "Endereço secreto", "Observação secreta"]) expect(texto).not.toContain(segredo);
  });

  it("não acessa o cadastro nem os anexos", async () => {
    const pessoa = await novaPessoa();
    const anexo = await anexarArquivo(bd, admin, { consignatarioId: pessoa, nomeArquivo: "c.pdf", conteudo: PDF() });
    await expect(listarConsignatarios(bd, vendedor, {})).rejects.toBeInstanceOf(ErroPermissao);
    await expect(obterConsignatario(bd, vendedor, pessoa)).rejects.toBeInstanceOf(ErroPermissao);
    await expect(criarConsignatario(bd, vendedor, { nome: "x" })).rejects.toBeInstanceOf(ErroPermissao);
    await expect(editarConsignatario(bd, vendedor, { id: pessoa, nome: "x" })).rejects.toBeInstanceOf(ErroPermissao);
    await expect(definirSituacaoConsignatario(bd, vendedor, { id: pessoa, ativo: false })).rejects.toBeInstanceOf(ErroPermissao);
    await expect(obterAnexo(bd, vendedor, { consignatarioId: pessoa, anexoId: anexo })).rejects.toBeInstanceOf(ErroPermissao);
    await expect(anexarArquivo(bd, vendedor, { consignatarioId: pessoa, nomeArquivo: "c.pdf", conteudo: PDF() })).rejects.toBeInstanceOf(ErroPermissao);
    await expect(removerAnexo(bd, vendedor, { consignatarioId: pessoa, anexoId: anexo })).rejects.toBeInstanceOf(ErroPermissao);
    await expect(listarConsignatariosAtivos(bd, vendedor)).rejects.toBeInstanceOf(ErroPermissao);
  });
});

describe("RN-119: lista e busca", () => {
  it("busca por nome e por CPF (com ou sem máscara) e, por padrão, só ativos", async () => {
    const prefixo = nomeUnico("Busca ");
    const ativa = await criarConsignatario(bd, admin, { nome: `${prefixo} Ativa`, cpf: "714.602.380-01" });
    const inativa = await criarConsignatario(bd, admin, { nome: `${prefixo} Inativa` });
    await definirSituacaoConsignatario(bd, admin, { id: inativa, ativo: false });
    expect((await listarConsignatarios(bd, admin, { q: prefixo })).map((p) => p.id)).toEqual([ativa]);
    expect((await listarConsignatarios(bd, admin, { q: prefixo, situacao: "inativos" })).map((p) => p.id)).toEqual([inativa]);
    expect((await listarConsignatarios(bd, admin, { q: prefixo, situacao: "todos" })).map((p) => p.id)).toEqual([ativa, inativa]);
    expect((await listarConsignatarios(bd, admin, { q: "714.602.380-01" })).map((p) => p.id)).toEqual([ativa]);
    expect((await listarConsignatarios(bd, admin, { q: "71460238001" })).map((p) => p.id)).toEqual([ativa]);
    expect(await listarConsignatarios(bd, admin, { q: "%" })).toEqual([]);
  });
});

describe("RN-121: anexos", () => {
  it("aceita PDF e PNG, devolve o mesmo conteúdo e remove", async () => {
    const pessoa = await novaPessoa();
    const pdf = await anexarArquivo(bd, admin, { consignatarioId: pessoa, nomeArquivo: "Contrato assinado.pdf", conteudo: PDF() });
    const png = await anexarArquivo(bd, admin, { consignatarioId: pessoa, nomeArquivo: "foto.PNG", conteudo: PNG() });
    const lido = await obterAnexo(bd, admin, { consignatarioId: pessoa, anexoId: pdf });
    expect(lido.tipo).toBe("application/pdf");
    expect(lido.nomeArquivo).toBe("Contrato assinado.pdf");
    expect(Buffer.compare(lido.conteudo, Buffer.from(PDF()))).toBe(0);
    expect((await obterAnexo(bd, admin, { consignatarioId: pessoa, anexoId: png })).tipo).toBe("image/png");
    // O anexo só é encontrado pela pessoa dona dele.
    const outra = await novaPessoa();
    await expect(obterAnexo(bd, admin, { consignatarioId: outra, anexoId: pdf })).rejects.toThrow(/não encontrado/);
    await removerAnexo(bd, admin, { consignatarioId: pessoa, anexoId: png });
    expect((await obterConsignatario(bd, admin, pessoa)).anexos.map((a) => a.id)).toEqual([pdf]);
  });

  it("recusa assinatura errada, extensão que não combina, arquivo vazio e acima de 10 MB", async () => {
    const pessoa = await novaPessoa();
    const tentativa = (nomeArquivo: string, conteudo: Uint8Array) => anexarArquivo(bd, admin, { consignatarioId: pessoa, nomeArquivo, conteudo });
    const html = new TextEncoder().encode("<html><script>alert(1)</script></html>");
    await expect(tentativa("contrato.pdf", html)).rejects.toMatchObject({ codigo: "tipo" });
    await expect(tentativa("foto.jpg", PNG())).rejects.toMatchObject({ codigo: "tipo" });
    await expect(tentativa("contrato.pdf", new Uint8Array(0))).rejects.toMatchObject({ codigo: "vazio" });
    const grande = new Uint8Array(TAMANHO_MAXIMO_ANEXO + 1);
    grande.set(PDF());
    await expect(tentativa("grande.pdf", grande)).rejects.toBeInstanceOf(ErroAnexo);
    await expect(tentativa("grande.pdf", grande)).rejects.toMatchObject({ codigo: "tamanho" });
    // No limite exato, entra.
    const limite = new Uint8Array(TAMANHO_MAXIMO_ANEXO);
    limite.set(PDF());
    await expect(tentativa("limite.pdf", limite)).resolves.toBeTruthy();
    expect((await obterConsignatario(bd, admin, pessoa)).anexos).toHaveLength(1);
  });

  it("o banco recusa assinatura que não combina com o tipo e tamanho acima do limite", async () => {
    const pessoa = await novaPessoa();
    const inserir = (tipo: "application/pdf" | "image/png", conteudo: Buffer) =>
      bd
        .insertInto("app.consignatario_anexo")
        .values({ consignatario_id: pessoa, nome_arquivo: "x", tipo, tamanho_bytes: conteudo.length, conteudo, enviado_por: admin.id })
        .execute()
        .catch((e: unknown) => e);
    expect(codigo(await inserir("application/pdf", Buffer.from(PNG())))).toBe("23514");
    const grande = Buffer.alloc(TAMANHO_MAXIMO_ANEXO + 1);
    Buffer.from(PDF()).copy(grande);
    expect(codigo(await inserir("application/pdf", grande))).toBe("23514");
  });
});

describe("RN-122 e RN-123: peça consignada", () => {
  it("consignado sem pessoa e pessoa sem local Consignado são recusados pelo servidor e pelo banco", async () => {
    const pessoa = await novaPessoa();
    await expect(novoProduto({ localEstoque: "Consignado" })).rejects.toThrow(/consignada/);
    await expect(novoProduto({ localEstoque: "Maleta 1", consignatarioId: pessoa })).rejects.toThrow(/consignada/);
    await expect(novoProduto({ localEstoque: null, consignatarioId: pessoa })).rejects.toThrow(/consignada/);
    const direto = (local: string | null, consignatarioId: string | null) =>
      bd
        .insertInto("app.produto")
        .values({ codigo: nomeUnico("DIR-").toUpperCase(), descricao: "x", material_id: prata, categoria_id: brinco, modo_controle: "UNITARIO", local_estoque: local, consignatario_id: consignatarioId })
        .execute()
        .catch((e: unknown) => e);
    expect(codigo(await direto("Consignado", null))).toBe("23514");
    expect(codigo(await direto("Estoque", pessoa))).toBe("23514");
    // Sem local, também não há pessoa: o nulo não abre brecha.
    expect(codigo(await direto(null, pessoa))).toBe("23514");
  });

  it("filtro Consignado com combina com os outros filtros", async () => {
    const pessoa = await novaPessoa();
    const outra = await novaPessoa();
    const prefixo = nomeUnico("FILTRO").toUpperCase();
    const comSaldo = await novoProduto({ codigo: `${prefixo}-1`, localEstoque: "Consignado", consignatarioId: pessoa });
    const semSaldo = await novoProduto({ codigo: `${prefixo}-2`, localEstoque: "Consignado", consignatarioId: pessoa }, null);
    await novoProduto({ codigo: `${prefixo}-3`, localEstoque: "Consignado", consignatarioId: outra });
    expect((await buscarProdutos(bd, admin, { q: prefixo, consignatarioId: pessoa })).produtos.map((p) => p.id)).toEqual([comSaldo, semSaldo]);
    expect((await buscarProdutos(bd, admin, { q: prefixo, consignatarioId: pessoa, comSaldo: "1" })).produtos.map((p) => p.id)).toEqual([comSaldo]);
    expect((await buscarProdutos(bd, admin, { q: prefixo, consignatarioId: pessoa, local: "Estoque" })).produtos).toEqual([]);
    // Sem saldo, a peça não está com ninguém: não mostra local nem nome.
    const linhaSemSaldo = (await buscarProdutos(bd, admin, { q: `${prefixo}-2` })).produtos[0];
    expect(linhaSemSaldo).toMatchObject({ localEstoque: null, consignatarioNome: null });
  });
});

describe("RN-124 e RN-125: inativar e reativar", () => {
  it("inativar é recusado enquanto houver peça consignada com saldo, no servidor e no banco", async () => {
    const pessoa = await novaPessoa();
    const peca = await novoProduto({ localEstoque: "Consignado", consignatarioId: pessoa });
    await expect(definirSituacaoConsignatario(bd, admin, { id: pessoa, ativo: false })).rejects.toThrow(/ainda tem 1 peça consignada/);
    const erro = await bd.updateTable("app.consignatario").set({ ativo: false }).where("id", "=", pessoa).execute().catch((e: unknown) => e);
    expect(codigo(erro)).toBe("NJ005");
    // A peça volta para a loja: agora pode inativar.
    await editarProduto(bd, admin, { id: peca, produto: { ...(await camposAtuais(peca)), localEstoque: "Estoque", consignatarioId: null } });
    await definirSituacaoConsignatario(bd, admin, { id: pessoa, ativo: false });
    await expect(definirSituacaoConsignatario(bd, admin, { id: pessoa, ativo: false })).rejects.toThrow(/já está inativo/);
    await definirSituacaoConsignatario(bd, admin, { id: pessoa, ativo: true });
  });

  it("peça vendida (saldo 0) não impede a inativação, e a pessoa continua na peça antiga", async () => {
    const pessoa = await novaPessoa();
    const peca = await novoProduto({ localEstoque: "Consignado", consignatarioId: pessoa });
    await movimentarEstoque(bd, admin, { produtoId: peca, tipo: "SAIDA_PERDA", quantidade: 1, dataOcorrencia: "2026-01-02", motivo: "Teste" });
    await definirSituacaoConsignatario(bd, admin, { id: pessoa, ativo: false });
    const { produto } = await obterProduto(bd, admin, peca);
    expect(produto).toMatchObject({ consignatario_id: pessoa, consignatarioAtivo: false });
    expect((await listarConsignatariosParaFiltro(bd, admin)).find((c) => c.id === pessoa)).toMatchObject({ ativo: false });
  });

  it("pessoa inativa não é escolhida, mas a peça que já está com ela continua editável", async () => {
    const pessoa = await novaPessoa();
    const peca = await novoProduto({ localEstoque: "Consignado", consignatarioId: pessoa }, null);
    await definirSituacaoConsignatario(bd, admin, { id: pessoa, ativo: false });
    expect((await listarConsignatariosAtivos(bd, admin)).map((c) => c.id)).not.toContain(pessoa);
    await expect(novoProduto({ localEstoque: "Consignado", consignatarioId: pessoa })).rejects.toThrow(/inexistente ou inativo/);
    // Banco: inserir apontando para pessoa inativa é recusado.
    const erro = await bd
      .insertInto("app.produto")
      .values({ codigo: nomeUnico("DIR-").toUpperCase(), descricao: "x", material_id: prata, categoria_id: brinco, modo_controle: "UNITARIO", local_estoque: "Consignado", consignatario_id: pessoa })
      .execute()
      .catch((e: unknown) => e);
    expect(codigo(erro)).toBe("NJ006");
    // Editar outra coisa da peça, mantendo a pessoa inativa, funciona.
    await editarProduto(bd, admin, { id: peca, produto: { ...(await camposAtuais(peca)), descricao: "Descrição nova" } });
    expect((await obterProduto(bd, admin, peca)).produto).toMatchObject({ descricao: "Descrição nova", consignatario_id: pessoa });
    // Trocar para outra pessoa inativa, não.
    const outraInativa = await novaPessoa();
    await definirSituacaoConsignatario(bd, admin, { id: outraInativa, ativo: false });
    await expect(
      editarProduto(bd, admin, { id: peca, produto: { ...(await camposAtuais(peca)), consignatarioId: outraInativa } }),
    ).rejects.toThrow(/inexistente ou inativo/);
  });
});

describe("RN-126: auditoria", () => {
  it("criação, edição e situação vão para a auditoria com o CPF mascarado", async () => {
    const id = await criarConsignatario(bd, admin, { nome: "Pessoa Auditada Teste", cpf: "123.456.789-09" });
    await editarConsignatario(bd, admin, { id, nome: "Pessoa Auditada Teste", cpf: "", telefone: "123" });
    await editarConsignatario(bd, admin, { id, nome: "Pessoa Auditada Teste", cpf: "12345678909", telefone: "123" });
    await definirSituacaoConsignatario(bd, admin, { id, ativo: false });
    const registros = await auditoriaDe("consignatario", id);
    expect(registros.map((r) => r.acao)).toEqual(["CRIAR", "ALTERAR", "ALTERAR", "DESATIVAR"]);
    expect(registros[0].dados_depois).toMatchObject({ nome: "Pessoa Auditada Teste", cpf: "***.456.789-**" });
    expect(registros[1]).toMatchObject({ dados_antes: { cpf: "***.456.789-**" }, dados_depois: { cpf: null, telefone: "123" } });
    expect(registros[2].dados_depois).toMatchObject({ cpf: "***.456.789-**" });
    expect(JSON.stringify(registros)).not.toContain("12345678909");
    expect(JSON.stringify(registros)).not.toContain("123.456.789-09");
  });

  it("anexo enviado e removido: só nome, tipo e tamanho, nunca o conteúdo", async () => {
    const pessoa = await novaPessoa();
    const conteudo = new TextEncoder().encode("%PDF-1.4\nCONTEUDO-SIGILOSO-DO-CONTRATO\n");
    const anexo = await anexarArquivo(bd, admin, { consignatarioId: pessoa, nomeArquivo: "contrato.pdf", conteudo });
    await removerAnexo(bd, admin, { consignatarioId: pessoa, anexoId: anexo });
    const registros = await auditoriaDe("consignatario_anexo", anexo);
    expect(registros.map((r) => r.acao)).toEqual(["ANEXAR", "REMOVER"]);
    const esperado = { consignatario_id: pessoa, nome_arquivo: "contrato.pdf", tipo: "application/pdf", tamanho_bytes: conteudo.length };
    expect(registros[0].dados_depois).toEqual({ id: anexo, ...esperado });
    expect(registros[1].dados_antes).toEqual({ id: anexo, ...esperado });
    const texto = JSON.stringify(registros);
    expect(texto).not.toContain("CONTEUDO-SIGILOSO");
    expect(texto).not.toContain(Buffer.from(conteudo).toString("base64").slice(0, 16));
    expect(texto).not.toContain("conteudo");
  });
});
