"use server";

// Ações do cadastro de consignatários. A permissão é verificada pela camada de
// servidor; o envio de anexos é feito por rota própria (limite de 10 MB).

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { bdAplicacao } from "@/servidor/bd/conexao";
import {
  criarConsignatario,
  definirSituacaoConsignatario,
  editarConsignatario,
  removerAnexo,
} from "@/servidor/servicos/consignatarios";
import { campo, executarAcao, exigirMesmaOrigem, traduzirErro } from "@/web/acao";
import { caminhoDeVoltaDoProduto } from "@/web/consignatarios";
import { estadoErro, type EstadoAcao } from "@/web/estado-acao";
import { obterAtor } from "@/web/sessao";

function camposConsignatario(f: FormData) {
  return {
    nome: campo(f, "nome"),
    cpf: campo(f, "cpf"),
    telefone: campo(f, "telefone"),
    endereco: campo(f, "endereco"),
    observacao: campo(f, "observacao"),
  };
}

export async function acaoCriarConsignatario(_anterior: EstadoAcao, f: FormData): Promise<EstadoAcao> {
  let id: string;
  try {
    await exigirMesmaOrigem();
    const ator = await obterAtor();
    if (!ator) return estadoErro("Sessão encerrada. Entre novamente.");
    id = await criarConsignatario(bdAplicacao(), ator, camposConsignatario(f));
  } catch (erro) {
    return traduzirErro(erro);
  }
  revalidatePath("/consignatarios");
  // Vindo do cadastro de um produto, volta para ele com a pessoa já escolhida.
  const voltar = caminhoDeVoltaDoProduto(campo(f, "voltar"));
  redirect(voltar ? `${voltar}?consignatarioId=${id}` : `/consignatarios/${id}?cadastrado=1`);
}

export async function acaoEditarConsignatario(_anterior: EstadoAcao, f: FormData): Promise<EstadoAcao> {
  const id = campo(f, "id") ?? "";
  try {
    await exigirMesmaOrigem();
    const ator = await obterAtor();
    if (!ator) return estadoErro("Sessão encerrada. Entre novamente.");
    await editarConsignatario(bdAplicacao(), ator, { id, ...camposConsignatario(f) });
  } catch (erro) {
    return traduzirErro(erro);
  }
  revalidatePath("/consignatarios");
  redirect(`/consignatarios/${encodeURIComponent(id)}`);
}

export async function acaoSituacaoConsignatario(_anterior: EstadoAcao, f: FormData): Promise<EstadoAcao> {
  return executarAcao(async (ator) => {
    const ativo = campo(f, "ativo") === "true";
    await definirSituacaoConsignatario(bdAplicacao(), ator, { id: campo(f, "id"), ativo });
    revalidatePath("/consignatarios");
    return ativo ? "Consignatário reativado." : "Consignatário inativado.";
  });
}

export async function acaoRemoverAnexo(_anterior: EstadoAcao, f: FormData): Promise<EstadoAcao> {
  return executarAcao(async (ator) => {
    const consignatarioId = campo(f, "consignatarioId");
    await removerAnexo(bdAplicacao(), ator, { consignatarioId, anexoId: campo(f, "anexoId") });
    revalidatePath(`/consignatarios/${consignatarioId}`);
    return "Anexo removido.";
  });
}
