"use server";

// Ações do cadastro de locais e da mudança de peças em lote. A permissão é
// verificada na camada de servidor; aqui só se lê o formulário.

import { revalidatePath } from "next/cache";
import { bdAplicacao } from "@/servidor/bd/conexao";
import { criarLocal, definirSituacaoLocal, moverPecas, renomearLocal } from "@/servidor/servicos/locais";
import { campo, executarAcao } from "@/web/acao";
import type { EstadoAcao } from "@/web/estado-acao";

function revalidarTelasDeLocais() {
  revalidatePath("/admin/locais");
  revalidatePath("/produtos", "layout");
  revalidatePath("/consignatarios", "layout");
}

export async function acaoCriarLocal(_anterior: EstadoAcao, f: FormData): Promise<EstadoAcao> {
  return executarAcao(async (ator) => {
    await criarLocal(bdAplicacao(), ator, { nome: campo(f, "nome") });
    revalidarTelasDeLocais();
    return "Local incluído.";
  });
}

export async function acaoRenomearLocal(_anterior: EstadoAcao, f: FormData): Promise<EstadoAcao> {
  return executarAcao(async (ator) => {
    await renomearLocal(bdAplicacao(), ator, { id: campo(f, "id"), nome: campo(f, "nome") });
    revalidarTelasDeLocais();
    return "Nome alterado. As peças do local passaram a mostrar o nome novo.";
  });
}

export async function acaoSituacaoLocal(_anterior: EstadoAcao, f: FormData): Promise<EstadoAcao> {
  return executarAcao(async (ator) => {
    const ativo = campo(f, "ativo") === "true";
    await definirSituacaoLocal(bdAplicacao(), ator, { id: campo(f, "id"), ativo });
    revalidarTelasDeLocais();
    return ativo ? "Local reativado." : "Local inativado.";
  });
}

export async function acaoMoverPecas(_anterior: EstadoAcao, f: FormData): Promise<EstadoAcao> {
  return executarAcao(async (ator) => {
    const produtos = f.getAll("produtoId").filter((v): v is string => typeof v === "string");
    const r = await moverPecas(bdAplicacao(), ator, {
      origem: campo(f, "origem"),
      destino: campo(f, "destino"),
      produtos,
    });
    revalidarTelasDeLocais();
    const pecas = r.quantidade === 1 ? "1 peça movida" : `${r.quantidade} peças movidas`;
    return `${pecas} de ${r.origem} para ${r.destino}.`;
  });
}
