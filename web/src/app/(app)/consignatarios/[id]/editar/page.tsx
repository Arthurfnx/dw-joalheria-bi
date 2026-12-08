import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { acaoEditarConsignatario } from "@/app/acoes/consignatarios";
import { Cartao, TituloPagina } from "@/componentes/ui";
import { bdAplicacao } from "@/servidor/bd/conexao";
import { formatarCpf } from "@/servidor/cpf";
import { ErroNaoEncontrado, ErroValidacao } from "@/servidor/erros";
import { obterConsignatario } from "@/servidor/servicos/consignatarios";
import { exigirAcessoRota } from "@/web/sessao";
import { FormularioConsignatario } from "../../formulario-consignatario";

export const metadata: Metadata = { title: "Editar consignatário" };

export default async function PaginaEditarConsignatario({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ator = await exigirAcessoRota(`/consignatarios/${id}/editar`);
  let dados;
  try {
    dados = await obterConsignatario(bdAplicacao(), ator, id);
  } catch (e) {
    if (e instanceof ErroNaoEncontrado || e instanceof ErroValidacao) notFound();
    throw e;
  }
  const p = dados.pessoa;
  return (
    <>
      <Link href={`/consignatarios/${p.id}`} className="text-sm text-primaria hover:underline">← Voltar à ficha</Link>
      <TituloPagina>Editar consignatário</TituloPagina>
      <Cartao className="max-w-3xl">
        <FormularioConsignatario
          acao={acaoEditarConsignatario}
          valores={{
            id: p.id,
            nome: p.nome,
            cpf: formatarCpf(p.cpf),
            telefone: p.telefone ?? "",
            endereco: p.endereco ?? "",
            observacao: p.observacao ?? "",
          }}
          rotuloBotao="Salvar alterações"
        />
      </Cartao>
    </>
  );
}
