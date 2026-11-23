# Relatório — Conversas com o mascote (IA), por texto e por voz

**Data:** 2026-11-20 · **Pedido:** "como podemos fazer as conversas com a IA pelo avatar? Sessões
de conversa como nos sites do ChatGPT e Gemini? O usuário poderá conversar com o Avatar pelo
modelo flutuante no canto da tela e pelo widget no começo"

**Decisões do usuário:** as conversas ficam no banco e entram no backup; a voz (falar e ouvir)
entra agora.

## Resumo

Conversas com o mascote como no ChatGPT/Gemini: cada conversa fica guardada, com título, e há a
lista para continuar, buscar, renomear e apagar. A resposta aparece aos poucos, formatada, e cada
resposta tem ações. Dá para falar a pergunta e ouvir a resposta. Três portas para a mesma conversa:
o mascote do canto, o widget do Início e a tela "Conversas".

## Entregue

| Parte                  | Resultado                                                                                                                                                                                                                                                                                                     |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Guardadas              | Tabelas `chat_sessions` e `chat_messages` (com as colunas de sync, como notas e cards): entram no backup e, na Fase 5, na mesclagem entre aparelhos. Exclusão lógica                                                                                                                                          |
| Título                 | A primeira pergunta (cortada numa palavra, até 60 letras), sem gastar IA. Renomear pela lista                                                                                                                                                                                                                 |
| Lista                  | Da mais recente para a mais antiga; busca no título e no texto; renomear; apagar uma; apagar todas                                                                                                                                                                                                            |
| Mascote do canto       | O balão ganhou "Pergunte ao …" e "Conversar". A conversa abre num painel (folha inferior no celular, caixa no canto no computador) com: Conversas, Nova conversa, ler em voz alta, tela cheia, fechar. O mascote do canto some enquanto a conversa está aberta                                                |
| Widget do Início       | "Pergunte ao …" (abre a conversa já perguntando) e "Continuar: <última conversa>" · "Todas"                                                                                                                                                                                                                   |
| Tela "Conversas"       | No menu do app. Computador: lista à esquerda, conversa à direita. Celular: lista, depois a conversa (com voltar). Endereço próprio por conversa (`/conversas/<id>`)                                                                                                                                           |
| Resposta aos poucos    | Fluxo (SSE) do serviço de IA; botão de parar (o que já chegou fica guardado, marcado "resposta interrompida"). Se o serviço não aceitar fluxo, a resposta vem inteira                                                                                                                                         |
| Formatação             | Markdown seguro, feito no app (nunca interpreta HTML): títulos, listas, negrito, itálico, código, citação, tabela e links (só https, abrem fora)                                                                                                                                                              |
| Ações de cada resposta | Copiar · Ouvir · Salvar como nota (tela "Criar nota") · Gerar cards desta resposta (tela de confirmação de cards) · Refazer (a última)                                                                                                                                                                        |
| Nota pedida            | "Faça uma nota sobre…": a resposta traz a nota com "Criar nota" (como antes), agora guardada junto da mensagem                                                                                                                                                                                                |
| Nota aberta            | "Perguntar à IA sobre esta nota" (menu da nota) abre uma conversa nova com "Incluir a nota aberta" marcado; o texto da nota só vai quando marcado                                                                                                                                                             |
| Voz — falar            | Botão de microfone: escuta em português, mostra o que entendeu enquanto a pessoa fala e envia sozinho quando ela para (ou no toque). Pergunta feita por voz é respondida em voz alta                                                                                                                          |
| Voz — ouvir            | "Ouvir" em cada resposta e "Ler as respostas em voz alta" (lembrado no aparelho). Lê sem marcações, links nem emojis. O mascote fica "pensando" enquanto a resposta chega e com um anel pulsando enquanto fala                                                                                                |
| Onde a voz roda        | Android: serviços de voz do próprio sistema (plugins `@capacitor-community/speech-recognition` 7.0.1 e `text-to-speech` 8.0.2; permissão de microfone pedida na primeira vez). Navegador: Web Speech API (no Chrome; o reconhecimento usa o serviço do Google). Sem suporte, o botão de microfone não aparece |

## Achados nos testes, corrigidos

| Achado                                                                          | Correção                                                                                   |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Por um instante, a resposta aparecia duas vezes (a que chegava e a já guardada) | A resposta ganha o id antes de ser guardada; a tela troca o rascunho por ela, sem duplicar |
| Na tela cheia, "Nova conversa" voltava para a conversa anterior                 | O redirecionamento lê o estado atual, não o da renderização                                |
| Prévia da nota sugerida mostrava "## Fases - prófase…"                          | Prévia em texto simples                                                                    |

## Verificação

- Lint e tipos sem erros.
- Testes de unidade: conversas no banco (ordem, título, lista pela última mensagem, busca,
  renomear, refazer, apagar uma e todas, **entram no backup**); markdown (blocos, inline, HTML vira
  texto, texto para voz e para nota); fluxo SSE (linha pela metade, fim) e raciocínio escondido.
- Testes de navegador (computador e celular), com o Gemini simulado respondendo aos poucos e voz
  simulada:
  - Início: perguntar pelo widget abre a conversa, a resposta chega e o título vem da pergunta;
    o histórico vai junto; refazer não duplica; a conversa continua depois de recarregar; abrir
    pela tela Conversas; salvar resposta como nota; nova conversa; renomear; buscar; apagar uma e
    todas.
  - Voz pelo mascote do canto: o mascote do canto some com a conversa aberta; falar envia sozinho
    e a resposta é lida em voz alta; escrevendo, não lê, a menos que "ler em voz alta" esteja
    ligado; "Ouvir" lê uma resposta antiga; no computador, "tela cheia" leva a mesma conversa.
- Telas conferidas por captura (widget, painel no celular, tela cheia no computador).

## O que falta

- **No Galaxy A52:** conferir o microfone e a leitura em voz alta nativos (a permissão de
  microfone, o português, o som com a tela ligada) e a IA de verdade (precisa da chave do usuário).
- O avatar não tem animação de boca; enquanto fala, fica "feliz" com um anel pulsando.
- Conversas longas mandam as últimas 12 mensagens para a IA; resumir as mais antigas fica para depois.
