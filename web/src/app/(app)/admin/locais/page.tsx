import type { Metadata } from "next";
import Link from "next/link";
import { acaoCriarLocal, acaoRenomearLocal, acaoSituacaoLocal } from "@/app/acoes/locais";
import { FormularioAcao } from "@/componentes/formulario-acao";
import { Aviso, Campo, Cartao, Etiqueta, GrupoCampo, TituloPagina } from "@/componentes/ui";
import { bdAplicacao } from "@/servidor/bd/conexao";
import { listarLocais, type LocalComPecas } from "@/servidor/servicos/locais";
import { exigirAcessoRota } from "@/web/sessao";

export const metadata: Metadata = { title: "Locais de estoque" };

const AVISO_NOME = "Não use nome de pessoa como nome de local: o nome vai para os relatórios.";

function textoPecas(pecas: number): string {
  if (pecas === 0) return "Nenhuma peça com saldo";
  return pecas === 1 ? "1 peça com saldo" : `${pecas} peças com saldo`;
}

function LinhaLocal({ local }: { local: LocalComPecas }) {
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium break-words">{local.nome}</p>
          <p className="text-xs text-texto-suave">{textoPecas(local.pecas)}</p>
          {/* RN-129: o local da consignação é fixo; a pessoa é escolhida em cada peça. */}
          {local.consignado ? (
            <p className="text-xs text-texto-suave">Local fixo: não pode ser renomeado nem inativado. Cada peça indica com quem está.</p>
          ) : null}
        </div>
        <Etiqueta ativo={local.ativo}>{local.ativo ? "Ativo" : "Inativo"}</Etiqueta>
      </div>
      {local.consignado ? null : (
        <details className="mt-2">
          <summary className="cursor-pointer text-sm text-primaria">Alterar</summary>
          <div className="mt-2 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
            <FormularioAcao acao={acaoRenomearLocal} rotuloBotao="Renomear" varianteBotao="secundario">
              <input type="hidden" name="id" value={local.id} />
              <GrupoCampo rotulo="Nome" htmlFor={`local-${local.id}`}>
                <Campo id={`local-${local.id}`} name="nome" defaultValue={local.nome} required maxLength={60} />
              </GrupoCampo>
              <p className="text-xs text-texto-suave">{AVISO_NOME}</p>
            </FormularioAcao>
            <FormularioAcao
              acao={acaoSituacaoLocal}
              rotuloBotao={local.ativo ? "Inativar" : "Reativar"}
              varianteBotao={local.ativo ? "perigo" : "secundario"}
              confirmar={local.ativo ? `Inativar o local ${local.nome}? Ele deixa de aparecer nas listas de escolha.` : undefined}
            >
              <input type="hidden" name="id" value={local.id} />
              <input type="hidden" name="ativo" value={local.ativo ? "false" : "true"} />
            </FormularioAcao>
          </div>
        </details>
      )}
    </li>
  );
}

export default async function PaginaLocais() {
  const ator = await exigirAcessoRota("/admin/locais");
  const locais = await listarLocais(bdAplicacao(), ator);

  return (
    <>
      <TituloPagina descricao="Onde as peças ficam guardadas. Nomes únicos, sem diferenciar maiúsculas. Um local inativo some das listas de escolha, mas continua nas peças que ainda o têm.">
        Locais de estoque
      </TituloPagina>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Cartao className="min-w-0">
          <h2 className="mb-3 font-semibold">Locais</h2>
          <ul className="divide-y divide-borda border-t border-borda">
            {locais.map((l) => (
              <LinhaLocal key={l.id} local={l} />
            ))}
          </ul>
        </Cartao>
        <div className="space-y-4">
          <Cartao>
            <h2 className="mb-3 font-semibold">Novo local</h2>
            <FormularioAcao acao={acaoCriarLocal} rotuloBotao="Incluir">
              <GrupoCampo rotulo="Nome" htmlFor="novo-local">
                <Campo id="novo-local" name="nome" required maxLength={60} />
              </GrupoCampo>
              <Aviso tipo="alerta">{AVISO_NOME}</Aviso>
            </FormularioAcao>
          </Cartao>
          <Cartao>
            <h2 className="mb-1 font-semibold">Mudar peças de lugar</h2>
            <p className="mb-3 text-sm text-texto-suave">Para levar várias peças de um local (ou de um consignatário) para outro de uma vez.</p>
            <Link href="/produtos/mover" className="inline-flex min-h-10 items-center rounded-md border border-borda bg-superficie px-4 text-sm font-medium hover:bg-fundo">
              Mover peças
            </Link>
          </Cartao>
        </div>
      </div>
    </>
  );
}
