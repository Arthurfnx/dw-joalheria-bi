// Relatórios (RN-138 a RN-143): vendas por período e produtos parados, lidos
// direto do banco do sistema, só leitura. Valores em reais saem do banco como
// texto, já somados, e nunca passam por ponto flutuante. Nenhuma consulta lê
// custo (valor_aquisicao, valor_compra).

import { sql, type RawBuilder } from "kysely";
import type { Bd } from "../bd/conexao";
import { exigirPermissao, type Ator } from "../permissoes";
import type { Duracao, OpcoesRelatorios } from "@/web/relatorios";

export const PECAS_POR_PAGINA = 50;

/** Hoje no fuso de São Paulo, ou a data fixada (AAAA-MM-DD) pelos testes. */
const hojeSql = (hoje: string | null) => sql`coalesce(${hoje}::date, (now() at time zone 'America/Sao_Paulo')::date)`;

export async function opcoesRelatorios(bd: Bd, ator: Ator): Promise<OpcoesRelatorios> {
  exigirPermissao(ator, "relatorios.ver");
  const [materiais, tipos] = await Promise.all([
    bd.selectFrom("app.material").select(["id", "nome"]).orderBy("nome").execute(),
    bd.selectFrom("app.categoria").select(["id", "nome"]).orderBy("nome").execute(),
  ]);
  return { materiais, tipos };
}

// ---------------------------------------------------------------------------
// Vendas por período

export interface FiltrosVendas {
  materialId: string | null;
  tipoId: string | null;
  ano: number | null;
  /** Só com ano. */
  mes: number | null;
}

export interface VendasDoPeriodo {
  /** AAAA, AAAA-MM ou AAAA-MM-DD, conforme o nível. */
  periodo: string;
  pecas: number;
  receita: string;
}

export interface VendasPorPeriodo {
  nivel: "ano" | "mes" | "dia";
  periodos: VendasDoPeriodo[];
  total: { pecas: number; receita: string };
}

/**
 * RN-139 e RN-140: vendas confirmadas do sistema (pela data da venda) e
 * histórico da planilha, somados por ano; dentro de um ano, por mês; dentro de
 * um mês, por dia, com todos os dias do mês (zero onde não houve venda). Nos
 * níveis de ano e de mês aparecem só os períodos com venda.
 *
 * Receita = Σ quantidade × preço praticado (`valor_item`). Cada linha do
 * histórico é uma peça (RN-90); o valor simbólico e o vazio contam só nas peças.
 */
export async function vendasPorPeriodo(bd: Bd, ator: Ator, f: FiltrosVendas): Promise<VendasPorPeriodo> {
  exigirPermissao(ator, "relatorios.ver");
  const mes = f.ano === null ? null : f.mes;
  const nivel = f.ano === null ? "ano" : mes === null ? "mes" : "dia";
  const unidade = nivel === "ano" ? "year" : nivel === "mes" ? "month" : "day";
  const formato = nivel === "ano" ? "YYYY" : nivel === "mes" ? "YYYY-MM" : "YYYY-MM-DD";

  const { rows } = await sql<VendasDoPeriodo & { total: boolean }>`
    with limites as (
      -- Ano e mês viram intervalo de datas, para a comparação usar a coluna como está.
      select make_date(${f.ano}::int, coalesce(${mes}::int, 1), 1) as inicio,
             make_date(${f.ano}::int, coalesce(${mes}::int, 1), 1)
               + case when ${mes}::int is null then interval '1 year' else interval '1 month' end as fim
    ),
    vendas as (
      select v.data_venda, vi.quantidade as pecas, vi.valor_item as receita, vi.produto_id
        from app.venda v
        join app.venda_item vi on vi.venda_id = v.id
       where v.situacao = 'CONFIRMADA'
      union all
      select h.data_venda, 1, case when h.simbolico then null else h.valor_venda end, h.produto_id
        from app.venda_historica h
    ),
    filtradas as (
      select date_trunc(${unidade}::text, x.data_venda::timestamp)::date as periodo, x.pecas, x.receita
        from vendas x
        join app.produto p on p.id = x.produto_id
        cross join limites l
       where (${f.materialId}::bigint is null or p.material_id = ${f.materialId}::bigint)
         and (${f.tipoId}::bigint is null or p.categoria_id = ${f.tipoId}::bigint)
         and (${f.ano}::int is null or (x.data_venda >= l.inicio and x.data_venda < l.fim))
    ),
    agrupadas as (
      select periodo, sum(pecas)::int as pecas, coalesce(sum(receita), 0) as receita
        from filtradas
       group by periodo
    ),
    periodos as (
      ${
        nivel === "dia"
          ? sql`select d::date as periodo, coalesce(a.pecas, 0) as pecas, coalesce(a.receita, 0) as receita
                  from limites l
                  cross join generate_series(l.inicio, l.fim - interval '1 day', interval '1 day') d
                  left join agrupadas a on a.periodo = d::date`
          : sql`select periodo, pecas, receita from agrupadas`
      }
    )
    select false as total, to_char(periodo, ${formato}) as periodo, pecas,
           receita::numeric(14,2)::text as receita
      from periodos
    union all
    select true, null, coalesce(sum(pecas), 0)::int, coalesce(sum(receita), 0)::numeric(14,2)::text
      from periodos
    order by total, periodo
  `.execute(bd);

  const total = rows.find((r) => r.total)!;
  return {
    nivel,
    periodos: rows.filter((r) => !r.total).map(({ periodo, pecas, receita }) => ({ periodo, pecas, receita })),
    total: { pecas: total.pecas, receita: total.receita },
  };
}

// ---------------------------------------------------------------------------
// Produtos parados

export interface FiltrosParados {
  materialId: string | null;
  tipoId: string | null;
  /** RN-141: a partir de quantos dias a peça conta como parada na tabela. */
  limiteDias: number;
  pagina: number;
}

export interface TempoParado extends Duracao {
  /** Para ordenar e comparar. */
  totalDias: number;
}

export interface GrupoParado {
  material: string;
  tipo: string;
  emEstoque: number;
  parados: number;
  /** Com uma casa decimal ("5.0"). */
  percentual: string;
  maisAntiga: TempoParado;
  media: TempoParado;
}

export interface PecaParada {
  id: string;
  codigo: string;
  descricao: string;
  material: string;
  tipo: string;
  local: string | null;
  /** Nome de quem está com a peça, quando o local é Consignado (RN-123). */
  consignatarioNome: string | null;
  saldo: number;
  /** AAAA-MM-DD, no fuso de São Paulo. */
  dataEntrada: string;
  tempo: TempoParado;
}

export interface ProdutosParados {
  hoje: string;
  grupos: GrupoParado[];
  /** `null` sem peças em estoque. */
  total: Omit<GrupoParado, "material" | "tipo"> | null;
  pecas: { linhas: PecaParada[]; total: number; pagina: number; paginas: number };
}

/**
 * Peças em estoque (produto ativo, saldo > 0) com a data de entrada no sistema
 * (`criado_em` no fuso de São Paulo) e o tempo parado até hoje, em dias.
 * Os parâmetros $1 e $2 são o material e o tipo; `null` desliga o filtro.
 */
function emEstoque(f: FiltrosParados, hoje: string | null) {
  return sql`
    em_estoque as (
      select p.id, p.codigo, p.descricao, p.local_estoque, p.consignatario_id,
             p.material_id, p.categoria_id, s.quantidade as saldo,
             (p.criado_em at time zone 'America/Sao_Paulo')::date as entrada,
             ${hojeSql(hoje)} as hoje,
             -- Um relógio adiantado não pode gerar tempo negativo.
             greatest(${hojeSql(hoje)} - (p.criado_em at time zone 'America/Sao_Paulo')::date, 0) as dias
        from app.produto p
        join app.saldo_estoque s on s.produto_id = p.id
       where p.ativo and s.quantidade > 0
         and (${f.materialId}::bigint is null or p.material_id = ${f.materialId}::bigint)
         and (${f.tipoId}::bigint is null or p.categoria_id = ${f.tipoId}::bigint)
    )`;
}

/**
 * Anos, meses e dias de um total de dias contados até hoje, pela diferença de
 * calendário do PostgreSQL (`age`), não por divisão por 30 ou 365.
 */
function duracao(hoje: RawBuilder<unknown>, desde: RawBuilder<unknown>, dias: RawBuilder<unknown>) {
  // Entre timestamps sem fuso, para a diferença nunca ganhar horas por causa de fuso ou horário de verão.
  const idade = sql`age((${hoje})::timestamp, (${desde})::timestamp)`;
  return sql`json_build_object(
    'anos', extract(year from ${idade})::int,
    'meses', extract(month from ${idade})::int,
    'dias', extract(day from ${idade})::int,
    'totalDias', ${dias})`;
}

/**
 * RN-141 a RN-143: tabela por material e tipo de peça e lista paginada das
 * peças, das paradas há mais tempo para as mais recentes. `hoje` (AAAA-MM-DD)
 * fixa a data de referência; sem ele, vale a data atual em São Paulo.
 */
export async function produtosParados(
  bd: Bd,
  ator: Ator,
  f: FiltrosParados,
  hoje: string | null = null,
): Promise<ProdutosParados> {
  exigirPermissao(ator, "relatorios.ver");
  const base = emEstoque(f, hoje);
  const h = hojeSql(hoje);
  // Média ponderada pelo saldo, arredondada para dias inteiros.
  const media = sql`round(sum(saldo * dias)::numeric / sum(saldo))::int`;

  const colunas = sql`
    sum(saldo)::int as "emEstoque",
    coalesce(sum(saldo) filter (where dias >= ${f.limiteDias}::int), 0)::int as parados,
    round(coalesce(sum(saldo) filter (where dias >= ${f.limiteDias}::int), 0) * 100.0 / sum(saldo), 1)::text as percentual,
    ${duracao(h, sql`${h} - max(dias)`, sql`max(dias)`)} as "maisAntiga",
    ${duracao(h, sql`${h} - ${media}`, media)} as media`;

  const [grupos, totais] = await Promise.all([
    sql<GrupoParado>`
      with ${base}
      select m.nome as material, c.nome as tipo, ${colunas}
        from em_estoque e
        join app.material m on m.id = e.material_id
        join app.categoria c on c.id = e.categoria_id
       group by m.id, m.nome, c.id, c.nome
       -- A ordem usa a razão exata, não o percentual arredondado.
       order by coalesce(sum(saldo) filter (where dias >= ${f.limiteDias}::int), 0)::numeric / sum(saldo) desc,
                parados desc, m.nome, c.nome
    `.execute(bd),
    sql<Omit<GrupoParado, "material" | "tipo"> & { hoje: string; linhas: number }>`
      with ${base}
      select to_char(${h}, 'YYYY-MM-DD') as hoje, count(*)::int as linhas, ${colunas}
        from em_estoque
    `.execute(bd),
  ]);

  const t = totais.rows[0];
  const totalPecas = t.linhas;
  const paginas = Math.max(1, Math.ceil(totalPecas / PECAS_POR_PAGINA));
  const pagina = Math.min(Math.max(1, f.pagina), paginas);

  const { rows: linhas } = await sql<PecaParada>`
    with ${base}
    select e.id, e.codigo, e.descricao, m.nome as material, c.nome as tipo,
           e.local_estoque as local,
           pc.nome as "consignatarioNome",
           e.saldo, to_char(e.entrada, 'YYYY-MM-DD') as "dataEntrada",
           ${duracao(sql`e.hoje`, sql`e.entrada`, sql`e.dias`)} as tempo
      from em_estoque e
      join app.material m on m.id = e.material_id
      join app.categoria c on c.id = e.categoria_id
      left join app.consignatario pc on pc.id = e.consignatario_id
     order by e.dias desc, e.codigo
     limit ${PECAS_POR_PAGINA} offset ${(pagina - 1) * PECAS_POR_PAGINA}
  `.execute(bd);

  return {
    hoje: t.hoje,
    grupos: grupos.rows,
    total:
      totalPecas === 0
        ? null
        : { emEstoque: t.emEstoque, parados: t.parados, percentual: t.percentual, maisAntiga: t.maisAntiga, media: t.media },
    pecas: { linhas, total: totalPecas, pagina, paginas },
  };
}
