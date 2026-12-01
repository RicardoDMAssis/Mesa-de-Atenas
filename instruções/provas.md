# Provas e testes

**Pedido do usuário (2026-11-24):** criar provas/testes com questões de **múltipla escolha** e
**dissertativas**, **tempo opcional**, feitas **à mão ou geradas por IA**.

**Objetivo:** medir o que o estudante sabe agora (nota, tempo, erros) sem interferir na
repetição espaçada, e transformar os erros em cards para a Revisão.

**Ponto de partida:** a Revisão (`/revisao`, `Estudar.tsx`) é toda baseada no FSRS: fila de cards
vencidos, autoavaliação de 1 a 4 e agendamento. O modo "Praticar" (`?praticar=1`) revisa sem
agendar, mas não tem nota, tempo nem questões de múltipla escolha. A IA já tem um serviço único
(`features/ai/client.ts`, `aiChat`/`aiStream`), consentimento por função (`ensureAiConsent`) e a
tela de confirmação em lote (`usePluginRequest`, `kind: "batch"`).

## Decisões

| Tema                     | Decisão                                                                                                                                                                                                                                                                                            |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Onde fica                | **Tela nova "Provas"** (`/provas`), separada da Revisão. Prova não mexe no agendamento dos cards                                                                                                                                                                                                   |
| Navegação                | Entra em `APP_SCREENS` (ícone `ClipboardCheck`; busca: "teste simulado exame questões"). Não é fixada na barra inferior por padrão; aparece no painel de telas (Mais / Ctrl+K)                                                                                                                     |
| Tipos de questão         | **Múltipla escolha** (2 a 6 alternativas, **uma** correta) e **dissertativa** (enunciado + resposta esperada)                                                                                                                                                                                      |
| Conteúdo da questão      | Enunciado em texto (markdown simples, como no chat), imagem opcional (mesmo `assets` dos cards), explicação opcional mostrada no resultado, peso (padrão 1)                                                                                                                                        |
| Tempo                    | Opcional, em minutos, por prova. Com tempo: contagem regressiva, avisos a 5 min e 1 min, entrega automática ao acabar. Sem tempo: mostra o tempo gasto (pode esconder)                                                                                                                             |
| Tempo com o app fechado  | O prazo é um horário fixo (`início + limite`): o tempo **continua correndo** com o app fechado, como numa prova real. Ao reabrir depois do prazo, a tentativa é entregue com o que foi salvo                                                                                                       |
| Pausa                    | Só em prova **sem** tempo                                                                                                                                                                                                                                                                          |
| Embaralhar               | Opções da prova: embaralhar questões e/ou alternativas. A ordem sorteada fica salva na tentativa (retomar mostra a mesma ordem)                                                                                                                                                                    |
| Salvamento               | Cada resposta é salva ao marcar/digitar (com atraso curto no texto). Fechar o app no meio não perde nada; a prova em andamento aparece como "Continuar"                                                                                                                                            |
| Correção — múltipla      | Automática                                                                                                                                                                                                                                                                                         |
| Correção — dissertativa  | O estudante vê a resposta esperada ao lado da sua e marca **Certo / Parcial / Errado** (1 / 0,5 / 0 do peso). Com IA configurada: **"Corrigir com IA"** sugere a nota e um comentário; o estudante aceita ou muda                                                                                  |
| Nota                     | Percentual e nota de 0 a 10 (soma dos pesos). Enquanto houver dissertativa sem correção, a tentativa fica "aguardando correção" e a nota aparece como parcial                                                                                                                                      |
| Criar à mão              | Editor de questões na tela da prova: adicionar, editar, duplicar, excluir, subir/descer (botões, como no Início personalizável)                                                                                                                                                                    |
| Criar de um baralho      | **Sem IA**: card frente/verso vira dissertativa (frente = enunciado, verso = resposta esperada) ou múltipla escolha com alternativas erradas tiradas dos versos de outros cards do mesmo baralho; lacuna vira questão com a lacuna; card de plugin usa a reserva estática (`fallback`) ou é pulado |
| Gerar com IA             | Fontes: uma ou mais notas, um baralho, uma matéria (notas dela, cortadas no limite) ou um tema digitado. Escolhas: quantidade (5–30), tipos (só múltipla, só dissertativa, misto), dificuldade (fácil, média, difícil), nº de alternativas (4 ou 5)                                                |
| Editar a prova           | Botão de lápis no cabeçalho de `/provas/:id`: título, matéria, tempo e embaralhar, tudo o que foi definido ao criar. Tentativas antigas mantêm a nota (a pontuação máxima fica copiada na tentativa)                                                                                               |
| Acrescentar questões     | Na prova: **Questão** (à mão), **Gerar com IA** e **Do baralho**, com o mesmo diálogo da criação, sem título/matéria/tempo. As questões vão para o fim da prova. A IA recebe os enunciados que já existem para não repetir, e "Do baralho" pula os cards que já viraram questão                    |
| Conferir antes de salvar | O que a IA gerar abre numa tela de conferência (marcar, editar, remover) antes de virar prova, como os cards gerados. Depois é uma prova comum, editável                                                                                                                                           |
| Erros viram cards        | No resultado: "Criar cards dos erros" abre a confirmação em lote já existente (escolher baralho, editar). Múltipla escolha vira frente/verso (enunciado → alternativa certa + explicação)                                                                                                          |
| Refazer                  | "Refazer a prova" e "Refazer só as que errei" (nova tentativa com as questões erradas/parciais)                                                                                                                                                                                                    |
| Progresso                | Tempo de prova conta como estudo: nova sessão `kind: "exam"` em `study_sessions`, que entra na sequência de dias e no progresso                                                                                                                                                                    |
| Backup                   | As tabelas novas entram no backup (`TABLES` em `queries/backup.ts`). Backups antigos continuam abrindo (tabela ausente = vazia, já é assim hoje)                                                                                                                                                   |
| Mascote                  | Reage ao resultado (como no fim da revisão) e avisa do tempo acabando                                                                                                                                                                                                                              |

## Dados

Migração `0009_provas.sql` (gerada pelo drizzle-kit). Todas as tabelas com `syncColumns`.

| Tabela           | Campos principais                                                                                                                                                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `exams`          | `title`, `subjectId?`, `deckId?` (origem), `timeLimitMin?`, `settings` (JSON: `shuffleQuestions`, `shuffleOptions`), `source` (`manual` \| `ai` \| `deck`)                                                                                  |
| `exam_questions` | `examId`, `position`, `type` (`multiple` \| `essay`), `prompt`, `imageAssetId?`, `options` (JSON `[{ id, text }]`), `correctOptionId?`, `expectedAnswer?`, `explanation?`, `points`, `sourceCardId?`, `sourceNoteId?`                       |
| `exam_attempts`  | `examId`, `startedAt`, `deadline?`, `finishedAt?`, `status` (`in_progress` \| `grading` \| `done`), `order` (JSON: ids das questões e das alternativas na ordem sorteada), `score?`, `maxScore`, `onlyQuestionIds?` (refazer só as erradas) |
| `exam_answers`   | `attemptId`, `questionId`, `optionId?`, `text?`, `fraction?` (0, 0,5, 1 ou sugerido pela IA), `feedback?` (comentário da IA), `gradedBy?` (`auto` \| `self` \| `ai`), `answeredAt`                                                          |

- Cada resposta é uma linha própria (como `review_logs`): salvar é um upsert de uma linha só, e a
  futura mesclagem da Fase 5 trata respostas sem conflito.
- A tentativa guarda uma cópia da pontuação máxima: editar a prova depois não muda notas antigas.
  Questão excluída some da prova, mas continua aparecendo nas tentativas antigas (exclusão lógica).
- Índices: `exam_questions(exam_id, position)`, `exam_attempts(exam_id, started_at)`,
  `exam_answers(attempt_id)`.

## Regras puras (`packages/core/src/exam.ts`, com testes)

- `scoreAttempt(questions, answers)`: pontos, máximo, percentual, nota 0–10, pendentes.
- `shuffledOrder(questions, settings, seed)`: ordem sorteada e reproduzível.
- `remainingMs(deadline, now)` e `isExpired`.
- `validateQuestion(q)`: enunciado não vazio; múltipla com 2–6 alternativas distintas e uma
  correta; dissertativa com resposta esperada.
- `distractorsFor(card, deckCards, n)`: alternativas erradas a partir de outros versos (sem
  repetir a certa, preferindo tamanhos parecidos).
- `questionsFromCards(cards)`: conversão de cards em questões (sem IA).

## IA (`features/ai/tasks.ts`, com testes do parser)

| Função         | Envia                                                                        | Recebe (JSON)                                                                                                                                     |
| -------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `generateExam` | Texto da(s) fonte(s) cortado em `NOTE_LIMIT`, quantidade, tipos, dificuldade | `[{"tipo":"multipla","enunciado","alternativas":[…],"correta":índice,"explicacao"}, {"tipo":"dissertativa","enunciado","resposta","explicacao"}]` |
| `examFromAi`   | —                                                                            | Parser que descarta o malformado (como `cardsFromAi`): alternativas repetidas, índice fora, vazio                                                 |
| `gradeEssay`   | Enunciado, resposta esperada e resposta do estudante                         | `{"nota":0..1,"comentario","faltou"}`                                                                                                             |

- Regras do prompt de geração: só usar o que está na fonte (exceto tema livre), alternativas
  erradas plausíveis e do mesmo tamanho aproximado, sem "todas as anteriores"/"nenhuma das
  anteriores", sem pegadinha de negação dupla, explicação curta.
- Consentimento (`ensureAiConsent`) separado para "Gerar prova com IA" e "Corrigir com IA",
  dizendo o que é enviado.
- Funciona com as duas fontes de IA (chave própria e, quando existir, a contratada); na contratada
  conta nos créditos como qualquer chamada.
- Sem IA configurada, os botões de IA levam aos Ajustes de IA; criar à mão e a partir do baralho
  continuam funcionando.

## Telas

| Rota                     | Conteúdo                                                                                                                                                                                                                                                                |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/provas`                | Lista das provas (título, matéria, nº de questões, tempo, última nota). Destaque para a prova em andamento ("Continuar", com o tempo restante). Botão **Nova prova**: Gerar com IA · A partir de um baralho · Em branco                                                 |
| `/provas/:id`            | Cabeçalho (título, matéria, tempo, embaralhar), lista de questões com o editor, histórico de tentativas (data, nota, tempo) e botão **Começar**                                                                                                                         |
| `/provas/:id/fazer`      | Uma questão por vez (bom no celular), barra com o tempo e o progresso, grade para pular entre questões (respondida, em branco, marcada para rever), **Entregar** com confirmação que lista as em branco. No computador: atalhos 1–6 para alternativas, ←/→ para navegar |
| `/provas/tentativas/:id` | Nota, tempo, acertos por tipo; cada questão com a resposta dada, a certa e a explicação; correção das dissertativas (Certo/Parcial/Errado ou Corrigir com IA); **Criar cards dos erros**, **Refazer**, **Refazer só as que errei**                                      |

Pontos de entrada fora da tela Provas:

- **Baralho** (`Baralho.tsx`): botão "Gerar prova" (sem IA ou com IA).
- **Nota** (`Nota.tsx`): no menu de IA, "Gerar prova com IA", ao lado de "Gerar cards com IA".
- **Mascote/Conversas**: fora desta versão (ver abaixo).

Arquivos novos previstos: `routes/Provas.tsx`, `routes/Prova.tsx`, `routes/FazerProva.tsx`,
`routes/ResultadoProva.tsx`, `features/exams/` (`QuestionEditor`, `QuestionView`, `ExamTimer`,
`ExamNav`, `NewExamDialog`, `GenerateExamDialog`, `ReviewGeneratedQuestions`, `GradeEssay`),
`packages/db/src/queries/exams.ts` (+ testes).

## Passos

1. **Regras puras** no `packages/core` (`exam.ts`) com testes: nota, ordem sorteada, prazo,
   validação, alternativas erradas e conversão de cards
2. **Banco**: tabelas, migração `0009`, consultas em `queries/exams.ts` (criar/editar prova e
   questões, iniciar/retomar/entregar tentativa, salvar resposta, corrigir, histórico) e testes;
   tabelas no backup; `kind: "exam"` nas sessões e no progresso
3. **Tela Provas e editor manual**: lista, prova em branco, editor de questões (múltipla e
   dissertativa, imagem, explicação, peso, ordem), opções da prova
4. **Fazer a prova**: uma questão por vez, navegação, marcar para rever, salvamento contínuo,
   retomar, tempo com avisos e entrega automática (inclusive ao reabrir depois do prazo)
5. **Resultado e correção**: nota, revisão das questões, correção manual das dissertativas,
   refazer e refazer só as erradas
6. **A partir de um baralho** (sem IA) e botão "Gerar prova" no baralho
7. **IA**: `generateExam` + tela de conferência; `gradeEssay` + "Corrigir com IA";
   consentimentos; "Gerar prova com IA" na nota
8. **Ligações**: "Criar cards dos erros" (confirmação em lote), mascote no resultado e no tempo,
   entrada em `APP_SCREENS`
9. **Testes de navegador** (`e2e/provas.spec.ts`): criar à mão, fazer com tempo curto e ver a
   entrega automática, retomar depois de recarregar, corrigir dissertativa, gerar com IA (resposta
   simulada como em `ia.spec.ts`), criar cards dos erros, backup e restauração com provas
10. **Galaxy A52**: fazer uma prova de 30 questões, fechar o app no meio e voltar; teclado não
    cobrindo a dissertativa; tempo correto depois de deixar o app em segundo plano. Relatório em
    `documentos/relatorio-provas.md`

## Critério de pronto

- Criar uma prova à mão com os dois tipos de questão, fazer, entregar e ver a nota certa
- Prova com tempo entrega sozinha ao acabar, inclusive se o app estava fechado no prazo
- Fechar o app no meio da prova e voltar: respostas e tempo restante preservados
- Gerar prova com IA a partir de uma nota e de um baralho; nada é salvo sem conferência
- Dissertativa corrigida à mão e com IA (a sugestão pode ser mudada)
- Erros viram cards no baralho escolhido; responder a prova não muda o agendamento de nenhum card
- Provas entram no backup e voltam ao restaurar; tempo de prova aparece no progresso
- Funciona no Galaxy A52 (toque, teclado, segundo plano)
- Lint, tipos e todos os testes passando

## Fora do escopo (desta versão)

- Múltipla escolha com mais de uma correta, verdadeiro/falso como tipo próprio, associação, ordenar
- Imprimir ou exportar a prova em PDF
- Compartilhar provas com outras pessoas ou importar provas de terceiros
- Banco de questões reaproveitado entre provas (cada questão pertence a uma prova; duplicar prova resolve por ora)
- Plugins criando provas ou questões (`exams.*` no contrato) e tipos de questão de plugin
- Pedir prova pelo chat do mascote
- Widget de provas no Início e busca dentro das questões
- Estatísticas por assunto ao longo do tempo (além do histórico de tentativas de cada prova)

## Riscos

| Risco                                                | Mitigação                                                                                                        |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| IA gerar alternativa "certa" errada ou ambígua       | Conferência obrigatória antes de salvar; questão editável depois; prompt pede explicação, que expõe o erro       |
| JSON da IA malformado ou incompleto (provas grandes) | Parser tolerante que aproveita o que veio válido; gerar em partes de até 10 questões quando pedirem mais         |
| Relógio do aparelho mudado durante a prova           | Prazo pelo horário salvo; aceitar a limitação (é uma prova pessoal, não oficial)                                 |
| WebView suspender o timer em segundo plano           | O tempo é calculado do prazo salvo, não de um contador; ao voltar, recalcula e entrega se passou                 |
| Texto longo da dissertativa perdido                  | Salvamento com atraso curto e ao esconder o app (`visibilitychange`), como o rascunho das notas                  |
| Mesclagem da Fase 5 sem as tabelas novas             | Incluir `exams`, `exam_questions`, `exam_attempts` e `exam_answers` nas regras de mesclagem quando ela for feita |

## A confirmar com o usuário

As decisões abaixo foram tomadas como padrão; mudar qualquer uma antes do passo 4 é barato:

1. O tempo continua correndo com o app fechado (padrão: **sim**).
2. Provas contam na sequência de dias e no progresso (padrão: **sim**).
3. Múltipla escolha com só **uma** correta nesta versão.
4. Dissertativa corrigida em três níveis (Certo / Parcial / Errado), além da nota sugerida pela IA.
