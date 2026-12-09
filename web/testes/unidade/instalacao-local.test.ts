// Regras da instalação local (sem PostgreSQL): configuração, portas, acesso
// só pelo próprio computador e rotação dos backups.

import { describe, expect, it } from "vitest";
import {
  BACKUPS_MANTIDOS,
  backupsExcedentes,
  conteudoConfPostgres,
  conteudoPgHba,
  gerarSenha,
  nomeDoBackup,
  novaConfig,
  ordenarBackups,
  portaDoAmbiente,
  urlConexao,
  validarConfig,
} from "../../scripts/local/regras";

describe("configuração da instalação local", () => {
  it("gera senhas aleatórias, diferentes e sem caracteres que exijam escape", () => {
    const senhas = new Set(Array.from({ length: 50 }, gerarSenha));
    expect(senhas.size).toBe(50);
    for (const s of senhas) expect(s).toMatch(/^[A-Za-z0-9_-]{32}$/);
    const c = novaConfig(54329, 3210);
    expect(new Set(Object.values(c.senhas)).size).toBe(3);
    expect(validarConfig(JSON.parse(JSON.stringify(c)))).toEqual(c);
  });

  it("recusa configuração incompleta, porta inválida ou portas iguais", () => {
    expect(() => validarConfig({ versao: 1, portaBanco: 54329, portaApp: 3210 })).toThrow();
    expect(() => validarConfig(null)).toThrow();
    expect(() => novaConfig(3210, 3210)).toThrow();
    expect(portaDoAmbiente(undefined, 54329)).toBe(54329);
    expect(portaDoAmbiente("54339", 54329)).toBe(54339);
    expect(() => portaDoAmbiente("80", 54329)).toThrow();
    expect(() => portaDoAmbiente("abc", 54329)).toThrow();
  });

  it("conecta sempre por 127.0.0.1", () => {
    expect(urlConexao("nobreza_aplicacao", "a-b_c", 54329)).toBe(
      "postgresql://nobreza_aplicacao:a-b_c@127.0.0.1:54329/nobreza_app",
    );
  });

  it("o banco só escuta e só aceita conexões do próprio computador, com senha", () => {
    expect(conteudoConfPostgres(54329)).toContain("listen_addresses = '127.0.0.1'");
    expect(conteudoConfPostgres(54329)).toContain("port = 54329");
    const regras = conteudoPgHba()
      .split("\n")
      .filter((l) => l.trim() && !l.startsWith("#"));
    expect(regras).toHaveLength(2);
    for (const r of regras) expect(r).toMatch(/^host\s+all\s+all\s+(127\.0\.0\.1\/32|::1\/128)\s+scram-sha-256$/);
  });
});

describe("backups automáticos", () => {
  it("nomeia nobreza_AAAAMMDD_HHMM.dump e não sobrescreve no mesmo minuto", () => {
    const quando = new Date(2026, 11, 8, 9, 5);
    expect(nomeDoBackup(quando, [])).toBe("nobreza_20261208_0905.dump");
    expect(nomeDoBackup(quando, ["nobreza_20261208_0905.dump"])).toBe("nobreza_20261208_0905_2.dump");
    expect(nomeDoBackup(quando, ["nobreza_20261208_0905.dump", "nobreza_20261208_0905_2.dump"])).toBe(
      "nobreza_20261208_0905_3.dump",
    );
  });

  it(`mantém os ${BACKUPS_MANTIDOS} mais recentes e ignora outros arquivos`, () => {
    const nomes = Array.from({ length: 35 }, (_, i) => `nobreza_202612${String(i % 28 + 1).padStart(2, "0")}_${String(1000 + i)}.dump`);
    nomes.push("leia-me.txt", "nobreza_20261231_2359.dump.parcial", "nobreza_20261201_1000_2.dump");
    const ordem = ordenarBackups(nomes);
    expect(ordem).not.toContain("leia-me.txt");
    expect(ordem).not.toContain("nobreza_20261231_2359.dump.parcial");
    expect(ordem.indexOf("nobreza_20261201_1000_2.dump")).toBe(ordem.indexOf("nobreza_20261201_1000.dump") - 1);
    const excedentes = backupsExcedentes(nomes);
    expect(excedentes).toHaveLength(36 - BACKUPS_MANTIDOS);
    expect(excedentes).toEqual(ordem.slice(BACKUPS_MANTIDOS));
    expect(backupsExcedentes(["nobreza_20261208_0905.dump"])).toEqual([]);
  });
});
