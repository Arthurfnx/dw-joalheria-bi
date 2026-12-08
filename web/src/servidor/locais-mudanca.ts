// Origem e destino da mudança de peças em lote (RN-132). Módulo puro, sem
// banco: monta as opções das listas e lê o valor escolhido no formulário.

/** Um ponto da mudança: um local comum, ou "Consignado – Pessoa". */
export type Ponto = { tipo: "local"; localId: string } | { tipo: "pessoa"; consignatarioId: string };

const PADRAO_PONTO = /^(l|c):([1-9]\d{0,18})$/;

export function formatarPonto(ponto: Ponto): string {
  return ponto.tipo === "local" ? `l:${ponto.localId}` : `c:${ponto.consignatarioId}`;
}

export function lerPonto(valor: unknown): Ponto | null {
  if (typeof valor !== "string") return null;
  const achado = PADRAO_PONTO.exec(valor.trim());
  if (!achado) return null;
  return achado[1] === "l" ? { tipo: "local", localId: achado[2] } : { tipo: "pessoa", consignatarioId: achado[2] };
}

export function rotuloConsignado(nomePessoa: string): string {
  return `Consignado – ${nomePessoa}`;
}

export interface LocalParaMudanca {
  id: string;
  nome: string;
  consignado: boolean;
  ativo: boolean;
  /** Peças com saldo no local. */
  pecas: number;
}

export interface PessoaParaMudanca {
  id: string;
  nome: string;
  ativo: boolean;
  /** Peças com saldo consignadas com a pessoa. */
  pecas: number;
}

export interface OpcaoDeMudanca {
  valor: string;
  rotulo: string;
  pecas: number;
}

const comparar = (a: { nome: string }, b: { nome: string }) => a.nome.localeCompare(b.nome, "pt-BR");

/**
 * RN-132:
 * - origem: os locais ativos (e um inativo que ainda tenha peça com saldo) e
 *   "Consignado – Pessoa" para cada pessoa com peça consignada com saldo;
 * - destino: os locais ativos e "Consignado – Pessoa" para cada pessoa ativa.
 * O local "Consignado" nunca aparece sozinho: ele sempre exige a pessoa.
 * Os locais seguem a ordem recebida; as pessoas, a ordem alfabética.
 */
export function montarOpcoesDeMudanca(
  locais: readonly LocalParaMudanca[],
  pessoas: readonly PessoaParaMudanca[],
): { origens: OpcaoDeMudanca[]; destinos: OpcaoDeMudanca[] } {
  const comuns = locais.filter((l) => !l.consignado);
  const pessoasEmOrdem = [...pessoas].sort(comparar);

  const origens: OpcaoDeMudanca[] = [
    ...comuns
      .filter((l) => l.ativo || l.pecas > 0)
      .map((l) => ({
        valor: formatarPonto({ tipo: "local", localId: l.id }),
        rotulo: l.ativo ? l.nome : `${l.nome} (inativo)`,
        pecas: l.pecas,
      })),
    ...pessoasEmOrdem
      .filter((p) => p.pecas > 0)
      .map((p) => ({
        valor: formatarPonto({ tipo: "pessoa", consignatarioId: p.id }),
        rotulo: rotuloConsignado(p.nome),
        pecas: p.pecas,
      })),
  ];

  const destinos: OpcaoDeMudanca[] = [
    ...comuns
      .filter((l) => l.ativo)
      .map((l) => ({ valor: formatarPonto({ tipo: "local", localId: l.id }), rotulo: l.nome, pecas: l.pecas })),
    ...pessoasEmOrdem
      .filter((p) => p.ativo)
      .map((p) => ({
        valor: formatarPonto({ tipo: "pessoa", consignatarioId: p.id }),
        rotulo: rotuloConsignado(p.nome),
        pecas: p.pecas,
      })),
  ];

  return { origens, destinos };
}

/** Texto da confirmação: "Mover 100 peças de Consignado – João para Armário?" */
export function textoConfirmacaoMudanca(quantidade: number, origem: string, destino: string): string {
  const pecas = quantidade === 1 ? "1 peça" : `${quantidade} peças`;
  return `Mover ${pecas} de ${origem} para ${destino}?`;
}
