// Anexos de contrato (RN-121): o tipo é decidido pelos primeiros bytes do
// arquivo (assinatura), não pela extensão nem pelo tipo informado pelo
// navegador. O banco repete a conferência da assinatura.

export const TAMANHO_MAXIMO_ANEXO = 10 * 1024 * 1024;

export const TIPOS_ANEXO = ["application/pdf", "image/jpeg", "image/png"] as const;
export type TipoAnexo = (typeof TIPOS_ANEXO)[number];

const ASSINATURAS: ReadonlyArray<readonly [TipoAnexo, readonly number[]]> = [
  ["application/pdf", [0x25, 0x50, 0x44, 0x46, 0x2d]], // %PDF-
  ["image/jpeg", [0xff, 0xd8, 0xff]],
  ["image/png", [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
];

const EXTENSOES: Record<TipoAnexo, readonly string[]> = {
  "application/pdf": ["pdf"],
  "image/jpeg": ["jpg", "jpeg"],
  "image/png": ["png"],
};

export function tipoPelaAssinatura(conteudo: Uint8Array): TipoAnexo | null {
  for (const [tipo, assinatura] of ASSINATURAS) {
    if (conteudo.length >= assinatura.length && assinatura.every((byte, i) => conteudo[i] === byte)) return tipo;
  }
  return null;
}

export function extensaoDe(nome: string): string {
  const ponto = nome.lastIndexOf(".");
  return ponto < 0 ? "" : nome.slice(ponto + 1).toLowerCase();
}

export function extensaoCombinaComTipo(nome: string, tipo: TipoAnexo): boolean {
  return EXTENSOES[tipo].includes(extensaoDe(nome));
}

/**
 * Nome guardado e devolvido no download: só a parte final do caminho, sem
 * caracteres de controle nem aspas, com no máximo 200 caracteres.
 */
export function limparNomeArquivo(nome: string): string {
  const final = nome.split(/[\\/]/).pop() ?? "";
  const limpo = final.replace(/[\u0000-\u001f\u007f"]/g, "").trim();
  if (limpo.length <= 200) return limpo;
  const extensao = extensaoDe(limpo);
  return extensao && extensao.length < 10 ? `${limpo.slice(0, 199 - extensao.length)}.${extensao}` : limpo.slice(0, 200);
}

/** Cabeçalho Content-Disposition com nome em ASCII e a versão UTF-8 (RFC 6266). */
export function cabecalhoDisposicao(nome: string, baixar: boolean): string {
  const ascii = nome.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]|["\\;]/g, "_");
  const codificado = encodeURIComponent(nome).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${baixar ? "attachment" : "inline"}; filename="${ascii}"; filename*=UTF-8''${codificado}`;
}
