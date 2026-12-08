// Formulário de cadastro e edição de consignatário (RN-116 e RN-117). Só o nome
// é obrigatório; o CPF aceita com ou sem máscara. O servidor e o banco repetem
// as validações.

import { FormularioAcao } from "@/componentes/formulario-acao";
import { Campo, GrupoCampo } from "@/componentes/ui";
import type { EstadoAcao } from "@/web/estado-acao";

export interface ValoresConsignatario {
  id?: string;
  nome: string;
  cpf: string;
  telefone: string;
  endereco: string;
  observacao: string;
}

export const CONSIGNATARIO_VAZIO: ValoresConsignatario = { nome: "", cpf: "", telefone: "", endereco: "", observacao: "" };

export function FormularioConsignatario({
  acao,
  valores,
  rotuloBotao,
  voltar,
}: {
  acao: (anterior: EstadoAcao, f: FormData) => Promise<EstadoAcao>;
  valores: ValoresConsignatario;
  rotuloBotao: string;
  /** Caminho do cadastro de produto para onde voltar depois de salvar. */
  voltar?: string | null;
}) {
  return (
    <FormularioAcao acao={acao} rotuloBotao={rotuloBotao}>
      {valores.id ? <input type="hidden" name="id" value={valores.id} /> : null}
      {voltar ? <input type="hidden" name="voltar" value={voltar} /> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <GrupoCampo rotulo="Nome" htmlFor="nome">
            <Campo id="nome" name="nome" defaultValue={valores.nome} required maxLength={120} autoComplete="off" />
          </GrupoCampo>
        </div>
        <GrupoCampo rotulo="CPF (opcional)" htmlFor="cpf">
          <Campo id="cpf" name="cpf" defaultValue={valores.cpf} inputMode="numeric" maxLength={14} placeholder="000.000.000-00" autoComplete="off" />
        </GrupoCampo>
        <GrupoCampo rotulo="Telefone (opcional)" htmlFor="telefone">
          <Campo id="telefone" name="telefone" type="tel" defaultValue={valores.telefone} maxLength={40} autoComplete="off" />
        </GrupoCampo>
        <div className="sm:col-span-2">
          <GrupoCampo rotulo="Endereço (opcional)" htmlFor="endereco">
            <Campo id="endereco" name="endereco" defaultValue={valores.endereco} maxLength={300} autoComplete="off" />
          </GrupoCampo>
        </div>
        <div className="sm:col-span-2">
          <GrupoCampo rotulo="Observação (opcional)" htmlFor="observacao">
            <Campo id="observacao" name="observacao" defaultValue={valores.observacao} maxLength={1000} />
          </GrupoCampo>
        </div>
      </div>
    </FormularioAcao>
  );
}
