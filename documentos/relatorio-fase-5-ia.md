# Relatório — Fase 5, parte de IA (passos 6, 8 e 9)

**Data:** 2026-11-19 · **Pedido:** "implemente as funcionalidades de IA que planejamos e adicione ao
plugin de OCR a opção de suporte a IA para leitura das imagens e melhor transcrição"

## Resumo

O app passou a ter IA usando a **chave do próprio usuário** (grátis no app, como decidido). Funções:
gerar cards de uma nota, explicar a resposta de um card na revisão, conversar com o mascote (que
também cria notas a pedido) e "Ler com IA" no Foto para nota. Plugins com a permissão `ai` usam
a mesma IA, sem ver a chave.

A **IA por assinatura** (passo 7) depende do servidor (Supabase, Edge Function, pagamento), que
ainda não existe: o app já tem o ponto de encaixe (fonte "Assinatura", desativada, "em breve").

## Entregue

| Parte                   | Resultado                                                                                                                                                                                                                                                                                |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ajustes › IA            | Serviço (Google Gemini, Groq, OpenRouter, OpenAI ou outro compatível, como Ollama), chave, "Conferir chave e modelos", "Testar", "Apagar chave", link de onde criar a chave, aviso de cada serviço (ex.: o Gemini grátis pode usar o que é enviado). OpenRouter: "Entrar com OpenRouter" |
| Modelos                 | O app lê a lista do serviço e escolhe sozinho (para texto e para fotos): o mais novo estável, sem "lite", "preview", voz ou embeddings. O usuário pode trocar. Assim os nomes de modelo (que mudam toda hora) não ficam presos no código                                                 |
| Onde fica a chave       | Só no aparelho (armazenamento local do app): fora do backup, fora de qualquer servidor nosso, invisível aos plugins                                                                                                                                                                      |
| Aviso antes de enviar   | Na primeira vez em cada função (e em cada plugin): o que vai ser enviado ("o título e o texto desta nota") e para qual serviço. Aceito uma vez por aparelho                                                                                                                              |
| Gerar cards de uma nota | Menu da nota › "Gerar cards com IA": a IA sugere de 3 a 20 cards (pergunta e resposta, ou lacuna); eles passam pela mesma tela de confirmação dos plugins (baralho, marcar, editar). Os cards ficam ligados à nota                                                                       |
| Explicar a resposta     | Na revisão, depois de "Mostrar resposta": "Explicar com IA" (só aparece com a IA configurada). Explicação curta com exemplo; avisa se a resposta do card parecer errada                                                                                                                  |
| Conversar com o mascote | "Conversar" no balão do mascote e "Perguntar à IA sobre esta nota" no menu da nota. Dúvidas gerais e da matéria; a nota aberta só vai junto com "Incluir a nota aberta" marcado. "Nova conversa" limpa                                                                                   |
| Mascote cria notas      | "Faça uma nota sobre…": a resposta traz a nota sugerida com o botão "Criar nota", que abre a tela "Criar nota" do app (conferir, escolher a matéria, criar)                                                                                                                              |
| Plugins                 | Método `ai.complete({ prompt, system?, images?, maxTokens? })` (permissão `ai`, até 4 imagens). Erros: `unavailable` (sem IA), `cancelled` (usuário recusou), `rate_limited`. Kit e guia atualizados                                                                                     |
| Foto para nota          | "Ler com IA" ao lado de "Ler texto" e "Ler de novo com IA" no resultado. Foto enviada em 1600 px; instrução de transcrição fiel (letra de mão, fórmulas, tabelas, títulos `##`, listas, `[ilegível]`, ignora páginas vizinhas). O título vem do primeiro `##`                            |
| Permissão nova          | Plugin atualizado que pede uma permissão nova (o Foto para nota pediu `ai`) mostra "Esta versão pede permissão para…" com "Permitir" na lista de plugins                                                                                                                                 |

Chamadas: direto do aparelho ao serviço; no Android pelo HTTP nativo do Capacitor (sem
problema de CORS; serve também para Ollama na rede local). CORS conferido na web: Gemini, Groq,
OpenRouter e OpenAI aceitam chamadas do navegador.

## Leitura de fotos no aparelho (sem IA), melhorada

Pedido anterior do usuário: fotos reais saíam com muitas letras aleatórias. Medido com fotos
geradas no banco de testes (`plugins/foto-nota/bench/`: luz desigual, sombra, inclinação, fundo de
mesa, livro aberto com página vizinha, marca-texto e dedo; erro por caractere):

| Foto         | Antes | Agora |
| ------------ | ----- | ----- |
| Boa luz      | 0%    | 0%    |
| Sombra       | 11,1% | 1,0%  |
| Inclinada    | 0,5%  | 0,3%  |
| Pouca luz    | 8,3%  | 0,5%  |
| Longe        | 1,7%  | 1,6%  |
| Livro aberto | 7,6%  | 4,0%  |

O que mudou: a sombra é tirada antes da leitura (cor do papel estimada por região); "palavras"
curtas de confiança baixa são descartadas (a borda da página lida como `|`); linhas são cortadas
nos vãos entre colunas (pedaços da página vizinha); palavra hifenizada no fim da linha não separa
mais parágrafos. O recorte automático (outra sessão) foi medido e não compensou a segunda leitura;
fica desligado. Para letra de mão e fotos difíceis, o caminho é "Ler com IA".

## Verificação

- Lint e tipos sem erros.
- Testes de unidade: escolha de modelo, corpo do pedido (imagem como `image_url`, modelo de
  imagens), leitura da resposta (raciocínio `<think>`, JSON entre crases), erros do serviço, cards
  da IA (malformados descartados), nota do mascote, contexto só quando incluído (app); limpeza da
  transcrição e título (plugin).
- Testes de navegador (computador e celular), com o Gemini simulado: configurar e testar a chave
  (escolhe `gemini-3.5-flash` entre flash, lite e embedding); gerar 2 cards de uma nota (aviso →
  confirmação → criados); explicar na revisão; conversa pela nota com a nota incluída (o texto vai
  junto) e sem (não vai); pedir uma nota e criá-la (4 itens de lista); apagar a chave; "Ler com IA"
  no Foto para nota (a foto vai como imagem, título e texto certos); sem chave, as funções explicam
  como configurar.

## O que falta

- **Testar com um serviço de verdade** (Gemini ou Groq) no computador e no Galaxy A52: precisa de
  uma chave do usuário. O critério de pronto da fase pede isso.
- IA por assinatura (passo 7), conta, backup na nuvem, mesclagem e pagamento: dependem do servidor.
- Plugin Analisador de Edital (passo 11).
