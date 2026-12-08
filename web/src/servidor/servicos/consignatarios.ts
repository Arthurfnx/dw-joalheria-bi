// Consignatários: pessoas com quem as peças ficam consignadas (RN-116 a RN-127).
// Só o administrador gerencia o cadastro. O vendedor vê apenas o nome, pelo
// serviço de produtos. Não há exclusão (E3): a pessoa é inativada.

import { sql } from "kysely";
import { z } from "zod";
import type { Bd, Trx } from "../bd/conexao";
import { registrarAuditoria } from "../auditoria";
import {
  extensaoCombinaComTipo,
  limparNomeArquivo,
  TAMANHO_MAXIMO_ANEXO,
  tipoPelaAssinatura,
  type TipoAnexo,
} from "../arquivos";
import { cpfValido, mascararCpf, normalizarCpf } from "../cpf";
import { ErroNaoEncontrado, ErroNegocio, ErroValidacao, ehViolacaoDeUnicidade, traduzirErroBanco } from "../erros";
import { exigirPermissao, type Ator } from "../permissoes";
import { esquemaId, validar } from "../validacao";

// ---------------------------------------------------------------------------
// Validação de entrada
// ---------------------------------------------------------------------------

const vazioParaNulo = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v ?? null);

const textoOpcional = (rotulo: string, max: number) =>
  z.preprocess(
    vazioParaNulo,
    z.string().trim().max(max, { error: `${rotulo} deve ter no máximo ${max} caracteres.` }).nullable(),
  );

const esquemaCpf = z.preprocess(
  (v) => (typeof v === "string" ? normalizarCpf(v) : v ?? null),
  z
    .string()
    .refine(cpfValido, { error: "CPF inválido: confira os 11 dígitos." })
    .nullable(),
);

const esquemaCampos = z.object({
  nome: z
    .string({ error: "Informe o nome." })
    .trim()
    .min(1, { error: "Informe o nome." })
    .max(120, { error: "O nome deve ter no máximo 120 caracteres." }),
  cpf: esquemaCpf,
  telefone: textoOpcional("O telefone", 40),
  endereco: textoOpcional("O endereço", 300),
  observacao: textoOpcional("A observação", 1000),
});

type CamposConsignatario = z.output<typeof esquemaCampos>;

const CAMPOS = ["id", "nome", "cpf", "telefone", "endereco", "observacao", "ativo"] as const;

/** RN-126: o CPF vai para a auditoria mascarado. */
function paraAuditoria<T extends { cpf?: string | null }>(linha: T): Record<string, unknown> {
  return { ...linha, cpf: mascararCpf(linha.cpf ?? null) };
}

async function comTraducao<T>(operacao: () => Promise<T>): Promise<T> {
  try {
    return await operacao();
  } catch (erro) {
    if (ehViolacaoDeUnicidade(erro)) throw new ErroNegocio("Já existe um consignatário com este CPF.");
    throw traduzirErroBanco(erro);
  }
}

// ---------------------------------------------------------------------------
// Cadastro
// ---------------------------------------------------------------------------

export async function criarConsignatario(bd: Bd, ator: Ator, entrada: unknown): Promise<string> {
  exigirPermissao(ator, "consignatarios.gerenciar");
  const d = validar(esquemaCampos, entrada);
  return comTraducao(() =>
    bd.transaction().execute(async (trx) => {
      const criado = await trx
        .insertInto("app.consignatario")
        .values(linha(d))
        .returning(CAMPOS)
        .executeTakeFirstOrThrow();
      await registrarAuditoria(trx, {
        usuarioId: ator.id,
        acao: "CRIAR",
        entidade: "consignatario",
        entidadeId: criado.id,
        depois: paraAuditoria(criado),
      });
      return criado.id;
    }),
  );
}

function linha(d: CamposConsignatario) {
  return { nome: d.nome, cpf: d.cpf, telefone: d.telefone, endereco: d.endereco, observacao: d.observacao };
}

export async function editarConsignatario(bd: Bd, ator: Ator, entrada: unknown): Promise<void> {
  exigirPermissao(ator, "consignatarios.gerenciar");
  const { id, ...d } = validar(esquemaCampos.extend({ id: esquemaId }), entrada);
  await comTraducao(() =>
    bd.transaction().execute(async (trx) => {
      const antes = await trx.selectFrom("app.consignatario").select(CAMPOS).where("id", "=", id).forUpdate().executeTakeFirst();
      if (!antes) throw new ErroNaoEncontrado("Consignatário não encontrado.");
      const depois = await trx
        .updateTable("app.consignatario")
        .set({ ...linha(d), atualizado_em: sql<Date>`now()` })
        .where("id", "=", id)
        .returning(CAMPOS)
        .executeTakeFirstOrThrow();
      await registrarAuditoria(trx, {
        usuarioId: ator.id,
        acao: "ALTERAR",
        entidade: "consignatario",
        entidadeId: id,
        antes: paraAuditoria(antes),
        depois: paraAuditoria(depois),
      });
    }),
  );
}

/** RN-124: inativar é recusado enquanto houver peça consignada com saldo (o banco repete a regra). */
export async function definirSituacaoConsignatario(bd: Bd, ator: Ator, entrada: unknown): Promise<void> {
  exigirPermissao(ator, "consignatarios.gerenciar");
  const { id, ativo } = validar(z.object({ id: esquemaId, ativo: z.boolean() }), entrada);
  await comTraducao(() =>
    bd.transaction().execute(async (trx) => {
      const antes = await trx
        .selectFrom("app.consignatario")
        .select(["id", "nome", "ativo"])
        .where("id", "=", id)
        .forUpdate()
        .executeTakeFirst();
      if (!antes) throw new ErroNaoEncontrado("Consignatário não encontrado.");
      if (antes.ativo === ativo) {
        throw new ErroNegocio(ativo ? "O consignatário já está ativo." : "O consignatário já está inativo.");
      }
      if (!ativo) {
        const pecas = await contarPecasConsignadas(trx, id);
        if (pecas > 0) {
          throw new ErroNegocio(
            `Não é possível inativar: a pessoa ainda tem ${pecas} ${pecas === 1 ? "peça consignada" : "peças consignadas"} com saldo. ` +
              "Mude o local dessas peças antes.",
          );
        }
      }
      const depois = await trx
        .updateTable("app.consignatario")
        .set({ ativo, atualizado_em: sql<Date>`now()` })
        .where("id", "=", id)
        .returning(["id", "nome", "ativo"])
        .executeTakeFirstOrThrow();
      await registrarAuditoria(trx, {
        usuarioId: ator.id,
        acao: ativo ? "REATIVAR" : "DESATIVAR",
        entidade: "consignatario",
        entidadeId: id,
        antes,
        depois,
      });
    }),
  );
}

async function contarPecasConsignadas(bd: Bd | Trx, id: string): Promise<number> {
  const r = await bd
    .selectFrom("app.produto as p")
    .innerJoin("app.saldo_estoque as s", "s.produto_id", "p.id")
    .select(sql<number>`count(*)::integer`.as("n"))
    .where("p.consignatario_id", "=", id)
    .where("p.local_estoque", "=", "Consignado")
    .where("s.quantidade", ">", 0)
    .executeTakeFirstOrThrow();
  return r.n;
}

// ---------------------------------------------------------------------------
// Consulta
// ---------------------------------------------------------------------------

const esquemaFiltro = z.object({
  q: z.preprocess(vazioParaNulo, z.string().trim().max(120).nullable()).optional(),
  situacao: z.preprocess(vazioParaNulo, z.enum(["ativos", "inativos", "todos"]).nullable()).optional(),
});

export interface ConsignatarioDaLista {
  id: string;
  nome: string;
  telefone: string | null;
  ativo: boolean;
  pecasConsignadas: number;
  cadastroIncompleto: boolean;
}

/** Expressão do aviso "cadastro incompleto" (RN-116): falta CPF, telefone, endereço ou contrato. */
const incompleto = sql<boolean>`(c.cpf is null or c.telefone is null or c.endereco is null
  or not exists (select 1 from app.consignatario_anexo a where a.consignatario_id = c.id))`;

const pecasNoMomento = sql<number>`(select count(*)::integer from app.produto p
  join app.saldo_estoque s on s.produto_id = p.id
  where p.consignatario_id = c.id and p.local_estoque = 'Consignado' and s.quantidade > 0)`;

function literalLike(texto: string): string {
  return texto.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** RN-119: busca por nome (qualquer trecho) ou CPF (com ou sem máscara); por padrão, só ativos. */
export async function listarConsignatarios(bd: Bd, ator: Ator, filtroEntrada: unknown): Promise<ConsignatarioDaLista[]> {
  exigirPermissao(ator, "consignatarios.gerenciar");
  const f = validar(esquemaFiltro, filtroEntrada ?? {});
  let consulta = bd
    .selectFrom("app.consignatario as c")
    .select(["c.id", "c.nome", "c.telefone", "c.ativo", pecasNoMomento.as("pecasConsignadas"), incompleto.as("cadastroIncompleto")]);
  if (f.q) {
    const termo = literalLike(f.q);
    const digitos = f.q.replace(/\D/g, "");
    consulta = consulta.where((eb) =>
      eb.or([
        eb("c.nome", "ilike", `%${termo}%`),
        ...(digitos.length >= 3 && /^[\d.\-\s]+$/.test(f.q ?? "") ? [eb("c.cpf", "like", `%${digitos}%`)] : []),
      ]),
    );
  }
  const situacao = f.situacao ?? "ativos";
  if (situacao !== "todos") consulta = consulta.where("c.ativo", "=", situacao === "ativos");
  return consulta.orderBy(sql`lower(c.nome)`).orderBy("c.id").execute();
}

export interface AnexoDaFicha {
  id: string;
  nomeArquivo: string;
  tipo: TipoAnexo;
  tamanhoBytes: number;
  enviadoEm: Date;
  enviadoPor: string;
}

/** RN-120: dados, peças consignadas no momento e anexos (sem o conteúdo). */
export async function obterConsignatario(bd: Bd, ator: Ator, idEntrada: unknown) {
  exigirPermissao(ator, "consignatarios.gerenciar");
  const id = validar(esquemaId, idEntrada);
  const pessoa = await bd
    .selectFrom("app.consignatario as c")
    .select([...CAMPOS.map((campo) => `c.${campo}` as const), "c.criado_em", "c.atualizado_em", incompleto.as("cadastroIncompleto")])
    .where("c.id", "=", id)
    .executeTakeFirst();
  if (!pessoa) throw new ErroNaoEncontrado("Consignatário não encontrado.");
  const [pecas, anexos] = await Promise.all([
    bd
      .selectFrom("app.produto as p")
      .innerJoin("app.saldo_estoque as s", "s.produto_id", "p.id")
      .select(["p.id", "p.codigo", "p.descricao", "s.quantidade as saldo"])
      .where("p.consignatario_id", "=", id)
      .where("p.local_estoque", "=", "Consignado")
      .where("s.quantidade", ">", 0)
      .orderBy("p.codigo")
      .execute(),
    bd
      .selectFrom("app.consignatario_anexo as a")
      .innerJoin("app.usuario as u", "u.id", "a.enviado_por")
      .select([
        "a.id",
        "a.nome_arquivo as nomeArquivo",
        "a.tipo",
        "a.tamanho_bytes as tamanhoBytes",
        "a.enviado_em as enviadoEm",
        "u.nome as enviadoPor",
      ])
      .where("a.consignatario_id", "=", id)
      .orderBy("a.id", "desc")
      .execute(),
  ]);
  return { pessoa, pecas, anexos: anexos as AnexoDaFicha[] };
}

/** RN-122 e RN-125: lista para o campo do produto — só ativos, por nome. */
export async function listarConsignatariosAtivos(bd: Bd, ator: Ator): Promise<{ id: string; nome: string }[]> {
  exigirPermissao(ator, "produtos.gerenciar");
  return bd
    .selectFrom("app.consignatario")
    .select(["id", "nome"])
    .where("ativo", "=", true)
    .orderBy(sql`lower(nome)`)
    .orderBy("id")
    .execute();
}

/**
 * RN-123: opções do filtro "Consignado com" da lista de produtos. Só o nome,
 * que o vendedor também vê; inativos entram porque continuam nas peças antigas.
 */
export async function listarConsignatariosParaFiltro(
  bd: Bd,
  ator: Ator,
): Promise<{ id: string; nome: string; ativo: boolean }[]> {
  exigirPermissao(ator, "produtos.consultar");
  return bd
    .selectFrom("app.consignatario as c")
    .select(["c.id", "c.nome", "c.ativo"])
    .where((eb) => eb.or([eb("c.ativo", "=", true), eb.exists(eb.selectFrom("app.produto as p").select("p.id").whereRef("p.consignatario_id", "=", "c.id"))]))
    .orderBy(sql`lower(c.nome)`)
    .orderBy("c.id")
    .execute();
}

// ---------------------------------------------------------------------------
// Anexos (RN-121)
// ---------------------------------------------------------------------------

/** Recusa do arquivo enviado, com um código que a tela traduz em mensagem fixa. */
export class ErroAnexo extends ErroValidacao {
  constructor(
    readonly codigo: "vazio" | "tamanho" | "tipo",
    mensagem: string,
  ) {
    super(mensagem);
  }
}

export async function anexarArquivo(
  bd: Bd,
  ator: Ator,
  entrada: { consignatarioId: unknown; nomeArquivo: string; conteudo: Uint8Array },
): Promise<string> {
  exigirPermissao(ator, "consignatarios.gerenciar");
  const consignatarioId = validar(esquemaId, entrada.consignatarioId);
  const nome = limparNomeArquivo(entrada.nomeArquivo ?? "");
  if (entrada.conteudo.length === 0 || nome === "") throw new ErroAnexo("vazio", "Escolha um arquivo.");
  if (entrada.conteudo.length > TAMANHO_MAXIMO_ANEXO) throw new ErroAnexo("tamanho", "O arquivo passa de 10 MB.");
  const tipo = tipoPelaAssinatura(entrada.conteudo);
  if (!tipo) throw new ErroAnexo("tipo", "Só são aceitos arquivos PDF, JPG ou PNG.");
  if (!extensaoCombinaComTipo(nome, tipo)) {
    throw new ErroAnexo("tipo", "O conteúdo do arquivo não corresponde à extensão do nome. Envie um PDF, JPG ou PNG.");
  }
  return comTraducao(() =>
    bd.transaction().execute(async (trx) => {
      const pessoa = await trx.selectFrom("app.consignatario").select("id").where("id", "=", consignatarioId).executeTakeFirst();
      if (!pessoa) throw new ErroNaoEncontrado("Consignatário não encontrado.");
      const criado = await trx
        .insertInto("app.consignatario_anexo")
        .values({
          consignatario_id: consignatarioId,
          nome_arquivo: nome,
          tipo,
          tamanho_bytes: entrada.conteudo.length,
          conteudo: Buffer.from(entrada.conteudo),
          enviado_por: ator.id,
        })
        .returning(["id", "consignatario_id", "nome_arquivo", "tipo", "tamanho_bytes"])
        .executeTakeFirstOrThrow();
      // RN-126: o conteúdo nunca entra na auditoria.
      await registrarAuditoria(trx, {
        usuarioId: ator.id,
        acao: "ANEXAR",
        entidade: "consignatario_anexo",
        entidadeId: criado.id,
        depois: criado,
      });
      return criado.id;
    }),
  );
}

export async function obterAnexo(
  bd: Bd,
  ator: Ator,
  entrada: { consignatarioId: unknown; anexoId: unknown },
): Promise<{ nomeArquivo: string; tipo: TipoAnexo; conteudo: Buffer }> {
  exigirPermissao(ator, "consignatarios.gerenciar");
  const consignatarioId = validar(esquemaId, entrada.consignatarioId);
  const anexoId = validar(esquemaId, entrada.anexoId);
  const anexo = await bd
    .selectFrom("app.consignatario_anexo")
    .select(["nome_arquivo as nomeArquivo", "tipo", "conteudo"])
    .where("id", "=", anexoId)
    .where("consignatario_id", "=", consignatarioId)
    .executeTakeFirst();
  if (!anexo) throw new ErroNaoEncontrado("Anexo não encontrado.");
  return anexo;
}

export async function removerAnexo(bd: Bd, ator: Ator, entrada: unknown): Promise<void> {
  exigirPermissao(ator, "consignatarios.gerenciar");
  const { consignatarioId, anexoId } = validar(z.object({ consignatarioId: esquemaId, anexoId: esquemaId }), entrada);
  await bd.transaction().execute(async (trx) => {
    const removido = await trx
      .deleteFrom("app.consignatario_anexo")
      .where("id", "=", anexoId)
      .where("consignatario_id", "=", consignatarioId)
      .returning(["id", "consignatario_id", "nome_arquivo", "tipo", "tamanho_bytes"])
      .executeTakeFirst();
    if (!removido) throw new ErroNaoEncontrado("Anexo não encontrado.");
    await registrarAuditoria(trx, {
      usuarioId: ator.id,
      acao: "REMOVER",
      entidade: "consignatario_anexo",
      entidadeId: removido.id,
      antes: removido,
    });
  });
}
