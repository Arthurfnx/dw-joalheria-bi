// Lançador do sistema no computador do cliente. Executado pelo
// "Nobreza Jóias.exe" (instalador/lancador), que mostra o andamento e abre a
// janela do Edge. Conversa com ele por linhas:
//
//   saída:   ETAPA <texto> | PRONTO <url> | ERRO <mensagem> | ENCERRADO
//   entrada: PARAR (ou o fim da entrada, se o .exe for fechado)
//
// Ordem: primeiro uso (se preciso) → banco → backup → migrations → servidor.
// Se a migration falhar, o sistema não abre e a mensagem diz onde está o
// backup feito logo antes.

import type { ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import {
  ErroLocal,
  criarRegistro,
  descartarPreparacao,
  fazerBackup,
  iniciarBanco,
  iniciarServidor,
  lerConfig,
  migrar,
  pararBanco,
  pararServidor,
  pastaDeBackups,
  primeiroUso,
} from "./nucleo";
import { caminhos, umaLinha } from "./regras";

// Compilado em programa/app/lancador/scripts/local/lancador.js.
const raiz = process.env.NOBREZA_RAIZ || path.resolve(__dirname, "..", "..", "..", "..", "..");
const c = caminhos(raiz);
const registrar = criarRegistro(c, "lancador.log");

function enviar(tipo: "ETAPA" | "PRONTO" | "ERRO" | "ENCERRADO", texto = ""): void {
  process.stdout.write(`${tipo}${texto ? " " + umaLinha(texto) : ""}\n`);
}

let servidor: ChildProcess | null = null;
let bancoIniciado = false;
let encerrando = false;

async function encerrar(codigo: number): Promise<never> {
  if (!encerrando) {
    encerrando = true;
    await pararServidor(c, servidor).catch(() => {});
    if (bancoIniciado) await pararBanco(c, c.dados, registrar).catch(() => {});
    registrar("Encerrado.");
    enviar("ENCERRADO");
  }
  process.exit(codigo);
}

async function principal(): Promise<void> {
  registrar(`Início (raiz ${raiz}).`);
  let config = await lerConfig(c);
  const temDados = existsSync(path.join(c.dados, "PG_VERSION"));
  if (!config && !temDados) {
    try {
      config = await primeiroUso(c, registrar, (t) => enviar("ETAPA", t));
    } catch (erro) {
      await descartarPreparacao(c).catch(() => {});
      throw erro;
    }
  } else if (!config || !temDados) {
    throw new ErroLocal(
      `A pasta de dados ou a configuração do sistema está faltando em ${raiz}. ` +
        "Não mexa nas pastas: restaure um backup ou peça ajuda ao suporte.",
    );
  }

  enviar("ETAPA", "Iniciando o banco de dados…");
  await iniciarBanco(c, c.dados, config.portaBanco, registrar);
  bancoIniciado = true;

  enviar("ETAPA", "Fazendo o backup…");
  const backup = await fazerBackup(c, config, await pastaDeBackups(c), registrar);

  enviar("ETAPA", "Conferindo a estrutura do banco…");
  try {
    const aplicadas = await migrar(c, config, registrar);
    if (aplicadas.length > 0) registrar(`Migrations aplicadas: ${aplicadas.join(", ")}.`);
  } catch (erro) {
    registrar(`Falha na migration: ${erro instanceof Error ? erro.message : String(erro)}`);
    throw new ErroLocal(
      "A atualização do banco de dados falhou e o sistema não foi aberto. " +
        `Os dados de antes da atualização estão no backup ${backup}. Detalhes em logs\\lancador.log.`,
    );
  }

  enviar("ETAPA", "Abrindo o sistema…");
  const iniciado = await iniciarServidor(c, config, registrar);
  servidor = iniciado.processo;
  servidor.once("exit", (codigo) => {
    if (encerrando) return;
    registrar(`O servidor terminou sozinho (código ${codigo}).`);
    enviar("ERRO", "O sistema foi encerrado inesperadamente. Detalhes em logs\\servidor.log.");
    void encerrar(1);
  });
  enviar("PRONTO", iniciado.url);

  const entrada = createInterface({ input: process.stdin });
  entrada.on("line", (linha) => {
    if (linha.trim().toUpperCase() === "PARAR") void encerrar(0);
  });
  entrada.on("close", () => void encerrar(0));
}

principal().catch(async (erro: unknown) => {
  const mensagem =
    erro instanceof ErroLocal
      ? erro.message
      : "O sistema não pôde ser iniciado. Detalhes em logs\\lancador.log.";
  registrar(`ERRO: ${erro instanceof Error ? erro.stack ?? erro.message : String(erro)}`);
  enviar("ERRO", mensagem);
  await encerrar(1);
});
