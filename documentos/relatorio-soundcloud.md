# Relatório — Plugin SoundCloud e player de música do app

**Data:** 2026-11-19 · **Pedido:** plugin de música mais simples que o do Spotify para o usuário
entrar e usar ("faça", depois da comparação Spotify × SoundCloud)

## Resumo

Plugin embutido **SoundCloud**: o usuário toca em "Tocar" e a música começa, **sem login, sem
conta e sem limite de usuários**. A música toca no **player do app**, uma barra embaixo da tela
que continua tocando quando o usuário vai para as notas, a revisão etc.

Quem toca é o player oficial do SoundCloud (Widget): não precisa de chave nem servidor e não gasta
a cota da API (1.500 músicas por dia para o app todo, que travaria com poucas dezenas de alunos).

## Entregue

| Parte            | Resultado                                                                                                                                                                             |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Player do app    | Barra entre o conteúdo e a navegação: capa, música, artista, crédito "SoundCloud" (abre a música), tocar/pausar, próxima, anterior (no computador), mostrar o player oficial e fechar |
| Continua tocando | O player oficial fica montado na barra o tempo todo; trocar de tela não recarrega nada                                                                                                |
| Para estudar     | Lofi Girl e Chillhop Music (perfis oficiais), relaxdaily (piano e ambiente) e Liam Higgo (piano), conferidos pelo oEmbed                                                              |
| Seus links       | Colar o link de uma música, playlist ou perfil (inclusive o texto do "compartilhar" do celular). O plugin confere pelo oEmbed público, guarda (até 50) e toca                         |
| Painel e Início  | Painel ao lado da nota: tocando agora, sugestões e links guardados. Quadro pequeno no Início: tocando agora ou "Tocar Lofi Girl"                                                      |

## Mudanças no app e no contrato de plugins

- Permissão **`player`** ("Tocar músicas do SoundCloud no player do app") e os métodos
  `player.play({ url, title })`, `player.getState()` e `player.control({ action })`.
- O app confere o link: só `https://soundcloud.com/...` (também `m.` e `www.`) e
  `https://api.soundcloud.com/(tracks|playlists|users)/<número>`.
- Conversa com o player oficial por mensagens, no mesmo formato da biblioteca do SoundCloud
  (`{"method","value"}` em JSON); o app só aceita mensagens vindas do próprio player.
- Política de segurança do app: `frame-src` passou de nada para só `https://w.soundcloud.com`.
  Os plugins continuam sem poder mostrar páginas de fora (a política própria deles não tem
  `frame-src`).

## Achados nos testes, corrigidos

| Achado                                                                                            | Correção                                                              |
| ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| No celular, o player oficial ignora "tocar ao abrir": carregava a música e ficava parado          | Quando o player fica pronto, o app manda "tocar" (o usuário já pediu) |
| O campo de link era do tipo "url": o texto do compartilhar do celular era recusado pelo navegador | Campo de texto; o plugin tira o link do meio do texto                 |
| Título longo alargava a tela do plugin no celular (também no plugin Spotify)                      | A coluna da tela não cresce além da largura                           |

## Verificação

- Lint e tipos sem erros.
- Testes de unidade: links aceitos e recusados, endereço do player, mensagens (app, 4); links,
  oEmbed e endereço da API (plugin, 4).
- Teste de navegador (computador e celular), com o player oficial simulado: ativar; tocar uma
  sugestão; o plugin vê o que toca; trocar de tela pelo menu sem parar (o mesmo player continua
  montado); pausar e próxima pela barra; mostrar o player oficial; link inválido; link do
  compartilhar guardado e tocado pelo endereço da API; link inexistente; links guardados depois de
  recarregar; remover; fechar o player.
- **Com o SoundCloud de verdade** (sem simulação), no computador e no celular emulado: relaxdaily
  tocou ("Flow Of Life [a relaxing piano music session]"), próxima funcionou, a playlist colada
  pelo link tocou.

## Limitações

- Sem busca dentro do app (a busca precisa da API com chave secreta, ou seja, de um servidor —
  Fase 5). Por enquanto: sugestões e links colados.
- Algumas músicas de gravadoras só tocam no próprio SoundCloud; o player avisa.
- Falta testar no Galaxy A52: tocar no WebView do Android e **se a música continua com o app em
  segundo plano ou a tela apagada**.
- O plugin Spotify continua no app (precisa de Client ID e serve até 5 pessoas).
