// Seções da tela Relatórios: vendas por período (RN-139, RN-140) e produtos
// parados (RN-141 a RN-143). Componentes de servidor; só os gráficos (que medem
// a largura da tela) rodam no navegador. Cada formulário leva, em campos
// ocultos, o estado da outra seção, para que filtrar uma não desfaça a outra.

import type { ReactNode } from "react";
import { Botao, Cartao, cn, GrupoCampo, Selecao } from "@/componentes/ui";
import { GraficoBarras, GraficoTempo } from "@/componentes/graficos";
import { PECAS_POR_PAGINA, type ProdutosParados, type VendasPorPeriodo } from "@/servidor/servicos/relatorios";
import {
  formatarDuracao,
  formatarPercentualTexto,
  LIMITE_PARADA_PADRAO,
  LIMITES_PARADA,
  nomeMes,
  nomeMesCurto,
  PARAMETROS_URL as P,
  trilhaVendas,
  urlDescer,
  urlLimpar,
  urlPagina,
  type EstadoRelatorios,
  type NivelTrilha,
  type OpcoesRelatorios,
} from "@/web/relatorios";
import { formatarData, formatarReais } from "@/web/formatacao";
import { descreverSerie, formatarPecas, type SerieGrafico } from "@/web/indicadores";

const INTEIRO = new Intl.NumberFormat("pt-BR");

function Trilha({ niveis }: { niveis: NivelTrilha[] }) {
  return (
    <nav aria-label="Trilha do período" className="text-sm">
      <ol className="flex flex-wrap items-center gap-x-1 gap-y-1">
        {niveis.map((n, i) => (
          <li key={`${i}-${n.rotulo}`} className="flex items-center gap-1">
            {i > 0 ? <span aria-hidden="true" className="text-texto-suave">›</span> : null}
            {n.href ? (
              <a
                href={n.href}
                className="inline-flex min-h-8 items-center rounded px-1 text-primaria underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primaria"
              >
                {n.rotulo}
              </a>
            ) : (
              <span aria-current="page" className="px-1 font-medium">
                {n.rotulo}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** Tabela que rola dentro do próprio contêiner, sem alargar a página a 360 px. */
function Tabela({
  legenda,
  cabecalho,
  colunasTexto = 1,
  rodape,
  children,
}: {
  legenda: string;
  cabecalho: string[];
  /** Quantas colunas iniciais são texto (alinhadas à esquerda); as demais são números. */
  colunasTexto?: number;
  rodape?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="max-h-[32rem] overflow-auto rounded-md border border-borda">
      <table className="w-full min-w-max text-sm [&_td]:px-2 [&_td]:py-1.5 [&_th]:px-2 [&_th]:py-1.5">
        <caption className="sr-only">{legenda}</caption>
        <thead className="sticky top-0 bg-fundo text-left text-xs text-texto-suave">
          <tr>
            {cabecalho.map((c, i) => (
              <th key={c} scope="col" className={cn("font-medium", i >= colunasTexto && "text-right")}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-borda">{children}</tbody>
        {rodape ? <tfoot className="border-t-2 border-borda font-semibold">{rodape}</tfoot> : null}
      </table>
    </div>
  );
}

function Subtitulo({ children }: { children: ReactNode }) {
  return <h3 className="mb-2 text-sm font-medium">{children}</h3>;
}

function Oculto({ nome, valor }: { nome: string; valor: string | number | null }) {
  return valor === null ? null : <input type="hidden" name={nome} value={valor} />;
}

function OpcoesSelecao({ lista }: { lista: { id: string; nome: string }[] }) {
  return (
    <>
      <option value="">Todos</option>
      {lista.map((o) => (
        <option key={o.id} value={o.id}>
          {o.nome}
        </option>
      ))}
    </>
  );
}

function AcoesFormulario({ limpar }: { limpar: string }) {
  return (
    <div className="flex items-center gap-3">
      <Botao type="submit">Aplicar</Botao>
      <a href={limpar} className="text-sm text-primaria underline-offset-2 hover:underline">
        Limpar
      </a>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Vendas por período

interface LinhaPeriodo {
  chave: string;
  /** Rótulo do eixo do gráfico ("mar", "7"). */
  curto: string;
  /** Rótulo da tabela ("Março", "07/03/2025"). */
  nome: string;
  /** Rótulo completo, para a dica e os leitores de tela. */
  longo: string;
  pecas: number;
  receita: string;
  href?: string;
}

function linhasDoNivel(dados: VendasPorPeriodo, estado: EstadoRelatorios): LinhaPeriodo[] {
  return dados.periodos.map(({ periodo, pecas, receita }) => {
    const [a, m, d] = periodo.split("-").map(Number);
    const base = { chave: periodo, pecas, receita };
    if (dados.nivel === "ano") {
      return { ...base, curto: periodo, nome: periodo, longo: periodo, href: urlDescer(estado, { ano: a }) };
    }
    if (dados.nivel === "mes") {
      const nome = nomeMes(m);
      return { ...base, curto: nomeMesCurto(m), nome, longo: `${nome} de ${a}`, href: urlDescer(estado, { ano: a, mes: m }) };
    }
    return { ...base, curto: String(d), nome: formatarData(periodo), longo: formatarData(periodo) };
  });
}

export function SecaoVendas({
  dados,
  estado,
  opcoes,
}: {
  dados: VendasPorPeriodo;
  estado: EstadoRelatorios;
  opcoes: OpcoesRelatorios;
}) {
  const linhas = linhasDoNivel(dados, estado);
  const v = estado.vendas;
  const onde =
    dados.nivel === "ano" ? "por ano" : dados.nivel === "mes" ? `por mês em ${v.ano}` : `por dia em ${nomeMes(v.mes!).toLowerCase()} de ${v.ano}`;
  const totalReceita = formatarReais(dados.total.receita);
  const totalPecas = formatarPecas(dados.total.pecas);
  const comLink = (l: LinhaPeriodo) => (l.href ? { href: l.href, rotuloLink: `Ver ${l.longo}` } : {});
  const serieReceita: SerieGrafico = {
    unidade: "VALOR",
    pontos: linhas.map((l) => ({
      rotulo: l.curto,
      rotuloLongo: l.longo,
      valor: Number(l.receita),
      texto: formatarReais(l.receita),
      ...comLink(l),
    })),
  };
  const seriePecas: SerieGrafico = {
    unidade: "PECAS",
    pontos: linhas.map((l, i) => ({ ...serieReceita.pontos[i], valor: l.pecas, texto: formatarPecas(l.pecas) })),
  };
  const semVendas = dados.total.pecas === 0;
  // Nos dias, a descrição padrão falaria em "meses"; a do nível de dias é própria.
  const descrever = (s: SerieGrafico, total: string) =>
    dados.nivel === "dia"
      ? `${s.pontos.length} dias, de ${s.pontos[0]?.rotuloLongo} a ${s.pontos.at(-1)?.rotuloLongo}. Total: ${total}.`
      : descreverSerie(s, "itens", total);

  return (
    <section id="vendas" aria-labelledby="titulo-vendas" className="scroll-mt-4">
      <Cartao className="min-w-0 space-y-5">
        <div>
          <h2 id="titulo-vendas" className="text-xl font-semibold tracking-tight">
            Vendas por período
          </h2>
          <p className="mt-1 text-xs text-texto-suave">
            Vendas confirmadas do sistema e vendas históricas das planilhas, pela data da venda. Canceladas não entram.
            Receita (R$) = soma de quantidade × preço praticado; vendas da planilha com valor simbólico (R$ 0,01) ou sem
            valor contam só nas peças. Peças e reais ficam em gráficos separados.
          </p>
        </div>

        <form method="get" action="/relatorios#vendas" className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <GrupoCampo rotulo="Material" htmlFor="vendas-material">
            <Selecao id="vendas-material" name={P.material} defaultValue={v.materialId ?? ""}>
              <OpcoesSelecao lista={opcoes.materiais} />
            </Selecao>
          </GrupoCampo>
          <GrupoCampo rotulo="Tipo de peça" htmlFor="vendas-tipo">
            <Selecao id="vendas-tipo" name={P.tipo} defaultValue={v.tipoId ?? ""}>
              <OpcoesSelecao lista={opcoes.tipos} />
            </Selecao>
          </GrupoCampo>
          <Oculto nome={P.ano} valor={v.ano} />
          <Oculto nome={P.mes} valor={v.mes} />
          <CamposParados estado={estado} />
          <AcoesFormulario limpar={urlLimpar(estado, "vendas")} />
        </form>

        <div className="space-y-1">
          <Trilha niveis={trilhaVendas(estado)} />
          {dados.nivel !== "dia" ? (
            <p className="text-xs text-texto-suave">Clique em uma barra ou em um período para descer um nível; use a trilha para voltar.</p>
          ) : null}
        </div>

        {semVendas && dados.nivel !== "dia" ? (
          <p className="text-sm text-texto-suave">Sem vendas para os filtros escolhidos.</p>
        ) : (
          <>
            <div className="grid gap-5 lg:grid-cols-2">
              <div className="min-w-0">
                <Subtitulo>Receita {onde} (R$)</Subtitulo>
                {dados.nivel === "dia" ? (
                  <GraficoTempo tipo="colunas" serie={serieReceita} titulo={`Receita ${onde}`} descricao={descrever(serieReceita, totalReceita)} />
                ) : (
                  <GraficoBarras ordenar={false} serie={serieReceita} titulo={`Receita ${onde}`} descricao={descrever(serieReceita, totalReceita)} />
                )}
              </div>
              <div className="min-w-0">
                <Subtitulo>Peças vendidas {onde}</Subtitulo>
                {dados.nivel === "dia" ? (
                  <GraficoTempo tipo="colunas" serie={seriePecas} titulo={`Peças vendidas ${onde}`} descricao={descrever(seriePecas, totalPecas)} />
                ) : (
                  <GraficoBarras ordenar={false} serie={seriePecas} titulo={`Peças vendidas ${onde}`} descricao={descrever(seriePecas, totalPecas)} />
                )}
              </div>
            </div>
            <Tabela
              legenda={`Peças vendidas e receita ${onde}`}
              cabecalho={[dados.nivel === "ano" ? "Ano" : dados.nivel === "mes" ? "Mês" : "Dia", "Peças vendidas", "Receita"]}
              rodape={
                <tr>
                  <th scope="row" className="text-left">
                    Total
                  </th>
                  <td className="text-right">{INTEIRO.format(dados.total.pecas)}</td>
                  <td className="text-right">{totalReceita}</td>
                </tr>
              }
            >
              {linhas.map((l) => (
                <tr key={l.chave} className={dados.nivel === "dia" && l.pecas === 0 ? "text-texto-suave" : undefined}>
                  <th scope="row" className="text-left font-medium">
                    {l.href ? (
                      <a href={l.href} className="text-primaria underline underline-offset-2">
                        {l.nome}
                      </a>
                    ) : (
                      l.nome
                    )}
                  </th>
                  <td className="text-right">{INTEIRO.format(l.pecas)}</td>
                  <td className="text-right">{formatarReais(l.receita)}</td>
                </tr>
              ))}
            </Tabela>
          </>
        )}
      </Cartao>
    </section>
  );
}

/** Estado da seção de parados, levado pelo formulário de vendas. */
function CamposParados({ estado }: { estado: EstadoRelatorios }) {
  const p = estado.parados;
  return (
    <>
      <Oculto nome={P.materialParado} valor={p.materialId} />
      <Oculto nome={P.tipoParado} valor={p.tipoId} />
      <Oculto nome={P.parada} valor={p.limiteDias === LIMITE_PARADA_PADRAO ? null : p.limiteDias} />
      <Oculto nome={P.pagina} valor={p.pagina > 1 ? p.pagina : null} />
    </>
  );
}

/** Estado da seção de vendas, levado pelo formulário de parados. */
function CamposVendas({ estado }: { estado: EstadoRelatorios }) {
  const v = estado.vendas;
  return (
    <>
      <Oculto nome={P.material} valor={v.materialId} />
      <Oculto nome={P.tipo} valor={v.tipoId} />
      <Oculto nome={P.ano} valor={v.ano} />
      <Oculto nome={P.mes} valor={v.ano === null ? null : v.mes} />
    </>
  );
}

// ---------------------------------------------------------------------------
// Produtos parados

function Paginacao({ estado, pagina, paginas }: { estado: EstadoRelatorios; pagina: number; paginas: number }) {
  if (paginas <= 1) return null;
  const link = "inline-flex min-h-10 items-center rounded-md border border-borda px-3 text-sm text-primaria hover:bg-fundo";
  return (
    <nav aria-label="Páginas da lista" className="flex flex-wrap items-center gap-3">
      {pagina > 1 ? (
        <a href={urlPagina(estado, pagina - 1)} className={link}>
          ‹ Anterior
        </a>
      ) : null}
      <span className="text-sm text-texto-suave">
        Página {pagina} de {paginas}
      </span>
      {pagina < paginas ? (
        <a href={urlPagina(estado, pagina + 1)} className={link}>
          Próxima ›
        </a>
      ) : null}
    </nav>
  );
}

export function SecaoParados({
  dados,
  estado,
  opcoes,
}: {
  dados: ProdutosParados;
  estado: EstadoRelatorios;
  opcoes: OpcoesRelatorios;
}) {
  const p = estado.parados;
  const { pecas } = dados;
  const primeira = (pecas.pagina - 1) * PECAS_POR_PAGINA + 1;
  const ultima = primeira + pecas.linhas.length - 1;

  return (
    <section id="parados" aria-labelledby="titulo-parados" className="scroll-mt-4">
      <Cartao className="min-w-0 space-y-5">
        <div>
          <h2 id="titulo-parados" className="text-xl font-semibold tracking-tight">
            Produtos parados
          </h2>
          <p className="mt-1 text-xs text-texto-suave">
            Tempo parado = hoje ({formatarData(dados.hoje)}) − data de entrada no sistema, em anos, meses e dias, só para
            produtos ativos com saldo. A data de entrada é a do cadastro da peça; nas peças importadas das planilhas, a
            da importação.
          </p>
        </div>

        <form
          method="get"
          action="/relatorios#parados"
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_auto] lg:items-end"
        >
          <GrupoCampo rotulo="Material" htmlFor="parados-material">
            <Selecao id="parados-material" name={P.materialParado} defaultValue={p.materialId ?? ""}>
              <OpcoesSelecao lista={opcoes.materiais} />
            </Selecao>
          </GrupoCampo>
          <GrupoCampo rotulo="Tipo de peça" htmlFor="parados-tipo">
            <Selecao id="parados-tipo" name={P.tipoParado} defaultValue={p.tipoId ?? ""}>
              <OpcoesSelecao lista={opcoes.tipos} />
            </Selecao>
          </GrupoCampo>
          <GrupoCampo rotulo="Parada há pelo menos" htmlFor="parados-limite">
            <Selecao id="parados-limite" name={P.parada} defaultValue={String(p.limiteDias)}>
              {LIMITES_PARADA.map((d) => (
                <option key={d} value={d}>
                  {d} dias
                </option>
              ))}
            </Selecao>
          </GrupoCampo>
          <CamposVendas estado={estado} />
          <AcoesFormulario limpar={urlLimpar(estado, "parados")} />
        </form>

        {dados.total === null ? (
          <p className="text-sm text-texto-suave">Nenhuma peça em estoque para os filtros escolhidos.</p>
        ) : (
          <>
            <div>
              <Subtitulo>Por material e tipo de peça (parada há pelo menos {p.limiteDias} dias)</Subtitulo>
              <Tabela
                legenda={`Peças paradas há pelo menos ${p.limiteDias} dias, por material e tipo de peça, maior percentual primeiro`}
                cabecalho={[
                  "Material",
                  "Tipo de peça",
                  "Peças em estoque",
                  "Peças paradas",
                  "% parada (sem giro)",
                  "Parada há mais tempo",
                  "Tempo médio parado",
                ]}
                colunasTexto={2}
                rodape={
                  <tr>
                    <th scope="row" colSpan={2} className="text-left">
                      Total
                    </th>
                    <td className="text-right">{INTEIRO.format(dados.total.emEstoque)}</td>
                    <td className="text-right">{INTEIRO.format(dados.total.parados)}</td>
                    <td className="text-right">{formatarPercentualTexto(dados.total.percentual)}</td>
                    <td className="text-right">{formatarDuracao(dados.total.maisAntiga, "0 dias")}</td>
                    <td className="text-right">{formatarDuracao(dados.total.media, "0 dias")}</td>
                  </tr>
                }
              >
                {dados.grupos.map((g) => (
                  <tr key={`${g.material}|${g.tipo}`}>
                    <td>{g.material}</td>
                    <td>{g.tipo}</td>
                    <td className="text-right">{INTEIRO.format(g.emEstoque)}</td>
                    <td className="text-right">{INTEIRO.format(g.parados)}</td>
                    <td className="text-right">{formatarPercentualTexto(g.percentual)}</td>
                    <td className="text-right">{formatarDuracao(g.maisAntiga, "0 dias")}</td>
                    <td className="text-right">{formatarDuracao(g.media, "0 dias")}</td>
                  </tr>
                ))}
              </Tabela>
              <p className="mt-2 text-xs text-texto-suave">
                A % compara as peças paradas com o estoque do mesmo tipo: 5 paradas em 100 anéis giram melhor que 4
                paradas em 5 colares.
              </p>
            </div>

            <div className="space-y-3">
              <Subtitulo>Peças em estoque, das paradas há mais tempo para as mais recentes</Subtitulo>
              <p className="text-sm text-texto-suave">
                {pecas.total === 1
                  ? "1 produto em estoque."
                  : `Mostrando ${INTEIRO.format(primeira)} a ${INTEIRO.format(ultima)} de ${INTEIRO.format(pecas.total)} produtos em estoque.`}
              </p>
              <Tabela
                legenda="Peças em estoque, das paradas há mais tempo para as mais recentes"
                cabecalho={["Código", "Descrição", "Material", "Tipo de peça", "Local", "Saldo", "Data de entrada", "Tempo parado"]}
                colunasTexto={5}
              >
                {pecas.linhas.map((l) => (
                  <tr key={l.id}>
                    <td>
                      <a href={`/produtos/${l.id}`} className="text-primaria underline underline-offset-2">
                        {l.codigo}
                      </a>
                    </td>
                    <td className="max-w-[16rem] truncate" title={l.descricao}>
                      {l.descricao}
                    </td>
                    <td>{l.material}</td>
                    <td>{l.tipo}</td>
                    <td>{l.consignatarioNome ? `${l.local} – ${l.consignatarioNome}` : (l.local ?? "—")}</td>
                    <td className="text-right">{INTEIRO.format(l.saldo)}</td>
                    <td className="text-right">{formatarData(l.dataEntrada)}</td>
                    <td className="text-right">{formatarDuracao(l.tempo)}</td>
                  </tr>
                ))}
              </Tabela>
              <Paginacao estado={estado} pagina={pecas.pagina} paginas={pecas.paginas} />
            </div>
          </>
        )}
      </Cartao>
    </section>
  );
}
