// RN-132: montagem das opções de origem e destino da mudança de peças em lote.

import { describe, expect, it } from "vitest";
import {
  formatarPonto,
  lerPonto,
  montarOpcoesDeMudanca,
  textoConfirmacaoMudanca,
  type LocalParaMudanca,
  type PessoaParaMudanca,
} from "@/servidor/locais-mudanca";

const LOCAIS: LocalParaMudanca[] = [
  { id: "1", nome: "Estoque", consignado: false, ativo: true, pecas: 10 },
  { id: "2", nome: "Armário", consignado: false, ativo: true, pecas: 0 },
  { id: "3", nome: "Gaveta antiga", consignado: false, ativo: false, pecas: 0 },
  { id: "4", nome: "Caixa velha", consignado: false, ativo: false, pecas: 2 },
  { id: "5", nome: "Consignado", consignado: true, ativo: true, pecas: 7 },
];

const PESSOAS: PessoaParaMudanca[] = [
  { id: "20", nome: "Zélia Teste", ativo: true, pecas: 0 },
  { id: "21", nome: "Ana Teste", ativo: true, pecas: 4 },
  { id: "22", nome: "Bruno Teste", ativo: false, pecas: 3 },
  { id: "23", nome: "Carla Teste", ativo: false, pecas: 0 },
];

describe("RN-132: opções de origem e destino", () => {
  const { origens, destinos } = montarOpcoesDeMudanca(LOCAIS, PESSOAS);

  it("origem: locais ativos, inativo só com peça, e cada pessoa com peças, em ordem alfabética", () => {
    expect(origens).toEqual([
      { valor: "l:1", rotulo: "Estoque", pecas: 10 },
      { valor: "l:2", rotulo: "Armário", pecas: 0 },
      { valor: "l:4", rotulo: "Caixa velha (inativo)", pecas: 2 },
      { valor: "c:21", rotulo: "Consignado – Ana Teste", pecas: 4 },
      { valor: "c:22", rotulo: "Consignado – Bruno Teste", pecas: 3 },
    ]);
  });

  it("destino: só locais ativos e pessoas ativas, com ou sem peças", () => {
    expect(destinos.map((d) => [d.valor, d.rotulo])).toEqual([
      ["l:1", "Estoque"],
      ["l:2", "Armário"],
      ["c:21", "Consignado – Ana Teste"],
      ["c:20", "Consignado – Zélia Teste"],
    ]);
  });

  it("o local Consignado nunca aparece sozinho", () => {
    expect([...origens, ...destinos].map((o) => o.valor)).not.toContain("l:5");
  });

  it("sem pessoas, só os locais", () => {
    const r = montarOpcoesDeMudanca(LOCAIS, []);
    expect(r.destinos.map((d) => d.valor)).toEqual(["l:1", "l:2"]);
  });
});

describe("Valor escolhido no formulário", () => {
  it("lê e formata local e pessoa", () => {
    expect(lerPonto("l:12")).toEqual({ tipo: "local", localId: "12" });
    expect(lerPonto(" c:7 ")).toEqual({ tipo: "pessoa", consignatarioId: "7" });
    expect(formatarPonto({ tipo: "local", localId: "12" })).toBe("l:12");
    expect(formatarPonto({ tipo: "pessoa", consignatarioId: "7" })).toBe("c:7");
  });

  it("recusa valores fora do padrão", () => {
    for (const v of ["", "l:", "l:0", "x:1", "c:-1", "l:1;drop", "c:12345678901234567890", undefined, 3]) {
      expect(lerPonto(v)).toBeNull();
    }
  });

  it("texto da confirmação com o total", () => {
    expect(textoConfirmacaoMudanca(100, "Consignado – João", "Armário")).toBe("Mover 100 peças de Consignado – João para Armário?");
    expect(textoConfirmacaoMudanca(1, "Estoque", "Maleta 1")).toBe("Mover 1 peça de Estoque para Maleta 1?");
  });
});
