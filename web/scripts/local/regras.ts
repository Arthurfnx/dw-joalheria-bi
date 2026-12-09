// Regras puras da instalação local (sem acesso a disco, rede ou processos),
// separadas para serem testadas sem PostgreSQL nem pacote montado.

import { randomBytes } from "node:crypto";
import path from "node:path";

/** Portas padrão: fora das usuais (5432, 3000) para não colidir com outra instalação. */
export const PORTA_BANCO_PADRAO = 54329;
export const PORTA_APP_PADRAO = 3210;
export const BACKUPS_MANTIDOS = 30;
export const SUPERUSUARIO = "postgres";
export const BANCO = "nobreza_app";

export interface ConfigLocal {
  versao: 1;
  portaBanco: number;
  portaApp: number;
  senhas: {
    superusuario: string;
    migracao: string;
    aplicacao: string;
  };
}

export interface Caminhos {
  raiz: string;
  programa: string;
  dados: string;
  dadosPreparando: string;
  config: string;
  arquivoConfig: string;
  logs: string;
  pgBin: string;
  node: string;
  servidor: string;
  migracoes: string;
  dumpInicial: string;
}

export function caminhos(raiz: string): Caminhos {
  const programa = path.join(raiz, "programa");
  const config = path.join(raiz, "config");
  return {
    raiz,
    programa,
    dados: path.join(raiz, "dados"),
    dadosPreparando: path.join(raiz, "dados_preparando"),
    config,
    arquivoConfig: path.join(config, "nobreza.json"),
    logs: path.join(raiz, "logs"),
    pgBin: path.join(programa, "pgsql", "bin"),
    node: path.join(programa, "node", "node.exe"),
    servidor: path.join(programa, "app", "server.js"),
    migracoes: path.join(programa, "migracoes"),
    dumpInicial: path.join(programa, "carga", "nobreza_inicial.dump"),
  };
}

/** Senha aleatória só com letras, dígitos, "-" e "_": não precisa de escape em URL nem em SQL. */
export function gerarSenha(): string {
  return randomBytes(24).toString("base64url");
}

export function portaValida(valor: unknown): valor is number {
  return typeof valor === "number" && Number.isInteger(valor) && valor >= 1024 && valor <= 65535;
}

/** Porta vinda de variável de ambiente (só no primeiro uso); vazia ou inválida usa o padrão. */
export function portaDoAmbiente(valor: string | undefined, padrao: number): number {
  if (!valor) return padrao;
  const numero = Number(valor);
  if (!portaValida(numero)) throw new Error(`Porta inválida: ${valor}.`);
  return numero;
}

export function novaConfig(portaBanco: number, portaApp: number): ConfigLocal {
  if (portaBanco === portaApp) throw new Error("O banco e o sistema precisam de portas diferentes.");
  return {
    versao: 1,
    portaBanco,
    portaApp,
    senhas: { superusuario: gerarSenha(), migracao: gerarSenha(), aplicacao: gerarSenha() },
  };
}

export function validarConfig(bruto: unknown): ConfigLocal {
  const c = bruto as Partial<ConfigLocal> | null;
  const senhas = c?.senhas;
  const senhaOk = (s: unknown) => typeof s === "string" && /^[A-Za-z0-9_-]{16,}$/.test(s);
  if (
    !c ||
    c.versao !== 1 ||
    !portaValida(c.portaBanco) ||
    !portaValida(c.portaApp) ||
    !senhas ||
    !senhaOk(senhas.superusuario) ||
    !senhaOk(senhas.migracao) ||
    !senhaOk(senhas.aplicacao)
  ) {
    throw new Error("O arquivo de configuração do sistema está incompleto ou foi alterado.");
  }
  return c as ConfigLocal;
}

export function urlConexao(papel: string, senha: string, porta: number, banco = BANCO): string {
  return `postgresql://${encodeURIComponent(papel)}:${encodeURIComponent(senha)}@127.0.0.1:${porta}/${encodeURIComponent(banco)}`;
}

/** Só conexões TCP do próprio computador, sempre com senha. */
export function conteudoPgHba(): string {
  return [
    "# Nobreza Jóias: só o próprio computador, sempre com senha.",
    "# TYPE  DATABASE  USER  ADDRESS        METHOD",
    "host    all       all   127.0.0.1/32   scram-sha-256",
    "host    all       all   ::1/128        scram-sha-256",
    "",
  ].join("\n");
}

/** Configuração regravada a cada início, para que uma versão nova do programa possa ajustá-la. */
export function conteudoConfPostgres(porta: number): string {
  return [
    "# Gerado pelo lançador do Nobreza Jóias a cada início. Não edite.",
    "listen_addresses = '127.0.0.1'",
    `port = ${porta}`,
    "unix_socket_directories = ''",
    "logging_collector = on",
    "log_directory = 'log'",
    "log_filename = 'postgresql-%a.log'",
    "log_truncate_on_rotation = on",
    "log_rotation_age = 1d",
    "log_rotation_size = 0",
    "",
  ].join("\n");
}

const PADRAO_BACKUP = /^nobreza_\d{8}_\d{4}(_\d+)?\.dump$/;

function doisDigitos(n: number): string {
  return String(n).padStart(2, "0");
}

/** nobreza_AAAAMMDD_HHMM.dump na hora local; se já existir no mesmo minuto, ganha _2, _3… */
export function nomeDoBackup(agora: Date, existentes: Iterable<string>): string {
  const base =
    `nobreza_${agora.getFullYear()}${doisDigitos(agora.getMonth() + 1)}${doisDigitos(agora.getDate())}` +
    `_${doisDigitos(agora.getHours())}${doisDigitos(agora.getMinutes())}`;
  const usados = new Set([...existentes].map((n) => n.toLowerCase()));
  if (!usados.has(`${base}.dump`)) return `${base}.dump`;
  let n = 2;
  while (usados.has(`${base}_${n}.dump`)) n += 1;
  return `${base}_${n}.dump`;
}

function chaveDeOrdem(nome: string): [string, number] {
  const m = /^(nobreza_\d{8}_\d{4})(?:_(\d+))?\.dump$/.exec(nome);
  return m ? [m[1], m[2] ? Number(m[2]) : 1] : [nome, 0];
}

/** Backups do sistema, do mais recente para o mais antigo. Outros arquivos da pasta são ignorados. */
export function ordenarBackups(nomes: Iterable<string>): string[] {
  return [...nomes]
    .filter((n) => PADRAO_BACKUP.test(n))
    .sort((a, b) => {
      const [ba, na] = chaveDeOrdem(a);
      const [bb, nb] = chaveDeOrdem(b);
      if (ba !== bb) return ba < bb ? 1 : -1;
      return nb - na;
    });
}

/** Backups que passam do limite e podem ser apagados (os mais antigos). */
export function backupsExcedentes(nomes: Iterable<string>, manter = BACKUPS_MANTIDOS): string[] {
  return ordenarBackups(nomes).slice(manter);
}

/** Mensagem numa linha só, para o protocolo com o lançador. */
export function umaLinha(texto: string): string {
  return texto.replace(/\s*[\r\n]+\s*/g, " ").trim();
}
