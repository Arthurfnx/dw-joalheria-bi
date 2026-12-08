"use client";

// Lista das peças da origem, todas marcadas, com "marcar/desmarcar todas" e
// a confirmação com o total (RN-133). A regra está no servidor e no banco:
// ou todas as peças marcadas mudam, ou nenhuma.

import { useActionState, useState } from "react";
import { acaoMoverPecas } from "@/app/acoes/locais";
import { Aviso, Botao } from "@/componentes/ui";
import { textoConfirmacaoMudanca } from "@/servidor/locais-mudanca";
import { ESTADO_INICIAL } from "@/web/estado-acao";

export interface PecaParaMover {
  id: string;
  codigo: string;
  descricao: string;
  saldo: number;
}

export function ListaParaMover({
  origem,
  destino,
  origemRotulo,
  destinoRotulo,
  pecas,
}: {
  origem: string;
  destino: string;
  origemRotulo: string;
  destinoRotulo: string;
  pecas: PecaParaMover[];
}) {
  const [estado, acaoFormulario, pendente] = useActionState(acaoMoverPecas, ESTADO_INICIAL);
  // Guarda as desmarcadas: quando a lista muda depois de mover, as que restam já vêm marcadas.
  const [desmarcadas, setDesmarcadas] = useState<ReadonlySet<string>>(new Set());
  const marcadas = pecas.filter((p) => !desmarcadas.has(p.id)).length;
  const todasMarcadas = marcadas === pecas.length;

  function alternar(id: string) {
    setDesmarcadas((atual) => {
      const nova = new Set(atual);
      if (nova.has(id)) nova.delete(id);
      else nova.add(id);
      return nova;
    });
  }

  return (
    <form
      action={acaoFormulario}
      onSubmit={(evento) => {
        if (marcadas === 0 || !window.confirm(textoConfirmacaoMudanca(marcadas, origemRotulo, destinoRotulo))) {
          evento.preventDefault();
        }
      }}
      className="space-y-3"
    >
      <input type="hidden" name="origem" value={origem} />
      <input type="hidden" name="destino" value={destino} />
      {estado.tipo !== "inicial" ? (
        <Aviso key={estado.carimbo} tipo={estado.tipo === "ok" ? "sucesso" : "erro"}>
          {estado.mensagem}
        </Aviso>
      ) : null}
      {pecas.length === 0 ? (
        <p className="text-sm text-texto-suave">Nenhuma peça com saldo em {origemRotulo}.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm">
              {marcadas} de {pecas.length} {pecas.length === 1 ? "peça marcada" : "peças marcadas"}
            </p>
            <Botao
              type="button"
              variante="secundario"
              onClick={() => setDesmarcadas(todasMarcadas ? new Set(pecas.map((p) => p.id)) : new Set())}
            >
              {todasMarcadas ? "Desmarcar todas" : "Marcar todas"}
            </Botao>
          </div>
          <ul className="max-h-[32rem] divide-y divide-borda overflow-y-auto rounded-md border border-borda">
            {pecas.map((p) => (
              <li key={p.id}>
                <label className="flex cursor-pointer items-start gap-3 px-3 py-2 text-sm hover:bg-fundo">
                  <input
                    type="checkbox"
                    name="produtoId"
                    value={p.id}
                    checked={!desmarcadas.has(p.id)}
                    onChange={() => alternar(p.id)}
                    className="mt-0.5 size-4 shrink-0"
                  />
                  <span className="min-w-0 break-words">
                    <span className="mr-2 font-mono">{p.codigo}</span>
                    {p.descricao}
                    {p.saldo > 1 ? <span className="ml-2 text-texto-suave">({p.saldo} unidades)</span> : null}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <Botao type="submit" disabled={pendente || marcadas === 0} className="w-full sm:w-auto">
            {pendente
              ? "Movendo..."
              : `Mover ${marcadas === 1 ? "1 peça" : `${marcadas} peças`} para ${destinoRotulo}`}
          </Botao>
        </>
      )}
    </form>
  );
}
