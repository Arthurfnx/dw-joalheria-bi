// Envio de anexo de contrato (RN-121). É uma rota e não uma ação de servidor
// para que o limite de 10 MB valha só aqui: as ações continuam com o limite
// padrão de 1 MB do Next.js. Esta rota fica fora do proxy (src/proxy.ts), que
// cortaria em silêncio um corpo acima de 10 MB; a sessão e a permissão são
// conferidas aqui mesmo.

import { TAMANHO_MAXIMO_ANEXO } from "@/servidor/arquivos";
import { bdAplicacao } from "@/servidor/bd/conexao";
import { ErroAplicacao } from "@/servidor/erros";
import { temPermissao } from "@/servidor/permissoes";
import { anexarArquivo, ErroAnexo } from "@/servidor/servicos/consignatarios";
import { exigirMesmaOrigem } from "@/web/acao";
import type { CodigoMensagemAnexo } from "@/web/consignatarios";
import { obterAtor } from "@/web/sessao";

// Folga para os delimitadores e cabeçalhos do multipart/form-data.
const LIMITE_CORPO = TAMANHO_MAXIMO_ANEXO + 64 * 1024;

function irPara(local: string): Response {
  return new Response(null, { status: 303, headers: { Location: local } });
}

/** Lê o corpo até o limite; acima dele, para de ler e devolve null. */
async function lerCorpoLimitado(requisicao: Request, limite: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!requisicao.body) return new Uint8Array(0);
  const leitor = requisicao.body.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    total += value.length;
    if (total > limite) {
      await leitor.cancel();
      return null;
    }
    partes.push(value);
  }
  const corpo = new Uint8Array(total);
  let posicao = 0;
  for (const parte of partes) {
    corpo.set(parte, posicao);
    posicao += parte.length;
  }
  return corpo;
}

export async function POST(requisicao: Request, contexto: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await contexto.params;
  if (!/^[1-9]\d{0,18}$/.test(id)) return new Response("Consignatário inválido.", { status: 404 });
  const voltar = (codigo: CodigoMensagemAnexo) => irPara(`/consignatarios/${id}?anexo=${codigo}`);

  try {
    await exigirMesmaOrigem();
  } catch {
    return new Response("Requisição recusada: origem não permitida.", { status: 403 });
  }
  const ator = await obterAtor();
  if (!ator) return irPara("/login");
  if (ator.deveTrocarSenha) return irPara("/trocar-senha");
  if (!temPermissao(ator.perfil, "consignatarios.gerenciar")) return irPara("/acesso-negado");

  const declarado = Number(requisicao.headers.get("content-length") ?? "0");
  if (declarado > LIMITE_CORPO) return voltar("tamanho");
  const corpo = await lerCorpoLimitado(requisicao, LIMITE_CORPO);
  if (corpo === null) return voltar("tamanho");

  let arquivo: FormDataEntryValue | null;
  try {
    const formulario = await new Response(corpo, {
      headers: { "content-type": requisicao.headers.get("content-type") ?? "" },
    }).formData();
    arquivo = formulario.get("arquivo");
  } catch {
    return voltar("erro");
  }
  if (!(arquivo instanceof File) || arquivo.size === 0) return voltar("vazio");

  try {
    await anexarArquivo(bdAplicacao(), ator, {
      consignatarioId: id,
      nomeArquivo: arquivo.name,
      conteudo: new Uint8Array(await arquivo.arrayBuffer()),
    });
  } catch (erro) {
    if (erro instanceof ErroAnexo) return voltar(erro.codigo);
    if (!(erro instanceof ErroAplicacao)) {
      console.error("Falha inesperada no envio de anexo:", erro instanceof Error ? erro.name : typeof erro);
    }
    return voltar("erro");
  }
  return voltar("enviado");
}
