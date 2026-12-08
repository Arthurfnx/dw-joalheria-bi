import type { Metadata } from "next";
import Link from "next/link";
import { Aviso, Botao, Campo, Cartao, Etiqueta, GrupoCampo, Selecao, TituloPagina } from "@/componentes/ui";
import { bdAplicacao } from "@/servidor/bd/conexao";
import { ErroValidacao } from "@/servidor/erros";
import { listarConsignatarios, type ConsignatarioDaLista } from "@/servidor/servicos/consignatarios";
import { exigirAcessoRota } from "@/web/sessao";

export const metadata: Metadata = { title: "Consignatários" };

type Parametros = Record<string, string | string[] | undefined>;
const texto = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

export default async function PaginaConsignatarios({ searchParams }: { searchParams: Promise<Parametros> }) {
  const ator = await exigirAcessoRota("/consignatarios");
  const p = await searchParams;
  const filtro = { q: texto(p.q), situacao: texto(p.situacao) };
  let pessoas: ConsignatarioDaLista[] = [];
  let erro: string | null = null;
  try {
    pessoas = await listarConsignatarios(bdAplicacao(), ator, filtro);
  } catch (e) {
    if (!(e instanceof ErroValidacao)) throw e;
    erro = e.message;
  }

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <TituloPagina descricao="Pessoas com quem as peças ficam consignadas. Busque pelo nome ou pelo CPF.">
          Consignatários
        </TituloPagina>
        <Link href="/consignatarios/novo" className="inline-flex min-h-12 items-center rounded-md bg-primaria px-6 text-base font-semibold text-primaria-texto hover:bg-primaria-escura">
          + Cadastrar consignatário
        </Link>
      </div>

      <Cartao className="mb-4">
        <form method="get" className="grid gap-3 sm:grid-cols-[1fr_12rem_auto] sm:items-end">
          <GrupoCampo rotulo="Nome ou CPF" htmlFor="f-q">
            <Campo id="f-q" name="q" defaultValue={filtro.q} type="search" autoComplete="off" />
          </GrupoCampo>
          <GrupoCampo rotulo="Situação" htmlFor="f-situacao">
            <Selecao id="f-situacao" name="situacao" defaultValue={filtro.situacao || "ativos"}>
              <option value="ativos">Ativos</option>
              <option value="inativos">Inativos</option>
              <option value="todos">Todos</option>
            </Selecao>
          </GrupoCampo>
          <Botao type="submit" variante="secundario">Buscar</Botao>
        </form>
      </Cartao>

      {erro ? <Aviso tipo="erro" className="mb-4">{erro}</Aviso> : null}
      {pessoas.length === 0 && !erro ? (
        <p className="text-sm text-texto-suave">Nenhum consignatário encontrado.</p>
      ) : (
        <ul className="divide-y divide-borda rounded-lg border border-borda bg-superficie">
          {pessoas.map((pessoa) => (
            <li key={pessoa.id}>
              <Link href={`/consignatarios/${pessoa.id}`} className="block px-4 py-3 hover:bg-fundo">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <p className="min-w-0 font-medium break-words">{pessoa.nome}</p>
                  <p className="text-sm whitespace-nowrap">
                    {pessoa.pecasConsignadas} {pessoa.pecasConsignadas === 1 ? "peça consignada" : "peças consignadas"}
                  </p>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-texto-suave">
                  <span>{pessoa.telefone ?? "Sem telefone"}</span>
                  {pessoa.cadastroIncompleto ? (
                    <span className="rounded-full bg-aviso-fundo px-2 py-0.5 font-medium text-aviso">Cadastro incompleto</span>
                  ) : null}
                  <Etiqueta ativo={pessoa.ativo}>{pessoa.ativo ? "Ativo" : "Inativo"}</Etiqueta>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
