import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { acaoRemoverAnexo, acaoSituacaoConsignatario } from "@/app/acoes/consignatarios";
import { FormularioAcao } from "@/componentes/formulario-acao";
import { Aviso, Botao, Cartao, Etiqueta } from "@/componentes/ui";
import { bdAplicacao } from "@/servidor/bd/conexao";
import { formatarCpf } from "@/servidor/cpf";
import { ErroNaoEncontrado, ErroValidacao } from "@/servidor/erros";
import { formatarPonto } from "@/servidor/locais-mudanca";
import { temPermissao } from "@/servidor/permissoes";
import { obterConsignatario } from "@/servidor/servicos/consignatarios";
import { MENSAGENS_ANEXO, formatarTamanhoArquivo } from "@/web/consignatarios";
import { formatarDataHora } from "@/web/formatacao";
import { exigirAcessoRota } from "@/web/sessao";

export const metadata: Metadata = { title: "Consignatário" };

const ROTULO_TIPO: Record<string, string> = {
  "application/pdf": "PDF",
  "image/jpeg": "JPG",
  "image/png": "PNG",
};

function Dado({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-texto-suave">{rotulo}</dt>
      <dd className="text-sm break-words">{children}</dd>
    </div>
  );
}

export default async function PaginaConsignatario({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const ator = await exigirAcessoRota(`/consignatarios/${id}`);
  const parametros = await searchParams;
  let dados;
  try {
    dados = await obterConsignatario(bdAplicacao(), ator, id);
  } catch (e) {
    if (e instanceof ErroNaoEncontrado || e instanceof ErroValidacao) notFound();
    throw e;
  }
  const { pessoa: p, pecas, anexos } = dados;
  const codigoAnexo = typeof parametros.anexo === "string" ? parametros.anexo : "";
  const mensagemAnexo = Object.hasOwn(MENSAGENS_ANEXO, codigoAnexo)
    ? MENSAGENS_ANEXO[codigoAnexo as keyof typeof MENSAGENS_ANEXO]
    : null;
  const faltas = [
    !p.cpf && "CPF",
    !p.telefone && "telefone",
    !p.endereco && "endereço",
    anexos.length === 0 && "contrato",
  ].filter((f): f is string => Boolean(f));

  return (
    <div className="space-y-4">
      {parametros.cadastrado === "1" ? <Aviso tipo="sucesso">Consignatário cadastrado.</Aviso> : null}
      <div>
        <Link href="/consignatarios" className="text-sm text-primaria hover:underline">← Consignatários</Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight break-words">{p.nome}</h1>
        <div className="mt-2 flex flex-wrap gap-2">
          <Etiqueta ativo={p.ativo}>{p.ativo ? "Ativo" : "Inativo"}</Etiqueta>
        </div>
      </div>

      {faltas.length > 0 ? (
        <Aviso tipo="alerta">Cadastro incompleto: falta {faltas.join(", ").replace(/, ([^,]*)$/, " e $1")}.</Aviso>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <Cartao className="lg:col-span-2">
          <h2 className="mb-3 font-semibold">Dados</h2>
          <dl className="grid gap-3 sm:grid-cols-2">
            <Dado rotulo="CPF">{p.cpf ? formatarCpf(p.cpf) : "—"}</Dado>
            <Dado rotulo="Telefone">{p.telefone ?? "—"}</Dado>
            <Dado rotulo="Endereço">{p.endereco ?? "—"}</Dado>
            <Dado rotulo="Observação">{p.observacao ?? "—"}</Dado>
          </dl>
        </Cartao>
        <Cartao className="flex flex-col gap-2">
          <Link href={`/consignatarios/${p.id}/editar`} className="inline-flex min-h-10 items-center justify-center rounded-md border border-borda bg-superficie px-4 text-sm font-medium hover:bg-fundo">
            Editar dados
          </Link>
          <FormularioAcao
            acao={acaoSituacaoConsignatario}
            rotuloBotao={p.ativo ? "Inativar" : "Reativar"}
            varianteBotao={p.ativo ? "perigo" : "secundario"}
            confirmar={p.ativo ? "Inativar este consignatário? Ele deixa de aparecer na escolha do produto." : undefined}
            className="[&_button[type=submit]]:w-full"
          >
            <input type="hidden" name="id" value={p.id} />
            <input type="hidden" name="ativo" value={p.ativo ? "false" : "true"} />
          </FormularioAcao>
        </Cartao>
      </div>

      <Cartao>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Peças consignadas no momento</h2>
          {/* RN-137: atalho para devolver as peças, com a pessoa já escolhida como origem. */}
          {pecas.length > 0 && temPermissao(ator.perfil, "locais.gerenciar") ? (
            <Link
              href={`/produtos/mover?origem=${encodeURIComponent(formatarPonto({ tipo: "pessoa", consignatarioId: p.id }))}`}
              className="inline-flex min-h-10 items-center rounded-md border border-borda bg-superficie px-4 text-sm font-medium hover:bg-fundo"
            >
              Devolver peças
            </Link>
          ) : null}
        </div>
        {pecas.length === 0 ? (
          <p className="text-sm text-texto-suave">Nenhuma peça consignada com saldo.</p>
        ) : (
          <ul className="divide-y divide-borda">
            {pecas.map((peca) => (
              <li key={peca.id} className="py-2 text-sm">
                <Link href={`/produtos/${peca.id}`} className="hover:underline">
                  <span className="mr-2 font-mono">{peca.codigo}</span>
                  {peca.descricao}
                </Link>
                {peca.saldo > 1 ? <span className="ml-2 text-texto-suave">({peca.saldo} unidades)</span> : null}
              </li>
            ))}
          </ul>
        )}
      </Cartao>

      <Cartao>
        <h2 className="mb-1 font-semibold">Contrato e outros anexos</h2>
        <p className="mb-3 text-xs text-texto-suave">PDF, JPG ou PNG, até 10 MB cada.</p>
        {mensagemAnexo ? (
          <Aviso tipo={mensagemAnexo.tipo} className="mb-3">{mensagemAnexo.texto}</Aviso>
        ) : null}
        {anexos.length === 0 ? (
          <p className="mb-3 text-sm text-texto-suave">Nenhum anexo.</p>
        ) : (
          <ul className="mb-3 divide-y divide-borda">
            {anexos.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <div className="min-w-0">
                  <p className="font-medium break-all">{a.nomeArquivo}</p>
                  <p className="text-xs text-texto-suave">
                    {ROTULO_TIPO[a.tipo]} · {formatarTamanhoArquivo(a.tamanhoBytes)} · enviado em {formatarDataHora(a.enviadoEm)} por {a.enviadoPor}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <a href={`/consignatarios/${p.id}/anexos/${a.id}`} target="_blank" rel="noopener" className="inline-flex min-h-10 items-center rounded-md border border-borda px-3 text-sm hover:bg-fundo">
                    Abrir
                  </a>
                  <a href={`/consignatarios/${p.id}/anexos/${a.id}?baixar=1`} className="inline-flex min-h-10 items-center rounded-md border border-borda px-3 text-sm hover:bg-fundo">
                    Baixar
                  </a>
                  <FormularioAcao
                    acao={acaoRemoverAnexo}
                    rotuloBotao="Remover"
                    varianteBotao="perigo"
                    confirmar={`Remover o anexo "${a.nomeArquivo}"? O arquivo é apagado e não pode ser recuperado.`}
                    className="space-y-1"
                  >
                    <input type="hidden" name="consignatarioId" value={p.id} />
                    <input type="hidden" name="anexoId" value={a.id} />
                  </FormularioAcao>
                </div>
              </li>
            ))}
          </ul>
        )}
        <form
          method="post"
          action={`/consignatarios/${p.id}/anexos`}
          encType="multipart/form-data"
          className="flex flex-wrap items-end gap-3"
        >
          <div className="min-w-0 flex-1">
            <label htmlFor="arquivo" className="mb-1 block text-sm font-medium">Novo anexo</label>
            <input
              id="arquivo"
              name="arquivo"
              type="file"
              required
              accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
              className="block w-full min-w-0 text-sm file:mr-3 file:min-h-10 file:rounded-md file:border file:border-borda file:bg-superficie file:px-3 file:text-sm"
            />
          </div>
          <Botao type="submit" variante="secundario">Enviar anexo</Botao>
        </form>
      </Cartao>
    </div>
  );
}
