// Apoio das telas de consignatários. Sem dependência do Next.js: testado em unidade.

/**
 * O cadastro de consignatário aberto a partir do produto volta para ele. Só
 * caminhos do próprio cadastro de produto são aceitos, para que o parâmetro
 * não sirva de redirecionamento para outro endereço.
 */
export function caminhoDeVoltaDoProduto(valor: string | null | undefined): string | null {
  if (!valor) return null;
  return /^\/produtos\/(novo|[1-9]\d{0,18}\/editar)$/.test(valor) ? valor : null;
}

/** Mensagens do envio de anexo, levadas por código na URL (nunca o texto livre). */
export const MENSAGENS_ANEXO = {
  enviado: { tipo: "sucesso", texto: "Anexo enviado." },
  vazio: { tipo: "erro", texto: "Escolha um arquivo." },
  tamanho: { tipo: "erro", texto: "O arquivo passa de 10 MB." },
  tipo: { tipo: "erro", texto: "Só são aceitos arquivos PDF, JPG ou PNG, com a extensão correspondente ao conteúdo." },
  erro: { tipo: "erro", texto: "Não foi possível enviar o anexo. Tente novamente." },
} as const;

export type CodigoMensagemAnexo = keyof typeof MENSAGENS_ANEXO;

export function formatarTamanhoArquivo(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`;
}
