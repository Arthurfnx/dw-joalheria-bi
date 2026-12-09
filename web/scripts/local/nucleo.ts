// Operações da instalação local no computador do cliente: PostgreSQL portátil,
// primeiro uso, backup, migrations e servidor do sistema. Usado pelo lançador
// (lancador.ts) e pela restauração de backup (restaurar.ts). Tudo roda com os
// executáveis do pacote, por caminho absoluto: nada depende do PATH.

import { spawn, type ChildProcess } from "node:child_process";
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync } from "node:fs";
import { appendFile, mkdir, readdir, readFile, rename, rm, unlink, writeFile } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import { aplicarMigracoes } from "../../src/servidor/bd/migracoes";
import {
  BANCO,
  SUPERUSUARIO,
  backupsExcedentes,
  conteudoConfPostgres,
  conteudoPgHba,
  nomeDoBackup,
  novaConfig,
  ordenarBackups,
  portaDoAmbiente,
  PORTA_APP_PADRAO,
  PORTA_BANCO_PADRAO,
  urlConexao,
  validarConfig,
  type Caminhos,
  type ConfigLocal,
} from "./regras";

/** Erro com mensagem que pode ser mostrada ao cliente como está. */
export class ErroLocal extends Error {}

export type Registro = (mensagem: string) => void;

export function criarRegistro(c: Caminhos, arquivo: string): Registro {
  // Síncrono: as últimas linhas (encerramento) não podem se perder no process.exit.
  return (mensagem: string) => {
    try {
      mkdirSync(c.logs, { recursive: true });
      appendFileSync(path.join(c.logs, arquivo), `${new Date().toISOString()} ${mensagem}\n`, "utf8");
    } catch {
      // Sem log não impede o sistema de abrir.
    }
  };
}

interface ResultadoComando {
  codigo: number | null;
  saida: string;
}

/**
 * Executa um programa do pacote sem janela e devolve código e saída.
 * `aguardarFechamento: false` serve ao pg_ctl start: o postgres herda as
 * alças e a saída nunca "fecha" enquanto o banco roda.
 */
function executar(
  programa: string,
  argumentos: string[],
  opcoes: { env?: Record<string, string>; tempoLimiteMs?: number; capturar?: boolean } = {},
): Promise<ResultadoComando> {
  const capturar = opcoes.capturar ?? true;
  return new Promise((resolver, rejeitar) => {
    const filho = spawn(programa, argumentos, {
      windowsHide: true,
      env: { ...process.env, ...opcoes.env },
      stdio: capturar ? ["ignore", "pipe", "pipe"] : "ignore",
    });
    let saida = "";
    filho.stdout?.setEncoding("utf8").on("data", (d: string) => (saida += d));
    filho.stderr?.setEncoding("utf8").on("data", (d: string) => (saida += d));
    const limite = setTimeout(() => {
      filho.kill();
      rejeitar(new ErroLocal(`${path.basename(programa)} não terminou no tempo esperado.`));
    }, opcoes.tempoLimiteMs ?? 300_000);
    filho.on("error", (erro) => {
      clearTimeout(limite);
      rejeitar(erro);
    });
    filho.on(capturar ? "close" : "exit", (codigo) => {
      clearTimeout(limite);
      resolver({ codigo, saida });
    });
  });
}

function binPg(c: Caminhos, nome: string): string {
  return path.join(c.pgBin, `${nome}.exe`);
}

async function exigirSucesso(r: ResultadoComando, oQue: string, registrar: Registro): Promise<void> {
  if (r.codigo !== 0) {
    registrar(`${oQue} falhou (código ${r.codigo}): ${r.saida.trim()}`);
    throw new ErroLocal(`${oQue} falhou. Detalhes em logs\\lancador.log.`);
  }
}

// ---------------------------------------------------------------------------
// Configuração
// ---------------------------------------------------------------------------

export async function lerConfig(c: Caminhos): Promise<ConfigLocal | null> {
  if (!existsSync(c.arquivoConfig)) return null;
  return validarConfig(JSON.parse(await readFile(c.arquivoConfig, "utf8")));
}

/** SID do usuário do Windows que está rodando o sistema. */
async function sidDoUsuario(): Promise<string> {
  const r = await executar(path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "whoami.exe"), [
    "/user",
    "/fo",
    "csv",
    "/nh",
  ]);
  const sid = /"(S-1-[0-9-]+)"/.exec(r.saida)?.[1];
  if (r.codigo !== 0 || !sid) throw new ErroLocal("Não foi possível identificar o usuário do Windows.");
  return sid;
}

/** Pasta acessível só pelo usuário do Windows (sem herdar permissões da pasta de cima). */
export async function restringirAoUsuario(pasta: string, registrar: Registro): Promise<void> {
  const sid = await sidDoUsuario();
  const icacls = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "icacls.exe");
  const r = await executar(icacls, [pasta, "/inheritance:r", "/grant:r", `*${sid}:(OI)(CI)F`, "/Q"]);
  await exigirSucesso(r, "Restringir o acesso à pasta", registrar);
}

// ---------------------------------------------------------------------------
// Portas
// ---------------------------------------------------------------------------

function alguemResponde(porta: number): Promise<boolean> {
  return new Promise((resolver) => {
    const s = net.connect({ host: "127.0.0.1", port: porta });
    s.setTimeout(1000);
    s.once("connect", () => {
      s.destroy();
      resolver(true);
    });
    s.once("timeout", () => {
      s.destroy();
      resolver(false);
    });
    s.once("error", () => resolver(false));
  });
}

function conseguePrender(porta: number): Promise<boolean> {
  return new Promise((resolver) => {
    const servidor = net.createServer();
    servidor.once("error", () => resolver(false));
    servidor.listen({ host: "127.0.0.1", port: porta, exclusive: true }, () => {
      servidor.close(() => resolver(true));
    });
  });
}

export async function portaLivre(porta: number): Promise<boolean> {
  return !(await alguemResponde(porta)) && (await conseguePrender(porta));
}

// ---------------------------------------------------------------------------
// PostgreSQL
// ---------------------------------------------------------------------------

export async function bancoRodando(c: Caminhos, dados: string): Promise<boolean> {
  if (!existsSync(path.join(dados, "postmaster.pid"))) return false;
  const r = await executar(binPg(c, "pg_ctl"), ["status", "-D", dados], { tempoLimiteMs: 30_000 });
  return r.codigo === 0;
}

async function gravarConfPostgres(dados: string, porta: number): Promise<void> {
  await writeFile(path.join(dados, "nobreza.conf"), conteudoConfPostgres(porta), "utf8");
}

export async function iniciarBanco(c: Caminhos, dados: string, porta: number, registrar: Registro): Promise<void> {
  if (await bancoRodando(c, dados)) {
    // Sobrou de um encerramento anormal: reinicia para valer a configuração atual.
    registrar("Banco já estava rodando; reiniciando.");
    await pararBanco(c, dados, registrar);
  }
  if (!(await portaLivre(porta))) {
    throw new ErroLocal(
      `A porta ${porta}, usada pelo banco de dados do Nobreza Jóias, está ocupada por outro programa. ` +
        "Feche esse programa ou reinicie o computador e tente de novo.",
    );
  }
  await gravarConfPostgres(dados, porta);
  await mkdir(c.logs, { recursive: true });
  const r = await executar(
    binPg(c, "pg_ctl"),
    ["start", "-D", dados, "-w", "-t", "120", "-l", path.join(c.logs, "postgres_inicio.log")],
    { capturar: false, tempoLimiteMs: 180_000 },
  );
  if (r.codigo !== 0) {
    registrar(`pg_ctl start terminou com código ${r.codigo}; veja logs\\postgres_inicio.log e dados\\log.`);
    throw new ErroLocal("O banco de dados não iniciou. Detalhes em logs\\postgres_inicio.log.");
  }
  registrar(`Banco iniciado na porta ${porta}.`);
}

export async function pararBanco(c: Caminhos, dados: string, registrar: Registro): Promise<void> {
  if (!existsSync(path.join(dados, "postmaster.pid"))) return;
  const r = await executar(binPg(c, "pg_ctl"), ["stop", "-D", dados, "-m", "fast", "-w", "-t", "60"], {
    tempoLimiteMs: 90_000,
  });
  registrar(`Banco parado (código ${r.codigo}).`);
}

// ---------------------------------------------------------------------------
// Primeiro uso
// ---------------------------------------------------------------------------

/**
 * Cria os papéis e o banco como o script de bootstrap, sem o banco de teste.
 * Na restauração de backup os papéis já existem: só o banco é apagado e recriado.
 */
async function criarBanco(config: ConfigLocal, modo: "primeiro_uso" | "restauracao"): Promise<void> {
  const url = urlConexao(SUPERUSUARIO, config.senhas.superusuario, config.portaBanco, "postgres");
  const cliente = new pg.Client({ connectionString: url });
  await cliente.connect();
  try {
    // Se um comando falhar, o log do PostgreSQL não guarda o texto (que tem senha).
    await cliente.query("set log_min_error_statement = panic");
    const lit = (s: string) => cliente.escapeLiteral(s);
    if (modo === "primeiro_uso") {
      await cliente.query(
        `create role nobreza_migracao login nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls password ${lit(config.senhas.migracao)}`,
      );
      await cliente.query(
        `create role nobreza_aplicacao login nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls password ${lit(config.senhas.aplicacao)}`,
      );
      // Citado pelas migrations antigas e pelas concessões do dump; a migration 0013 tira tudo dele.
      await cliente.query(
        "create role nobreza_leitura_dw nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls",
      );
    } else {
      await cliente.query(`drop database if exists ${BANCO} with (force)`);
    }
    await cliente.query(`create database ${BANCO} owner nobreza_migracao encoding 'UTF8' template template0`);
    await cliente.query(`revoke all on database ${BANCO} from public`);
    await cliente.query(`grant connect, temporary on database ${BANCO} to nobreza_aplicacao`);
  } finally {
    await cliente.end();
  }
  const noBanco = new pg.Client({
    connectionString: urlConexao(SUPERUSUARIO, config.senhas.superusuario, config.portaBanco, BANCO),
  });
  await noBanco.connect();
  try {
    await noBanco.query("revoke all on schema public from public");
    await noBanco.query(`alter database ${BANCO} set timezone to 'America/Sao_Paulo'`);
  } finally {
    await noBanco.end();
  }
}

async function restaurarDump(c: Caminhos, config: ConfigLocal, dump: string, registrar: Registro): Promise<void> {
  const r = await executar(
    binPg(c, "pg_restore"),
    ["--exit-on-error", "-h", "127.0.0.1", "-p", String(config.portaBanco), "-U", SUPERUSUARIO, "-d", BANCO, dump],
    { env: { PGPASSWORD: config.senhas.superusuario }, tempoLimiteMs: 900_000 },
  );
  await exigirSucesso(r, "Restaurar os dados", registrar);
}

/**
 * Substitui o banco pelos dados de um backup (o banco precisa estar rodando).
 * Apaga e recria nobreza_app, restaura e aplica as migrations pendentes.
 */
export async function substituirPeloBackup(
  c: Caminhos,
  config: ConfigLocal,
  dump: string,
  registrar: Registro,
): Promise<string[]> {
  await criarBanco(config, "restauracao");
  await restaurarDump(c, config, dump, registrar);
  return migrar(c, config, registrar);
}

export async function migrar(c: Caminhos, config: ConfigLocal, registrar: Registro): Promise<string[]> {
  const resultado = await aplicarMigracoes({
    url: urlConexao("nobreza_migracao", config.senhas.migracao, config.portaBanco),
    pasta: c.migracoes,
    registrar,
  });
  return resultado.aplicadas;
}

async function renomearComPaciencia(de: string, para: string): Promise<void> {
  // O Windows pode segurar a pasta por instantes depois que o banco para.
  for (let tentativa = 0; ; tentativa += 1) {
    try {
      await rename(de, para);
      return;
    } catch (erro) {
      if (tentativa >= 20) throw erro;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}

async function prepararCluster(c: Caminhos, dados: string, config: ConfigLocal, registrar: Registro): Promise<void> {
  const arquivoSenha = path.join(c.config, "initdb.tmp");
  await writeFile(arquivoSenha, config.senhas.superusuario, "utf8");
  try {
    const r = await executar(
      binPg(c, "initdb"),
      [
        "-D", dados,
        "-U", SUPERUSUARIO,
        `--pwfile=${arquivoSenha}`,
        "--auth=scram-sha-256",
        "--encoding=UTF8",
        "--locale=Portuguese_Brazil.1252",
      ],
      { tempoLimiteMs: 300_000 },
    );
    await exigirSucesso(r, "Criar a pasta de dados (initdb)", registrar);
  } finally {
    await unlink(arquivoSenha).catch(() => {});
  }
  await writeFile(path.join(dados, "pg_hba.conf"), conteudoPgHba(), "utf8");
  await appendFile(path.join(dados, "postgresql.conf"), "\n# Nobreza Jóias\ninclude 'nobreza.conf'\n", "utf8");
  await gravarConfPostgres(dados, config.portaBanco);
  await restringirAoUsuario(dados, registrar);
}

/**
 * Primeiro uso: cria o banco numa pasta provisória e só a torna definitiva
 * quando tudo deu certo. Uma falha no meio não deixa um banco pela metade
 * que pareceria pronto no próximo início.
 */
export async function primeiroUso(c: Caminhos, registrar: Registro, etapa: (t: string) => void): Promise<ConfigLocal> {
  if (!existsSync(c.dumpInicial)) throw new ErroLocal("O pacote não contém os dados iniciais.");
  if (existsSync(c.dadosPreparando)) {
    registrar("Removendo a pasta provisória de uma tentativa anterior.");
    await rm(c.dadosPreparando, { recursive: true, force: true });
  }
  const config = novaConfig(
    portaDoAmbiente(process.env.NOBREZA_PORTA_BANCO, PORTA_BANCO_PADRAO),
    portaDoAmbiente(process.env.NOBREZA_PORTA_APP, PORTA_APP_PADRAO),
  );
  await mkdir(c.config, { recursive: true });
  await restringirAoUsuario(c.config, registrar);

  etapa("Criando o banco de dados (primeiro uso)…");
  await prepararCluster(c, c.dadosPreparando, config, registrar);
  await iniciarBanco(c, c.dadosPreparando, config.portaBanco, registrar);
  try {
    await criarBanco(config, "primeiro_uso");
    etapa("Carregando os dados…");
    await restaurarDump(c, config, c.dumpInicial, registrar);
    etapa("Atualizando a estrutura do banco…");
    const aplicadas = await migrar(c, config, registrar);
    registrar(`Primeiro uso: ${aplicadas.length} migration(s) aplicada(s).`);
  } finally {
    await pararBanco(c, c.dadosPreparando, registrar);
  }
  const temporario = `${c.arquivoConfig}.novo`;
  await writeFile(temporario, JSON.stringify(config, null, 2), "utf8");
  await renomearComPaciencia(c.dadosPreparando, c.dados);
  await rename(temporario, c.arquivoConfig);
  registrar("Primeiro uso concluído.");
  return config;
}

/** Remove a pasta provisória depois de uma falha no primeiro uso (pasta criada por ele mesmo). */
export async function descartarPreparacao(c: Caminhos): Promise<void> {
  if (existsSync(c.dadosPreparando)) await rm(c.dadosPreparando, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// Backup
// ---------------------------------------------------------------------------

const ARQUIVO_PASTA_BACKUPS = "pasta_backups.txt";

/**
 * Pasta de backups: a que o .exe informa (Documentos do usuário, que pode ter
 * sido movida para o OneDrive) ou, na restauração, a última que ele informou.
 */
export async function pastaDeBackups(c: Caminhos): Promise<string> {
  const informada = process.env.NOBREZA_BACKUPS;
  const arquivo = path.join(c.config, ARQUIVO_PASTA_BACKUPS);
  if (informada) {
    if (existsSync(c.config)) await writeFile(arquivo, informada, "utf8").catch(() => {});
    return informada;
  }
  if (existsSync(arquivo)) {
    const lida = (await readFile(arquivo, "utf8")).trim();
    if (lida) return lida;
  }
  return path.join(os.homedir(), "Documents", "Nobreza Jóias", "Backups");
}

export async function listarBackups(pasta: string): Promise<string[]> {
  if (!existsSync(pasta)) return [];
  return ordenarBackups(await readdir(pasta));
}

/** pg_dump no formato personalizado; mantém os 30 mais recentes. Devolve o caminho do arquivo. */
export async function fazerBackup(
  c: Caminhos,
  config: ConfigLocal,
  pasta: string,
  registrar: Registro,
): Promise<string> {
  await mkdir(pasta, { recursive: true });
  const nome = nomeDoBackup(new Date(), await readdir(pasta));
  const destino = path.join(pasta, nome);
  const parcial = `${destino}.parcial`;
  const r = await executar(
    binPg(c, "pg_dump"),
    ["-Fc", "-h", "127.0.0.1", "-p", String(config.portaBanco), "-U", "nobreza_migracao", "-d", BANCO, "-f", parcial],
    { env: { PGPASSWORD: config.senhas.migracao }, tempoLimiteMs: 900_000 },
  );
  if (r.codigo !== 0) {
    await unlink(parcial).catch(() => {});
    await exigirSucesso(r, "Fazer o backup", registrar);
  }
  await rename(parcial, destino);
  for (const antigo of backupsExcedentes(await readdir(pasta))) {
    await unlink(path.join(pasta, antigo)).catch(() => {});
  }
  registrar(`Backup gravado: ${nome}.`);
  return destino;
}

// ---------------------------------------------------------------------------
// Servidor do sistema (Next.js standalone)
// ---------------------------------------------------------------------------

const ARQUIVO_PID = "servidor.pid";

/** Encerra um servidor do próprio sistema que sobrou de um encerramento anormal. */
async function encerrarServidorAntigo(c: Caminhos, registrar: Registro): Promise<void> {
  const arquivo = path.join(c.logs, ARQUIVO_PID);
  if (!existsSync(arquivo)) return;
  const pid = Number((await readFile(arquivo, "utf8")).trim());
  await unlink(arquivo).catch(() => {});
  if (!Number.isInteger(pid) || pid <= 0) return;
  const sistema = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32");
  const lista = await executar(path.join(sistema, "tasklist.exe"), ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"]);
  if (/"node\.exe"/i.test(lista.saida)) {
    registrar(`Encerrando servidor antigo (pid ${pid}).`);
    await executar(path.join(sistema, "taskkill.exe"), ["/PID", String(pid), "/T", "/F"]);
    await new Promise((r) => setTimeout(r, 1000));
  }
}

function responde(url: string): Promise<boolean> {
  return new Promise((resolver) => {
    const req = http.get(url, (res) => {
      res.resume();
      resolver((res.statusCode ?? 500) < 500);
    });
    req.setTimeout(2000, () => req.destroy());
    req.once("error", () => resolver(false));
  });
}

export async function iniciarServidor(
  c: Caminhos,
  config: ConfigLocal,
  registrar: Registro,
): Promise<{ processo: ChildProcess; url: string }> {
  if (!(await portaLivre(config.portaApp))) await encerrarServidorAntigo(c, registrar);
  if (!(await portaLivre(config.portaApp))) {
    throw new ErroLocal(
      `A porta ${config.portaApp}, usada pelo Nobreza Jóias, está ocupada por outro programa. ` +
        "Feche esse programa ou reinicie o computador e tente de novo.",
    );
  }
  await mkdir(c.logs, { recursive: true });
  const log = openSync(path.join(c.logs, "servidor.log"), "a");
  let processo: ChildProcess;
  try {
    processo = spawn(c.node, [c.servidor], {
      cwd: path.dirname(c.servidor),
      windowsHide: true,
      stdio: ["ignore", log, log],
      env: {
        SystemRoot: process.env.SystemRoot,
        TEMP: process.env.TEMP,
        TMP: process.env.TMP,
        NODE_ENV: "production",
        NEXT_TELEMETRY_DISABLED: "1",
        HOSTNAME: "127.0.0.1",
        PORT: String(config.portaApp),
        DATABASE_URL: urlConexao("nobreza_aplicacao", config.senhas.aplicacao, config.portaBanco),
      },
    });
  } finally {
    closeSync(log);
  }
  if (processo.pid) await writeFile(path.join(c.logs, ARQUIVO_PID), String(processo.pid), "utf8");
  const url = `http://127.0.0.1:${config.portaApp}`;
  const limite = Date.now() + 90_000;
  while (Date.now() < limite) {
    if (processo.exitCode !== null) break;
    if (await responde(`${url}/login`)) {
      registrar(`Servidor pronto em ${url}.`);
      return { processo, url };
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  processo.kill();
  throw new ErroLocal("O sistema não iniciou. Detalhes em logs\\servidor.log.");
}

export async function pararServidor(c: Caminhos, processo: ChildProcess | null): Promise<void> {
  if (processo && processo.exitCode === null) {
    const saiu = new Promise((r) => processo.once("exit", r));
    processo.kill();
    await Promise.race([saiu, new Promise((r) => setTimeout(r, 10_000))]);
  }
  await unlink(path.join(c.logs, ARQUIVO_PID)).catch(() => {});
}
