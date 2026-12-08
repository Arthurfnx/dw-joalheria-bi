// CPF do consignatário (RN-117). Gravado só com os 11 dígitos; a tela aceita
// com ou sem máscara. A mesma conta existe no banco (app.cpf_valido), que é a
// garantia final.

/** Tira pontos, traço e espaços. Devolve null para texto vazio. */
export function normalizarCpf(entrada: string | null | undefined): string | null {
  if (entrada === null || entrada === undefined) return null;
  const limpo = entrada.replace(/[\s.\-/]/g, "");
  return limpo === "" ? null : limpo;
}

export function cpfValido(cpf: string): boolean {
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
  const digitos = [...cpf].map(Number);
  for (const posicao of [9, 10]) {
    let soma = 0;
    for (let i = 0; i < posicao; i++) soma += digitos[i] * (posicao + 1 - i);
    const digito = ((soma * 10) % 11) % 10;
    if (digito !== digitos[posicao]) return false;
  }
  return true;
}

/** 12345678909 → 123.456.789-09. Outro formato volta como veio. */
export function formatarCpf(cpf: string | null): string {
  if (!cpf) return "";
  if (!/^\d{11}$/.test(cpf)) return cpf;
  return `${cpf.slice(0, 3)}.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-${cpf.slice(9)}`;
}

/** RN-126: na auditoria o CPF aparece só com os dígitos do meio (***.456.789-**). */
export function mascararCpf(cpf: string | null): string | null {
  if (!cpf) return null;
  if (!/^\d{11}$/.test(cpf)) return "***";
  return `***.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-**`;
}
