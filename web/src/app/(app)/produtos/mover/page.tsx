import type { Metadata } from "next";
import Link from "next/link";
import { Aviso, Botao, Cartao, GrupoCampo, Selecao, TituloPagina } from "@/componentes/ui";
import { bdAplicacao } from "@/servidor/bd/conexao";
import { ErroAplicacao } from "@/servidor/erros";
import { lerPonto } from "@/servidor/locais-mudanca";
import { opcoesDeMudanca, pecasDaOrigem, type PecaDaOrigem } from "@/servidor/servicos/locais";
import { exigirAcessoRota } from "@/web/sessao";
import { ListaParaMover } from "./lista-mover";

export const metadata: Metadata = { title: "Mover peças" };

type Parametros = Record<string, string | string[] | undefined>;
const texto = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

/** RN-132 e RN-133: escolha da origem e do destino; a lista vem da origem. */
export default async function PaginaMoverPecas({ searchParams }: { searchParams: Promise<Parametros> }) {
  const ator = await exigirAcessoRota("/produtos/mover");
  const p = await searchParams;
  const origem = lerPonto(texto(p.origem)) ? texto(p.origem) : "";
  const destino = lerPonto(texto(p.destino)) ? texto(p.destino) : "";
  const { origens, destinos } = await opcoesDeMudanca(bdAplicacao(), ator);

  const opcaoDestino = destinos.find((d) => d.valor === destino);
  let pecas: PecaDaOrigem[] = [];
  let origemRotulo = origens.find((o) => o.valor === origem)?.rotulo ?? "";
  let erro: string | null = null;
  if (origem) {
    try {
      const r = await pecasDaOrigem(bdAplicacao(), ator, origem);
      pecas = r.pecas;
      origemRotulo = r.rotulo;
    } catch (e) {
      if (!(e instanceof ErroAplicacao)) throw e;
      erro = e.message;
    }
  }
  const mesmoLugar = origem !== "" && origem === destino;

  return (
    <>
      <Link href="/produtos" className="text-sm text-primaria hover:underline">← Produtos</Link>
      <TituloPagina descricao="Leve várias peças de um lugar para outro de uma vez. O saldo não muda, só o local; ou todas as peças marcadas mudam, ou nenhuma.">
        Mover peças
      </TituloPagina>

      <Cartao className="mb-4 max-w-3xl">
        <form method="get" className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <GrupoCampo rotulo="De (origem)" htmlFor="origem">
            <Selecao id="origem" name="origem" defaultValue={origem} required>
              <option value="" disabled>Escolha a origem</option>
              {origens.map((o) => (
                <option key={o.valor} value={o.valor}>
                  {o.rotulo} ({o.pecas})
                </option>
              ))}
            </Selecao>
          </GrupoCampo>
          <GrupoCampo rotulo="Para (destino)" htmlFor="destino">
            <Selecao id="destino" name="destino" defaultValue={destino} required>
              <option value="" disabled>Escolha o destino</option>
              {destinos.map((d) => (
                <option key={d.valor} value={d.valor}>{d.rotulo}</option>
              ))}
            </Selecao>
          </GrupoCampo>
          <Botao type="submit" variante="secundario">Ver peças</Botao>
        </form>
        <p className="mt-2 text-xs text-texto-suave">
          No Consignado, cada pessoa aparece separada. Para criar um local novo, use{" "}
          <Link href="/admin/locais" className="text-primaria hover:underline">Locais de estoque</Link>.
        </p>
      </Cartao>

      {erro ? <Aviso tipo="erro" className="mb-4 max-w-3xl">{erro}</Aviso> : null}
      {mesmoLugar ? <Aviso tipo="erro" className="mb-4 max-w-3xl">A origem e o destino são o mesmo lugar.</Aviso> : null}

      {origem && !erro && !mesmoLugar ? (
        <Cartao className="max-w-3xl">
          <h2 className="mb-3 font-semibold">
            {opcaoDestino ? `De ${origemRotulo} para ${opcaoDestino.rotulo}` : `Peças em ${origemRotulo}`}
          </h2>
          {opcaoDestino ? (
            <ListaParaMover
              origem={origem}
              destino={destino}
              origemRotulo={origemRotulo}
              destinoRotulo={opcaoDestino.rotulo}
              pecas={pecas}
            />
          ) : (
            <p className="text-sm text-texto-suave">
              {pecas.length === 1 ? "1 peça com saldo." : `${pecas.length} peças com saldo.`} Escolha o destino para ver a lista e mover.
            </p>
          )}
        </Cartao>
      ) : null}
    </>
  );
}
