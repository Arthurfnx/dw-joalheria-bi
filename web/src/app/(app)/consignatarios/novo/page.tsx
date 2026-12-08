import type { Metadata } from "next";
import Link from "next/link";
import { acaoCriarConsignatario } from "@/app/acoes/consignatarios";
import { Cartao, TituloPagina } from "@/componentes/ui";
import { caminhoDeVoltaDoProduto } from "@/web/consignatarios";
import { exigirAcessoRota } from "@/web/sessao";
import { CONSIGNATARIO_VAZIO, FormularioConsignatario } from "../formulario-consignatario";

export const metadata: Metadata = { title: "Novo consignatário" };

export default async function PaginaNovoConsignatario({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await exigirAcessoRota("/consignatarios/novo");
  const parametro = (await searchParams).voltar;
  const voltar = caminhoDeVoltaDoProduto(typeof parametro === "string" ? parametro : null);
  return (
    <>
      <Link href={voltar ?? "/consignatarios"} className="text-sm text-primaria hover:underline">
        {voltar ? "← Voltar ao produto" : "← Consignatários"}
      </Link>
      <TituloPagina descricao="Só o nome é obrigatório. Os demais dados podem ser completados depois.">
        Novo consignatário
      </TituloPagina>
      <Cartao className="max-w-3xl">
        <FormularioConsignatario
          acao={acaoCriarConsignatario}
          valores={CONSIGNATARIO_VAZIO}
          rotuloBotao={voltar ? "Cadastrar e voltar ao produto" : "Cadastrar consignatário"}
          voltar={voltar}
        />
      </Cartao>
    </>
  );
}
