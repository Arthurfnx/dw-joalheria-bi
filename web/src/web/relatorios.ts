// Estado da tela Relatórios (RN-138 a RN-143), lido da URL, e o que a tela monta
// a partir dele: endereços do drill-down ano › mês › dia, a trilha de volta e a
// formatação da duração em anos, meses e dias. Sem React nem banco, para ser
// testado isoladamente.

export type ParametrosUrl = Record<string, string | string[] | undefined>;

/** RN-141: opções do seletor "Parada há pelo menos", em dias. */
export const LIMITES_PARADA = [30, 60, 90, 180, 365] as const;
export const LIMITE_PARADA_PADRAO = 90;

export interface OpcaoFiltro {
  id: string;
  nome: string;
}

export interface OpcoesRelatorios {
  materiais: OpcaoFiltro[];
  tipos: OpcaoFiltro[];
}

/**
 * Cada seção tem os próprios filtros. `null` = "Todos". Material e tipo são
 * identificadores do cadastro; ano e mês, números.
 */
export interface EstadoRelatorios {
  vendas: { materialId: string | null; tipoId: string | null; ano: number | null; mes: number | null };
  parados: { materialId: string | null; tipoId: string | null; limiteDias: number; pagina: number };
}

export const ESTADO_INICIAL: EstadoRelatorios = {
  vendas: { materialId: null, tipoId: null, ano: null, mes: null },
  parados: { materialId: null, tipoId: null, limiteDias: LIMITE_PARADA_PADRAO, pagina: 1 },
};

/** Nomes dos parâmetros na URL. */
const P = {
  material: "material",
  tipo: "tipo",
  ano: "ano",
  mes: "mes",
  materialParado: "material_parado",
  tipoParado: "tipo_parado",
  parada: "parada_dias",
  pagina: "pagina",
} as const;
export const PARAMETROS_URL = P;

function unico(valor: string | string[] | undefined): string {
  // Seleção única: se a URL repetir o parâmetro, vale o primeiro.
  const v = Array.isArray(valor) ? valor[0] : valor;
  return typeof v === "string" ? v.trim() : "";
}

function idAceito(valor: string, lista: OpcaoFiltro[]): string | null {
  return valor !== "" && lista.some((o) => o.id === valor) ? valor : null;
}

function inteiro(valor: string, minimo: number, maximo: number): number | null {
  if (!/^\d{1,4}$/.test(valor)) return null;
  const n = Number(valor);
  return n >= minimo && n <= maximo ? n : null;
}

/** Lê a URL; o que não for válido (ou não constar do cadastro) volta ao padrão. */
export function lerEstado(parametros: ParametrosUrl, opcoes: OpcoesRelatorios): EstadoRelatorios {
  const ano = inteiro(unico(parametros[P.ano]), 1900, 9999);
  // O mês só existe dentro de um ano: sem ano, a hierarquia volta ao topo.
  const mes = ano === null ? null : inteiro(unico(parametros[P.mes]), 1, 12);
  const limite = inteiro(unico(parametros[P.parada]), 1, 9999);
  return {
    vendas: {
      materialId: idAceito(unico(parametros[P.material]), opcoes.materiais),
      tipoId: idAceito(unico(parametros[P.tipo]), opcoes.tipos),
      ano,
      mes,
    },
    parados: {
      materialId: idAceito(unico(parametros[P.materialParado]), opcoes.materiais),
      tipoId: idAceito(unico(parametros[P.tipoParado]), opcoes.tipos),
      limiteDias: limite !== null && (LIMITES_PARADA as readonly number[]).includes(limite) ? limite : LIMITE_PARADA_PADRAO,
      pagina: inteiro(unico(parametros[P.pagina]), 1, 9999) ?? 1,
    },
  };
}

/**
 * Endereço da tela com o estado dado. Valores padrão somem da URL; a âncora
 * leva de volta à seção em que o usuário clicou.
 */
export function urlRelatorios(e: EstadoRelatorios, ancora?: "vendas" | "parados"): string {
  const q = new URLSearchParams();
  if (e.vendas.materialId) q.set(P.material, e.vendas.materialId);
  if (e.vendas.tipoId) q.set(P.tipo, e.vendas.tipoId);
  if (e.vendas.ano !== null) {
    q.set(P.ano, String(e.vendas.ano));
    if (e.vendas.mes !== null) q.set(P.mes, String(e.vendas.mes));
  }
  if (e.parados.materialId) q.set(P.materialParado, e.parados.materialId);
  if (e.parados.tipoId) q.set(P.tipoParado, e.parados.tipoId);
  if (e.parados.limiteDias !== LIMITE_PARADA_PADRAO) q.set(P.parada, String(e.parados.limiteDias));
  if (e.parados.pagina > 1) q.set(P.pagina, String(e.parados.pagina));
  const texto = q.toString();
  return `/relatorios${texto ? `?${texto}` : ""}${ancora ? `#${ancora}` : ""}`;
}

/** "Limpar" de uma seção: volta os filtros dela ao padrão e mantém os da outra. */
export function urlLimpar(e: EstadoRelatorios, secao: "vendas" | "parados"): string {
  return urlRelatorios(
    secao === "vendas" ? { ...e, vendas: ESTADO_INICIAL.vendas } : { ...e, parados: ESTADO_INICIAL.parados },
    secao,
  );
}

/** Nível da hierarquia de vendas mostrado com o estado atual. */
export function nivelVendas(e: EstadoRelatorios): "ano" | "mes" | "dia" {
  if (e.vendas.ano === null) return "ano";
  return e.vendas.mes === null ? "mes" : "dia";
}

/** Desce um nível: do ano para os meses dele, do mês para os dias dele. Mantém os demais filtros. */
export function urlDescer(e: EstadoRelatorios, valor: { ano: number; mes?: number }): string {
  return urlRelatorios({ ...e, vendas: { ...e.vendas, ano: valor.ano, mes: valor.mes ?? null } }, "vendas");
}

/** Muda de página na lista das peças paradas. */
export function urlPagina(e: EstadoRelatorios, pagina: number): string {
  return urlRelatorios({ ...e, parados: { ...e.parados, pagina } }, "parados");
}

const MESES_NOMES = [
  "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
  "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
];
const MESES_CURTOS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

export function nomeMes(mes: number): string {
  return MESES_NOMES[mes - 1];
}

export function nomeMesCurto(mes: number): string {
  return MESES_CURTOS[mes - 1];
}

export interface NivelTrilha {
  rotulo: string;
  /** `null` no nível atual (último da trilha), que não é link. */
  href: string | null;
}

/** "Todos os anos › 2025 › Março": cada nível volta à hierarquia acima, mantendo os filtros. */
export function trilhaVendas(e: EstadoRelatorios): NivelTrilha[] {
  const com = (ano: number | null, mes: number | null) =>
    urlRelatorios({ ...e, vendas: { ...e.vendas, ano, mes } }, "vendas");
  const niveis = [{ rotulo: "Todos os anos", href: com(null, null) }];
  if (e.vendas.ano !== null) niveis.push({ rotulo: String(e.vendas.ano), href: com(e.vendas.ano, null) });
  if (e.vendas.ano !== null && e.vendas.mes !== null) {
    niveis.push({ rotulo: nomeMes(e.vendas.mes), href: com(e.vendas.ano, e.vendas.mes) });
  }
  return niveis.map((n, i) => ({ rotulo: n.rotulo, href: i === niveis.length - 1 ? null : n.href }));
}

export interface Duracao {
  anos: number;
  meses: number;
  dias: number;
}

function parte(n: number, singular: string, plural: string): string | null {
  return n === 0 ? null : `${n} ${n === 1 ? singular : plural}`;
}

/**
 * RN-141: "1 ano, 2 meses e 3 dias", "16 dias". Sem horas. Duração zero vira
 * `seZero` ("Entrou hoje" na lista das peças).
 */
export function formatarDuracao(d: Duracao, seZero = "Entrou hoje"): string {
  const partes = [parte(d.anos, "ano", "anos"), parte(d.meses, "mês", "meses"), parte(d.dias, "dia", "dias")].filter(
    (p): p is string => p !== null,
  );
  if (partes.length === 0) return seZero;
  if (partes.length === 1) return partes[0];
  return `${partes.slice(0, -1).join(", ")} e ${partes[partes.length - 1]}`;
}

/** Percentual com uma casa decimal, vindo do banco como texto ("5.0" → "5,0%"). */
export function formatarPercentualTexto(valor: string | null): string {
  return valor === null ? "—" : `${valor.replace(".", ",")}%`;
}
