import type { Metadata } from "next";
import Link from "next/link";
import { acaoCriarProduto } from "@/app/acoes/produtos";
import { Cartao, TituloPagina } from "@/componentes/ui";
import { bdAplicacao } from "@/servidor/bd/conexao";
import { listarOpcoesDeCadastro } from "@/servidor/servicos/cadastros";
import { listarConsignatariosAtivos } from "@/servidor/servicos/consignatarios";
import { listarLocaisParaProduto } from "@/servidor/servicos/locais";
import { LOCAL_CONSIGNADO } from "@/servidor/servicos/produtos";
import { hojeSaoPaulo } from "@/web/formatacao";
import { exigirAcessoRota } from "@/web/sessao";
import { FormularioProduto, PRODUTO_VAZIO } from "../formulario-produto";

export const metadata: Metadata = { title: "Novo produto" };

export default async function PaginaNovoProduto({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ator = await exigirAcessoRota("/produtos/novo");
  // RN-11: só itens ativos para novos cadastros.
  const [opcoes, consignatarios, todosOsLocais] = await Promise.all([
    listarOpcoesDeCadastro(bdAplicacao(), ator),
    listarConsignatariosAtivos(bdAplicacao(), ator),
    listarLocaisParaProduto(bdAplicacao(), ator),
  ]);
  // RN-130: só locais ativos para peça nova; o primeiro local comum vem escolhido.
  const locais = todosOsLocais.filter((l) => l.ativo).map((l) => ({ nome: l.nome, rotulo: l.nome }));
  const localPadrao = todosOsLocais.find((l) => l.ativo && !l.consignado)?.nome ?? "";
  // Volta do cadastro de consignatário: a pessoa recém-cadastrada já vem escolhida.
  const escolhido = (await searchParams).consignatarioId;
  const valores =
    typeof escolhido === "string" && consignatarios.some((c) => c.id === escolhido)
      ? { ...PRODUTO_VAZIO, localEstoque: LOCAL_CONSIGNADO, consignatarioId: escolhido }
      : { ...PRODUTO_VAZIO, localEstoque: localPadrao };
  return (
    <>
      <Link href="/produtos" className="text-sm text-primaria hover:underline">← Produtos</Link>
      <TituloPagina>Novo produto</TituloPagina>
      <Cartao className="max-w-3xl">
        <FormularioProduto
          acao={acaoCriarProduto}
          valores={valores}
          materiais={opcoes.materiais}
          categorias={opcoes.categorias}
          subcategorias={opcoes.subcategorias}
          consignatarios={consignatarios}
          locais={locais}
          caminhoDoFormulario="/produtos/novo"
          novo
          codigoTravado={false}
          hoje={hojeSaoPaulo()}
        />
      </Cartao>
    </>
  );
}
