import type { Metadata } from "next";
import { TituloPagina } from "@/componentes/ui";
import { bdAplicacao } from "@/servidor/bd/conexao";
import { opcoesRelatorios, produtosParados, vendasPorPeriodo } from "@/servidor/servicos/relatorios";
import { lerEstado, type ParametrosUrl } from "@/web/relatorios";
import { exigirAcessoRota } from "@/web/sessao";
import { SecaoParados, SecaoVendas } from "./secoes";

export const metadata: Metadata = { title: "Relatórios" };

export default async function PaginaRelatorios({ searchParams }: { searchParams: Promise<ParametrosUrl> }) {
  // RN-138: só o administrador; os serviços repetem a verificação.
  const ator = await exigirAcessoRota("/relatorios");
  const bd = bdAplicacao();
  // Os filtros só valem se constarem do cadastro; o resto volta ao padrão.
  const opcoes = await opcoesRelatorios(bd, ator);
  const estado = lerEstado(await searchParams, opcoes);
  const [vendas, parados] = await Promise.all([
    vendasPorPeriodo(bd, ator, estado.vendas),
    produtosParados(bd, ator, estado.parados),
  ]);

  return (
    <>
      <TituloPagina descricao="Dados do próprio sistema, sempre atualizados.">Relatórios</TituloPagina>
      <div className="space-y-6">
        <SecaoVendas dados={vendas} estado={estado} opcoes={opcoes} />
        <SecaoParados dados={parados} estado={estado} opcoes={opcoes} />
      </div>
    </>
  );
}
