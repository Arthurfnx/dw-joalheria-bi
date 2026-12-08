// Tela Relatórios: leitura do estado da URL, links da hierarquia ano › mês ›
// dia, trilha, paginação e formatação da duração (RN-139, RN-141, RN-143).

import { describe, expect, it } from "vitest";
import {
  ESTADO_INICIAL,
  formatarDuracao,
  formatarPercentualTexto,
  lerEstado,
  nivelVendas,
  trilhaVendas,
  urlDescer,
  urlLimpar,
  urlPagina,
  urlRelatorios,
  type EstadoRelatorios,
  type OpcoesRelatorios,
} from "@/web/relatorios";

const OPCOES: OpcoesRelatorios = {
  materiais: [
    { id: "1", nome: "Material A" },
    { id: "2", nome: "Material B" },
  ],
  tipos: [{ id: "7", nome: "Anel" }],
};

function estado(vendas: Partial<EstadoRelatorios["vendas"]> = {}, parados: Partial<EstadoRelatorios["parados"]> = {}) {
  return {
    vendas: { ...ESTADO_INICIAL.vendas, ...vendas },
    parados: { ...ESTADO_INICIAL.parados, ...parados },
  };
}

describe("RN-141: duração em anos, meses e dias", () => {
  it("junta as partes com vírgula e 'e', no singular e no plural", () => {
    expect(formatarDuracao({ anos: 1, meses: 2, dias: 3 })).toBe("1 ano, 2 meses e 3 dias");
    expect(formatarDuracao({ anos: 2, meses: 1, dias: 1 })).toBe("2 anos, 1 mês e 1 dia");
    expect(formatarDuracao({ anos: 0, meses: 0, dias: 16 })).toBe("16 dias");
    expect(formatarDuracao({ anos: 0, meses: 3, dias: 0 })).toBe("3 meses");
    expect(formatarDuracao({ anos: 1, meses: 0, dias: 2 })).toBe("1 ano e 2 dias");
    expect(formatarDuracao({ anos: 2, meses: 0, dias: 0 })).toBe("2 anos");
  });

  it("duração zero vira 'Entrou hoje', ou o texto dado", () => {
    expect(formatarDuracao({ anos: 0, meses: 0, dias: 0 })).toBe("Entrou hoje");
    expect(formatarDuracao({ anos: 0, meses: 0, dias: 0 }, "0 dias")).toBe("0 dias");
  });

  it("percentual com uma casa e vírgula", () => {
    expect(formatarPercentualTexto("5.0")).toBe("5,0%");
    expect(formatarPercentualTexto("80.0")).toBe("80,0%");
    expect(formatarPercentualTexto(null)).toBe("—");
  });
});

describe("leitura da URL", () => {
  it("sem parâmetros, o estado inicial (limite de 90 dias, página 1)", () => {
    expect(lerEstado({}, OPCOES)).toEqual(ESTADO_INICIAL);
    expect(ESTADO_INICIAL.parados.limiteDias).toBe(90);
  });

  it("aceita só identificadores do cadastro e valores válidos", () => {
    const e = lerEstado(
      { material: "2", tipo: "7", ano: "2025", mes: "3", material_parado: "1", tipo_parado: "99", parada_dias: "180", pagina: "3" },
      OPCOES,
    );
    expect(e).toEqual({
      vendas: { materialId: "2", tipoId: "7", ano: 2025, mes: 3 },
      parados: { materialId: "1", tipoId: null, limiteDias: 180, pagina: 3 },
    });
  });

  it("valores inválidos voltam ao padrão; mês sem ano é ignorado", () => {
    expect(lerEstado({ ano: "abc", mes: "3" }, OPCOES).vendas).toMatchObject({ ano: null, mes: null });
    expect(lerEstado({ mes: "3" }, OPCOES).vendas.mes).toBeNull();
    expect(lerEstado({ ano: "2025", mes: "13" }, OPCOES).vendas).toMatchObject({ ano: 2025, mes: null });
    expect(lerEstado({ parada_dias: "45" }, OPCOES).parados.limiteDias).toBe(90);
    expect(lerEstado({ pagina: "0" }, OPCOES).parados.pagina).toBe(1);
    expect(lerEstado({ material: "1' or 1=1" }, OPCOES).vendas.materialId).toBeNull();
  });

  it("parâmetro repetido: vale o primeiro", () => {
    expect(lerEstado({ ano: ["2024", "2025"] }, OPCOES).vendas.ano).toBe(2024);
  });
});

describe("RN-139: hierarquia ano › mês › dia", () => {
  it("o nível depende de ano e mês", () => {
    expect(nivelVendas(estado())).toBe("ano");
    expect(nivelVendas(estado({ ano: 2025 }))).toBe("mes");
    expect(nivelVendas(estado({ ano: 2025, mes: 3 }))).toBe("dia");
  });

  it("sem estado, o endereço é a tela pura; padrões não aparecem na URL", () => {
    expect(urlRelatorios(ESTADO_INICIAL)).toBe("/relatorios");
    expect(urlRelatorios(ESTADO_INICIAL, "parados")).toBe("/relatorios#parados");
  });

  it("descer leva ao ano e ao mês, mantendo os filtros das duas seções", () => {
    const e = estado({ materialId: "1" }, { tipoId: "7", limiteDias: 30, pagina: 2 });
    expect(urlDescer(e, { ano: 2025 })).toBe(
      "/relatorios?material=1&ano=2025&tipo_parado=7&parada_dias=30&pagina=2#vendas",
    );
    expect(urlDescer(estado({ ano: 2025 }), { ano: 2025, mes: 3 })).toBe("/relatorios?ano=2025&mes=3#vendas");
  });

  it("trilha: 'Todos os anos › 2025 › Março', com o nível atual sem link", () => {
    const e = estado({ tipoId: "7", ano: 2025, mes: 3 });
    expect(trilhaVendas(e)).toEqual([
      { rotulo: "Todos os anos", href: "/relatorios?tipo=7#vendas" },
      { rotulo: "2025", href: "/relatorios?tipo=7&ano=2025#vendas" },
      { rotulo: "Março", href: null },
    ]);
    expect(trilhaVendas(estado())).toEqual([{ rotulo: "Todos os anos", href: null }]);
    expect(trilhaVendas(estado({ ano: 2024 }))).toEqual([
      { rotulo: "Todos os anos", href: "/relatorios#vendas" },
      { rotulo: "2024", href: null },
    ]);
  });
});

describe("RN-143: paginação e limpeza de filtros", () => {
  it("a página muda só a lista e mantém o resto", () => {
    const e = estado({ ano: 2025 }, { materialId: "2" });
    expect(urlPagina(e, 2)).toBe("/relatorios?ano=2025&material_parado=2&pagina=2#parados");
    expect(urlPagina(e, 1)).toBe("/relatorios?ano=2025&material_parado=2#parados");
  });

  it("limpar uma seção mantém a outra", () => {
    const e = estado({ materialId: "1", ano: 2025, mes: 3 }, { tipoId: "7", limiteDias: 365, pagina: 4 });
    expect(urlLimpar(e, "vendas")).toBe("/relatorios?tipo_parado=7&parada_dias=365&pagina=4#vendas");
    expect(urlLimpar(e, "parados")).toBe("/relatorios?material=1&ano=2025&mes=3#parados");
  });
});
