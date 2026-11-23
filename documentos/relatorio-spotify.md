# Relatório: plugin Spotify

**Data:** 2026-11-18. **Pedido:** "crie um plugin para conexão com o spotify"

## Resumo

O plugin embutido **Spotify** conecta a conta do Spotify do usuário. Ele mostra o que está tocando e
controla a música durante o estudo: tocar, pausar, pular, volume, playlists e aparelho. O plugin
não toca o áudio. Ele controla o Spotify que já está aberto no celular ou no computador (Spotify
Connect).

Para isso, o app ganhou o **login OAuth para plugins**: a permissão `accounts` e os métodos
`auth.redirectUri` e `auth.authorize`.

## Entregue

| Parte               | Resultado                                                                                                                                                                                      |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Conectar            | O login é feito na página do próprio Spotify (PKCE, sem segredo no app). A conexão fica guardada no aparelho (`storage`) e o token é renovado sozinho. "Desconectar" fica na tela e em Ajustes |
| Tocando agora       | Capa, música (ou podcast), artista, aparelho e barra de progresso. Atualiza a cada 5 s com o app à vista e para quando o app fica escondido                                                    |
| Controles           | Anterior, tocar/pausar, próxima e volume (quando o aparelho permite)                                                                                                                           |
| Música para estudar | Atalhos lo-fi, foco, piano, música clássica, instrumental e chuva, busca de playlists e "Suas playlists". "Tocar" usa o aparelho ativo ou, se não houver, o primeiro disponível                |
| Aparelhos           | Lista os aparelhos com Spotify aberto. "Tocar aqui" passa a música para o aparelho escolhido                                                                                                   |
| Painel              | Ao lado da nota: tocando agora, controles e um botão para a tela completa                                                                                                                      |
| Início              | Quadro pequeno "Tocando agora", com tocar/pausar e próxima (atualiza a cada 15 s)                                                                                                              |
| Ajustes             | Client ID, passo a passo de cadastro com o endereço de volta certo, situação da conexão                                                                                                        |
| Mensagens           | Conta grátis ("precisa do Spotify Premium"), nenhum aparelho, limite de pedidos, conexão expirada, usuário fora da lista do app                                                                |

## Login OAuth para plugins (no app)

- Permissão **`accounts`**: "Entrar na sua conta de um serviço de fora, pela página de login dele
  (você confirma cada vez)".
- O plugin chama `app.auth.authorize(url)`. O app confere três coisas: a URL é `https`, a origem está
  em `network`, e a URL tem um `state` de 16 a 200 caracteres e o `redirect_uri` do app. Depois
  disso, o app mostra a tela "Entrar em outro serviço", com o nome do site e o aviso de que o
  Estudarella não vê a senha. O login só abre quando o usuário toca em "Continuar".
- **Computador e navegador:** o login abre numa janela própria. A volta acontece em
  `/oauth.html`, que entrega o endereço ao app pelo BroadcastChannel e fecha a janela. O
  service worker não intercepta essa página.
- **Android:** o login abre no navegador do sistema (Custom Tabs, `@capacitor/browser`). A volta
  acontece pelo esquema `com.estudarella.app://oauth`, que é um intent-filter novo no
  AndroidManifest.
- O app só aceita a volta com o mesmo `state`. A espera termina sozinha em 10 minutos ou quando o
  usuário toca em "Cancelar".

## Limites do Spotify (regras de 2026)

- **Client ID:** é preciso criar um app em developer.spotify.com. O ID do app vai em
  `plugins/spotify/src/config.ts` (`BUILTIN_CLIENT_ID`). Enquanto esse campo estiver vazio, cada
  pessoa cola o próprio ID em Ajustes do plugin. O ID não é segredo, porque o login usa PKCE.
- **Modo de desenvolvimento:** o dono do app precisa ter Premium. Cada app aceita **no máximo 5
  usuários**, que precisam ser cadastrados por e-mail em "User Management". Para liberar o app para
  todos os alunos, é preciso pedir ao Spotify o modo estendido, e hoje o Spotify só concede esse
  modo a empresas com muitos usuários. Por isso o plugin serve, por enquanto, a uso pessoal e a
  testes.
- **Conta grátis:** mostra o que está tocando, as playlists e os aparelhos, mas o Spotify recusa os
  controles. O plugin explica isso ao usuário.
- Na busca, o Spotify devolve no máximo 10 resultados.
- Endereços de volta a cadastrar no app do Spotify: `com.estudarella.app://oauth` (Android) e
  `https://<endereço do app>/oauth.html` (navegador). O Spotify não aceita `localhost`. Em
  desenvolvimento, use `http://127.0.0.1:<porta>/oauth.html`.

## Verificação

- Lint e tipos sem erros.
- **Testes de unidade (11):**
  - Spotify (8): PKCE conferido com o exemplo da RFC 7636; endereço de login; leitura da volta
    (código, recusa, `state` diferente); renovação do token; 204 tratado como "nada tocando";
    Premium; acesso revogado apaga a conexão; escolha da capa.
  - Login do app (3): origem fora de `network`, http, `redirect_uri` diferente e `state` curto
    são recusados; a volta só é aceita com o mesmo `state`.
- **Testes de navegador**, no computador e no celular, com o Spotify simulado:
  - ativar o plugin e ver a permissão nova;
  - colar o Client ID;
  - fazer o login completo, com janela, volta e troca do código;
  - ver a música, o artista, a capa e a conta;
  - pausar e pular;
  - buscar "lo-fi" e tocar a playlist;
  - com a conta grátis, receber o aviso de Premium;
  - desconectar.

  Outro teste confirma que desistir do login não conecta.
- Tela conferida por captura no computador e no celular.

## O que falta

- **Testar com uma conta real** (no navegador e no A52). Antes, é preciso criar o app no painel do
  Spotify e cadastrar os endereços de volta e o e-mail da conta.
- Não há como abrir uma música no app do Spotify a partir do plugin: plugins ainda não abrem links
  externos.
