// Consignatários: CPF, máscara da auditoria, assinatura dos anexos, rota de
// volta ao produto e permissões. Sem banco.

import { describe, expect, it } from "vitest";
import {
  cabecalhoDisposicao,
  extensaoCombinaComTipo,
  limparNomeArquivo,
  tipoPelaAssinatura,
} from "@/servidor/arquivos";
import { cpfValido, formatarCpf, mascararCpf, normalizarCpf } from "@/servidor/cpf";
import { permissaoDaRota, temPermissao } from "@/servidor/permissoes";
import { caminhoDeVoltaDoProduto, formatarTamanhoArquivo } from "@/web/consignatarios";
import { atalhosDaInicio, itensDoMenu } from "@/web/menu";

const bytes = (...b: number[]) => new Uint8Array(b);

describe("RN-117: CPF", () => {
  it("aceita CPFs com dígitos verificadores corretos", () => {
    for (const cpf of ["52998224725", "11144477735", "39053344705"]) expect(cpfValido(cpf), cpf).toBe(true);
  });

  it("recusa dígito errado, tamanho errado, letras e dígitos todos iguais", () => {
    for (const cpf of ["52998224724", "52998224735", "5299822472", "529982247250", "5299822472a", "00000000000", "11111111111"]) {
      expect(cpfValido(cpf), cpf).toBe(false);
    }
  });

  it("normaliza com ou sem máscara e trata vazio como ausente", () => {
    expect(normalizarCpf("529.982.247-25")).toBe("52998224725");
    expect(normalizarCpf(" 529 982 247 25 ")).toBe("52998224725");
    expect(normalizarCpf("")).toBeNull();
    expect(normalizarCpf("   ")).toBeNull();
    expect(normalizarCpf(undefined)).toBeNull();
  });

  it("formata para a ficha", () => {
    expect(formatarCpf("52998224725")).toBe("529.982.247-25");
    expect(formatarCpf(null)).toBe("");
  });
});

describe("RN-126: máscara do CPF na auditoria", () => {
  it("mostra só os seis dígitos do meio", () => {
    expect(mascararCpf("52998224725")).toBe("***.982.247-**");
    expect(mascararCpf("12345678909")).toBe("***.456.789-**");
    expect(mascararCpf(null)).toBeNull();
    expect(mascararCpf("lixo")).toBe("***");
  });
});

describe("RN-121: tipo do anexo pela assinatura", () => {
  it("reconhece PDF, JPG e PNG pelos primeiros bytes", () => {
    expect(tipoPelaAssinatura(new TextEncoder().encode("%PDF-1.7\n..."))).toBe("application/pdf");
    expect(tipoPelaAssinatura(bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10))).toBe("image/jpeg");
    expect(tipoPelaAssinatura(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe("image/png");
  });

  it("recusa outros conteúdos, mesmo com nome de PDF", () => {
    expect(tipoPelaAssinatura(new TextEncoder().encode("<html>"))).toBeNull();
    expect(tipoPelaAssinatura(bytes(0x50, 0x4b, 0x03, 0x04))).toBeNull(); // ZIP (docx)
    expect(tipoPelaAssinatura(bytes(0x25, 0x50, 0x44))).toBeNull(); // PDF cortado
    expect(tipoPelaAssinatura(bytes())).toBeNull();
  });

  it("a extensão tem de combinar com o conteúdo", () => {
    expect(extensaoCombinaComTipo("contrato.PDF", "application/pdf")).toBe(true);
    expect(extensaoCombinaComTipo("foto.jpeg", "image/jpeg")).toBe(true);
    expect(extensaoCombinaComTipo("foto.jpg", "image/jpeg")).toBe(true);
    expect(extensaoCombinaComTipo("foto.png", "image/jpeg")).toBe(false);
    expect(extensaoCombinaComTipo("contrato", "application/pdf")).toBe(false);
  });

  it("limpa o nome do arquivo e monta o Content-Disposition", () => {
    expect(limparNomeArquivo(["C:", "pasta", "contrato.pdf"].join(String.fromCharCode(92)))).toBe("contrato.pdf");
    expect(limparNomeArquivo("pasta/sub/contrato.pdf")).toBe("contrato.pdf");
    expect(limparNomeArquivo('a"b\u0007.pdf')).toBe("ab.pdf");
    expect(limparNomeArquivo(`${"x".repeat(300)}.pdf`)).toHaveLength(200);
    expect(limparNomeArquivo(`${"x".repeat(300)}.pdf`).endsWith(".pdf")).toBe(true);
    expect(cabecalhoDisposicao("contrato ação.pdf", true)).toBe(
      `attachment; filename="contrato acao.pdf"; filename*=UTF-8''contrato%20a%C3%A7%C3%A3o.pdf`,
    );
    expect(cabecalhoDisposicao("a;b.png", false)).toMatch(/^inline; filename="a_b\.png"/);
  });

  it("formata o tamanho", () => {
    expect(formatarTamanhoArquivo(500)).toBe("500 B");
    expect(formatarTamanhoArquivo(2048)).toBe("2 KB");
    expect(formatarTamanhoArquivo(10 * 1024 * 1024)).toBe("10 MB");
  });
});

describe("RN-122: volta do cadastro de consignatário para o produto", () => {
  it("só aceita os caminhos do cadastro de produto", () => {
    expect(caminhoDeVoltaDoProduto("/produtos/novo")).toBe("/produtos/novo");
    expect(caminhoDeVoltaDoProduto("/produtos/42/editar")).toBe("/produtos/42/editar");
    for (const invalido of ["https://exemplo.com", "//exemplo.com", "/produtos/42", "/admin/usuarios", "/produtos/novo?x=1", "", null]) {
      expect(caminhoDeVoltaDoProduto(invalido), String(invalido)).toBeNull();
    }
  });
});

describe("RN-118: permissões e menu", () => {
  it("as telas e as rotas de anexo exigem consignatarios.gerenciar, que o vendedor não tem", () => {
    for (const rota of ["/consignatarios", "/consignatarios/novo", "/consignatarios/7", "/consignatarios/7/editar", "/consignatarios/7/anexos", "/consignatarios/7/anexos/3"]) {
      expect(permissaoDaRota(rota), rota).toBe("consignatarios.gerenciar");
    }
    expect(temPermissao("ADMINISTRADOR", "consignatarios.gerenciar")).toBe(true);
    expect(temPermissao("VENDEDOR", "consignatarios.gerenciar")).toBe(false);
  });

  it("o item Consignatários vem logo depois de Produtos e Cadastrar produto, só para o administrador", () => {
    const rotulos = itensDoMenu("ADMINISTRADOR").map((i) => i.rotulo);
    const posicao = rotulos.indexOf("Consignatários");
    expect(rotulos.slice(posicao - 2, posicao + 1)).toEqual(["Produtos", "Cadastrar produto", "Consignatários"]);
    expect(itensDoMenu("VENDEDOR").map((i) => i.rota)).not.toContain("/consignatarios");
    expect(atalhosDaInicio("ADMINISTRADOR").map((i) => i.rota)).toContain("/consignatarios");
    expect(atalhosDaInicio("VENDEDOR").map((i) => i.rota)).not.toContain("/consignatarios");
  });
});
