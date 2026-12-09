// Restauração de backup no computador do cliente, chamada por
// "Restaurar backup.cmd" (na pasta do programa). Substitui os dados atuais
// pelos de um backup, depois de confirmação digitada.
//
// Uso: Restaurar backup.cmd [caminho do arquivo .dump]
// Sem argumento, lista os backups mais recentes da pasta de backups.
//
// Antes de substituir, faz um backup dos dados atuais: a restauração também
// pode ser desfeita.

import { existsSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import {
  ErroLocal,
  bancoRodando,
  criarRegistro,
  fazerBackup,
  iniciarBanco,
  lerConfig,
  listarBackups,
  pararBanco,
  pastaDeBackups,
  substituirPeloBackup,
} from "./nucleo";
import { caminhos } from "./regras";

const raiz = process.env.NOBREZA_RAIZ || path.resolve(__dirname, "..", "..", "..", "..", "..");
const c = caminhos(raiz);
const registrar = criarRegistro(c, "restauracao.log");
const MOSTRADOS = 15;

async function escolherBackup(pergunta: (t: string) => Promise<string>): Promise<string | null> {
  const argumento = process.argv[2];
  if (argumento) return path.resolve(argumento);
  const pasta = await pastaDeBackups(c);
  const backups = (await listarBackups(pasta)).slice(0, MOSTRADOS);
  if (backups.length === 0) {
    console.log(`Nenhum backup encontrado em ${pasta}.`);
    return null;
  }
  console.log(`Backups em ${pasta} (do mais recente para o mais antigo):\n`);
  backups.forEach((nome, i) => console.log(`  ${String(i + 1).padStart(2)}. ${nome}`));
  const resposta = (await pergunta("\nNúmero do backup a restaurar (Enter para cancelar): ")).trim();
  const n = Number(resposta);
  if (!resposta || !Number.isInteger(n) || n < 1 || n > backups.length) return null;
  return path.join(pasta, backups[n - 1]);
}

async function principal(): Promise<void> {
  const config = await lerConfig(c);
  if (!config || !existsSync(path.join(c.dados, "PG_VERSION"))) {
    throw new ErroLocal("O sistema ainda não foi aberto nenhuma vez neste computador: não há dados a substituir.");
  }
  if (await bancoRodando(c, c.dados)) {
    throw new ErroLocal("Feche o Nobreza Jóias antes de restaurar um backup.");
  }

  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  let arquivo: string | null;
  try {
    arquivo = await escolherBackup((t) => terminal.question(t));
    if (!arquivo) {
      console.log("Nada foi alterado.");
      return;
    }
    if (!existsSync(arquivo)) throw new ErroLocal(`Arquivo não encontrado: ${arquivo}`);
    console.log(`\nOs dados atuais do sistema serão SUBSTITUÍDOS pelos do backup:\n  ${arquivo}`);
    console.log("Antes disso, um backup dos dados atuais será gravado na pasta de backups.");
    const confirmacao = await terminal.question("\nPara confirmar, digite RESTAURAR e tecle Enter: ");
    if (confirmacao.trim() !== "RESTAURAR") {
      console.log("Cancelado. Nada foi alterado.");
      return;
    }
  } finally {
    terminal.close();
  }

  console.log("\nIniciando o banco de dados…");
  await iniciarBanco(c, c.dados, config.portaBanco, registrar);
  try {
    console.log("Gravando o backup dos dados atuais…");
    const seguranca = await fazerBackup(c, config, await pastaDeBackups(c), registrar);
    console.log(`  ${seguranca}`);
    console.log("Restaurando…");
    registrar(`Restaurando ${arquivo}.`);
    await substituirPeloBackup(c, config, arquivo, registrar);
    registrar("Restauração concluída.");
    console.log("\nRestauração concluída. Abra o Nobreza Jóias normalmente.");
  } finally {
    await pararBanco(c, c.dados, registrar);
  }
}

principal().catch((erro: unknown) => {
  registrar(`ERRO: ${erro instanceof Error ? erro.stack ?? erro.message : String(erro)}`);
  console.error(
    `\nERRO: ${erro instanceof ErroLocal ? erro.message : "a restauração falhou. Detalhes em logs\\restauracao.log."}`,
  );
  process.exitCode = 1;
});
