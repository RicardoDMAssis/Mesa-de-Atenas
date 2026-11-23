/*
 * "Ler com IA": para letra de mão, foto difícil, fórmulas e tabelas. A foto vai para a IA que o
 * usuário configurou no app (o plugin não sabe qual nem vê a chave) e volta a transcrição.
 */

/** Lado maior da foto enviada: o bastante para ler letra pequena sem gastar demais. */
export const AI_SIDE = 1600;

export const TRANSCRIBE_SYSTEM = `Você transcreve fotos de páginas de estudo (livros, apostilas, cadernos, quadros) para texto.
Regras:
- Transcreva fielmente o texto principal da página, no idioma original, com a mesma ortografia. Não resuma, não traduza, não corrija o conteúdo, não comente.
- Letra de mão: leia com cuidado; o que for impossível de ler, escreva [ilegível].
- Junte as linhas quebradas só pela largura da página e desfaça a hifenização do fim da linha.
- Separe parágrafos com uma linha em branco.
- Títulos e subtítulos: comece a linha com "## " (ou "### " para subtítulos menores).
- Itens de lista: comece com "- "; listas numeradas mantêm o número ("1. ").
- Fórmulas e símbolos em texto simples (H₂O, x², √, →, ≥).
- Tabelas: uma linha por linha da tabela, colunas separadas por " | ".
- Ignore pedaços cortados de outras páginas nas bordas, número de página, cabeçalho e rodapé repetidos, e marcas de dedo ou sombra.
- Responda só com o texto transcrito, sem cercar com crases nem explicar nada.`;

export function transcribePrompt(index: number, total: number): string {
  return total > 1
    ? `Transcreva esta foto (${index + 1} de ${total}, na ordem em que foram tiradas).`
    : "Transcreva esta foto.";
}

/** Limpa a resposta: tira crases em volta e frases de introdução comuns. */
export function cleanTranscription(text: string): string {
  let t = text.trim();
  const fenced = t.match(/^```[a-z]*\n([\s\S]*?)\n```$/);
  if (fenced?.[1]) t = fenced[1].trim();
  t = t.replace(/^(aqui está|segue)( a)? transcri[çc][ãa]o[^\n]*:\s*\n+/i, "");
  return t.replace(/\n{3,}/g, "\n\n").trim();
}

/** Título: o primeiro "## Título" curto, se a transcrição começar por ele. */
export function splitTitle(text: string): { title: string; rest: string } {
  const match = text.match(/^#{1,3}\s+(.{1,120})\n+/);
  if (!match?.[1]) return { title: "", rest: text };
  return { title: match[1].trim(), rest: text.slice(match[0].length).trim() };
}
