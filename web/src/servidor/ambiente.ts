// Leitura das variáveis de ambiente que a aplicação usa (especificação, seção 4.5).

export function variavelObrigatoria(nome: string): string {
  const valor = process.env[nome];
  if (!valor) {
    throw new Error(`A variável de ambiente ${nome} não está definida. Veja web/.env.example.`);
  }
  return valor;
}
