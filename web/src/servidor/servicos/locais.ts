// Locais de estoque e mudança de peças em lote (RN-128 a RN-137). O cadastro
// e a mudança são do administrador; a lista de locais para escolher no
// produto é de quem consulta produtos.

import { sql } from "kysely";
import { z } from "zod";
import type { Bd, Trx } from "../bd/conexao";
import { registrarAuditoria, sanitizarDados } from "../auditoria";
import { ErroNaoEncontrado, ErroNegocio, ehViolacaoDeUnicidade, traduzirErroBanco } from "../erros";
import {
  lerPonto,
  montarOpcoesDeMudanca,
  rotuloConsignado,
  type OpcaoDeMudanca,
  type Ponto,
} from "../locais-mudanca";
import { exigirPermissao, type Ator } from "../permissoes";
import { esquemaId, validar } from "../validacao";

/** Limite de peças numa mudança: a tela manda a lista inteira de uma vez. */
export const LIMITE_PECAS_MUDANCA = 5000;

export interface LocalEstoque {
  id: string;
  nome: string;
  consignado: boolean;
  ativo: boolean;
}

export interface LocalComPecas extends LocalEstoque {
  /** Peças com saldo no local. */
  pecas: number;
}

const esquemaNomeLocal = z
  .string({ error: "Informe o nome do local." })
  .trim()
  .min(1, { error: "Informe o nome do local." })
  .max(60, { error: "O nome do local deve ter no máximo 60 caracteres." });

async function comTraducao<T>(operacao: () => Promise<T>): Promise<T> {
  try {
    return await operacao();
  } catch (erro) {
    if (ehViolacaoDeUnicidade(erro)) throw new ErroNegocio("Já existe um local com este nome.");
    throw traduzirErroBanco(erro);
  }
}

// Locais comuns na ordem em que foram criados; "Consignado" por último.
async function pecasPorLocal(bd: Bd | Trx): Promise<LocalComPecas[]> {
  return bd
    .selectFrom("app.local_estoque as l")
    .select([
      "l.id",
      "l.nome",
      "l.consignado",
      "l.ativo",
      sql<number>`(select count(*)::int from app.produto p join app.saldo_estoque s on s.produto_id = p.id
                    where p.local_estoque = l.nome and s.quantidade > 0)`.as("pecas"),
    ])
    .orderBy("l.consignado")
    .orderBy("l.id")
    .execute();
}

// ---------------------------------------------------------------------------
// Cadastro (RN-128 a RN-131)
// ---------------------------------------------------------------------------

export async function listarLocais(bd: Bd, ator: Ator): Promise<LocalComPecas[]> {
  exigirPermissao(ator, "locais.gerenciar");
  return pecasPorLocal(bd);
}

/** Locais para escolher no produto e para filtrar a lista (ativos e inativos; a tela decide). */
export async function listarLocaisParaProduto(bd: Bd, ator: Ator): Promise<LocalEstoque[]> {
  exigirPermissao(ator, "produtos.consultar");
  return bd
    .selectFrom("app.local_estoque")
    .select(["id", "nome", "consignado", "ativo"])
    .orderBy("consignado")
    .orderBy("id")
    .execute();
}

export async function criarLocal(bd: Bd, ator: Ator, entrada: unknown): Promise<string> {
  exigirPermissao(ator, "locais.gerenciar");
  const { nome } = validar(z.object({ nome: esquemaNomeLocal }), entrada);
  return comTraducao(() =>
    bd.transaction().execute(async (trx) => {
      const criado = await trx
        .insertInto("app.local_estoque")
        .values({ nome })
        .returning(["id", "nome", "consignado", "ativo"])
        .executeTakeFirstOrThrow();
      await registrarAuditoria(trx, {
        usuarioId: ator.id,
        acao: "CRIAR",
        entidade: "local_estoque",
        entidadeId: criado.id,
        depois: criado,
      });
      return criado.id;
    }),
  );
}

async function carregarLocal(trx: Trx, id: string) {
  const local = await trx
    .selectFrom("app.local_estoque")
    .select(["id", "nome", "consignado", "ativo"])
    .where("id", "=", id)
    .forUpdate()
    .executeTakeFirst();
  if (!local) throw new ErroNaoEncontrado("Local não encontrado.");
  return local;
}

/** RN-128 e RN-129: renomear atualiza as peças (chave estrangeira em cascata); "Consignado" não muda. */
export async function renomearLocal(bd: Bd, ator: Ator, entrada: unknown): Promise<void> {
  exigirPermissao(ator, "locais.gerenciar");
  const dados = validar(z.object({ id: esquemaId, nome: esquemaNomeLocal }), entrada);
  await comTraducao(() =>
    bd.transaction().execute(async (trx) => {
      const antes = await carregarLocal(trx, dados.id);
      if (antes.consignado) throw new ErroNegocio("O local Consignado não pode ser renomeado.");
      if (antes.nome === dados.nome) throw new ErroNegocio("O nome informado é o mesmo de hoje.");
      const depois = await trx
        .updateTable("app.local_estoque")
        .set({ nome: dados.nome })
        .where("id", "=", dados.id)
        .returning(["id", "nome", "consignado", "ativo"])
        .executeTakeFirstOrThrow();
      await registrarAuditoria(trx, {
        usuarioId: ator.id,
        acao: "ALTERAR",
        entidade: "local_estoque",
        entidadeId: dados.id,
        antes,
        depois,
      });
    }),
  );
}

/** RN-129 e RN-131: inativar some das listas de escolha; recusado com peça com saldo no local. */
export async function definirSituacaoLocal(bd: Bd, ator: Ator, entrada: unknown): Promise<void> {
  exigirPermissao(ator, "locais.gerenciar");
  const dados = validar(z.object({ id: esquemaId, ativo: z.boolean() }), entrada);
  await comTraducao(() =>
    bd.transaction().execute(async (trx) => {
      const antes = await carregarLocal(trx, dados.id);
      if (antes.consignado) throw new ErroNegocio("O local Consignado não pode ser inativado.");
      if (antes.ativo === dados.ativo) {
        throw new ErroNegocio(dados.ativo ? "O local já está ativo." : "O local já está inativo.");
      }
      const depois = await trx
        .updateTable("app.local_estoque")
        .set({ ativo: dados.ativo })
        .where("id", "=", dados.id)
        .returning(["id", "nome", "consignado", "ativo"])
        .executeTakeFirstOrThrow();
      await registrarAuditoria(trx, {
        usuarioId: ator.id,
        acao: dados.ativo ? "REATIVAR" : "DESATIVAR",
        entidade: "local_estoque",
        entidadeId: dados.id,
        antes,
        depois,
      });
    }),
  );
}

// ---------------------------------------------------------------------------
// Mudança em lote (RN-132 a RN-137)
// ---------------------------------------------------------------------------

/** RN-132: opções de origem e destino da tela "Mover peças". */
export async function opcoesDeMudanca(
  bd: Bd,
  ator: Ator,
): Promise<{ origens: OpcaoDeMudanca[]; destinos: OpcaoDeMudanca[] }> {
  exigirPermissao(ator, "locais.gerenciar");
  const [locais, pessoas] = await Promise.all([
    pecasPorLocal(bd),
    bd
      .selectFrom("app.consignatario as c")
      .select([
        "c.id",
        "c.nome",
        "c.ativo",
        sql<number>`(select count(*)::int from app.produto p join app.saldo_estoque s on s.produto_id = p.id
                      join app.local_estoque l on l.nome = p.local_estoque
                      where p.consignatario_id = c.id and l.consignado and s.quantidade > 0)`.as("pecas"),
      ])
      .execute(),
  ]);
  return montarOpcoesDeMudanca(locais, pessoas);
}

interface PontoResolvido {
  /** Nome do local gravado na peça. */
  local: string;
  localId: string;
  consignatarioId: string | null;
  rotulo: string;
  ativo: boolean;
}

/** Resolve um ponto escolhido. Bloqueia o local e a pessoa para que não mudem durante a operação. */
async function resolverPonto(trx: Bd | Trx, ponto: Ponto, bloquear: boolean): Promise<PontoResolvido> {
  if (ponto.tipo === "local") {
    let consulta = trx
      .selectFrom("app.local_estoque")
      .select(["id", "nome", "consignado", "ativo"])
      .where("id", "=", ponto.localId);
    if (bloquear) consulta = consulta.forShare();
    const local = await consulta.executeTakeFirst();
    if (!local) throw new ErroNaoEncontrado("Local não encontrado.");
    // RN-122: no local Consignado a peça sempre está com uma pessoa.
    if (local.consignado) throw new ErroNegocio("No Consignado, escolha a pessoa.");
    return { local: local.nome, localId: local.id, consignatarioId: null, rotulo: local.nome, ativo: local.ativo };
  }
  let consultaPessoa = trx
    .selectFrom("app.consignatario")
    .select(["id", "nome", "ativo"])
    .where("id", "=", ponto.consignatarioId);
  if (bloquear) consultaPessoa = consultaPessoa.forShare();
  const pessoa = await consultaPessoa.executeTakeFirst();
  if (!pessoa) throw new ErroNaoEncontrado("Consignatário não encontrado.");
  const consignado = await trx
    .selectFrom("app.local_estoque")
    .select(["id", "nome"])
    .where("consignado", "=", true)
    .executeTakeFirstOrThrow();
  return {
    local: consignado.nome,
    localId: consignado.id,
    consignatarioId: pessoa.id,
    rotulo: rotuloConsignado(pessoa.nome),
    ativo: pessoa.ativo,
  };
}

function lerPontoOuFalhar(valor: unknown, papel: "origem" | "destino"): Ponto {
  const ponto = lerPonto(valor);
  if (!ponto) throw new ErroNegocio(papel === "origem" ? "Escolha a origem." : "Escolha o destino.");
  return ponto;
}

export interface PecaDaOrigem {
  id: string;
  codigo: string;
  descricao: string;
  saldo: number;
}

/** RN-133: peças ativas com saldo na origem. */
export async function pecasDaOrigem(
  bd: Bd,
  ator: Ator,
  origemEntrada: unknown,
): Promise<{ rotulo: string; pecas: PecaDaOrigem[] }> {
  exigirPermissao(ator, "locais.gerenciar");
  const origem = await resolverPonto(bd, lerPontoOuFalhar(origemEntrada, "origem"), false);
  let consulta = bd
    .selectFrom("app.produto as p")
    .innerJoin("app.saldo_estoque as s", "s.produto_id", "p.id")
    .select(["p.id", "p.codigo", "p.descricao", "s.quantidade as saldo"])
    .where("p.local_estoque", "=", origem.local)
    .where("p.ativo", "=", true)
    .where("s.quantidade", ">", 0);
  if (origem.consignatarioId) consulta = consulta.where("p.consignatario_id", "=", origem.consignatarioId);
  const pecas = await consulta.orderBy("p.codigo").execute();
  return { rotulo: origem.rotulo, pecas };
}

const esquemaMudanca = z.object({
  origem: z.unknown(),
  destino: z.unknown(),
  produtos: z
    .array(esquemaId, { error: "Marque as peças a mover." })
    .min(1, { error: "Marque ao menos uma peça." })
    .max(LIMITE_PECAS_MUDANCA, { error: `Mova no máximo ${LIMITE_PECAS_MUDANCA} peças de uma vez.` }),
});

/**
 * RN-133 a RN-136: muda o local das peças marcadas numa única transação.
 * O saldo não muda (não é movimentação de estoque). Ou todas mudam, ou nenhuma.
 * Devolve a quantidade de peças movidas.
 */
export async function moverPecas(
  bd: Bd,
  ator: Ator,
  entrada: unknown,
): Promise<{ quantidade: number; origem: string; destino: string }> {
  exigirPermissao(ator, "locais.gerenciar");
  const dados = validar(esquemaMudanca, entrada);
  const pontoOrigem = lerPontoOuFalhar(dados.origem, "origem");
  const pontoDestino = lerPontoOuFalhar(dados.destino, "destino");
  const ids = [...new Set(dados.produtos)];

  return comTraducao(() =>
    bd.transaction().execute(async (trx) => {
      const origem = await resolverPonto(trx, pontoOrigem, true);
      const destino = await resolverPonto(trx, pontoDestino, true);
      if (origem.local === destino.local && origem.consignatarioId === destino.consignatarioId) {
        throw new ErroNegocio("A origem e o destino são o mesmo lugar.");
      }
      if (!destino.ativo) {
        throw new ErroNegocio(
          destino.consignatarioId ? "O consignatário de destino está inativo." : "O local de destino está inativo.",
        );
      }

      // Bloqueia as peças em ordem de id, para duas mudanças simultâneas não se travarem.
      const pecas = await trx
        .selectFrom("app.produto as p")
        .leftJoin("app.saldo_estoque as s", "s.produto_id", "p.id")
        .select([
          "p.id",
          "p.local_estoque",
          "p.consignatario_id",
          "p.ativo",
          sql<number>`coalesce(s.quantidade, 0)`.as("saldo"),
        ])
        .where("p.id", "in", ids)
        .orderBy("p.id")
        .modifyEnd(sql`for update of p`)
        .execute();

      const fora = ids.length - pecas.filter(
        (p) =>
          p.ativo &&
          p.saldo > 0 &&
          p.local_estoque === origem.local &&
          (origem.consignatarioId === null || p.consignatario_id === origem.consignatarioId),
      ).length;
      if (fora > 0) {
        throw new ErroNegocio(
          `Nenhuma peça foi movida: ${fora === 1 ? "1 peça não está" : `${fora} peças não estão`} mais na origem, sem saldo ou ativa. Atualize a lista e tente de novo.`,
        );
      }

      await trx
        .updateTable("app.produto")
        .set({ local_estoque: destino.local, consignatario_id: destino.consignatarioId, atualizado_em: sql<Date>`now()` })
        .where("id", "in", ids)
        .execute();

      // RN-136: uma entrada da operação e, para cada peça, o local de antes e o de depois.
      const operacao = await trx
        .insertInto("app.auditoria")
        .values({
          usuario_id: ator.id,
          acao: "MOVER_PECAS",
          entidade: "local_estoque",
          entidade_id: destino.localId,
          dados_antes: JSON.stringify({ local: origem.local, consignatario_id: origem.consignatarioId }),
          dados_depois: JSON.stringify({
            local: destino.local,
            consignatario_id: destino.consignatarioId,
            quantidade: pecas.length,
          }),
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      await trx
        .insertInto("app.auditoria")
        .values(
          pecas.map((p) => ({
            usuario_id: ator.id,
            acao: "MUDAR_LOCAL",
            entidade: "produto",
            entidade_id: p.id,
            dados_antes: JSON.stringify(
              sanitizarDados({ local_estoque: p.local_estoque, consignatario_id: p.consignatario_id }),
            ),
            dados_depois: JSON.stringify(
              sanitizarDados({
                local_estoque: destino.local,
                consignatario_id: destino.consignatarioId,
                operacao_auditoria_id: operacao.id,
              }),
            ),
          })),
        )
        .execute();

      return { quantidade: pecas.length, origem: origem.rotulo, destino: destino.rotulo };
    }),
  );
}
