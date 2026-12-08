// Abrir ou baixar um anexo de contrato (RN-121). Só o administrador; o tipo
// enviado é o que foi conferido pela assinatura no envio.

import { cabecalhoDisposicao } from "@/servidor/arquivos";
import { bdAplicacao } from "@/servidor/bd/conexao";
import { ErroNaoEncontrado, ErroValidacao } from "@/servidor/erros";
import { temPermissao } from "@/servidor/permissoes";
import { obterAnexo } from "@/servidor/servicos/consignatarios";
import { obterAtor } from "@/web/sessao";

function irPara(local: string): Response {
  return new Response(null, { status: 303, headers: { Location: local } });
}

export async function GET(
  requisicao: Request,
  contexto: { params: Promise<{ id: string; anexoId: string }> },
): Promise<Response> {
  const { id, anexoId } = await contexto.params;
  const ator = await obterAtor();
  if (!ator) return irPara("/login");
  if (ator.deveTrocarSenha) return irPara("/trocar-senha");
  if (!temPermissao(ator.perfil, "consignatarios.gerenciar")) return irPara("/acesso-negado");

  let anexo;
  try {
    anexo = await obterAnexo(bdAplicacao(), ator, { consignatarioId: id, anexoId });
  } catch (erro) {
    if (erro instanceof ErroNaoEncontrado || erro instanceof ErroValidacao) {
      return new Response("Anexo não encontrado.", { status: 404 });
    }
    throw erro;
  }
  const baixar = new URL(requisicao.url).searchParams.get("baixar") === "1";
  return new Response(new Uint8Array(anexo.conteudo), {
    headers: {
      "Content-Type": anexo.tipo,
      "Content-Length": String(anexo.conteudo.length),
      "Content-Disposition": cabecalhoDisposicao(anexo.nomeArquivo, baixar),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
