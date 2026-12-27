# Copilot Search

Aplicativo web local de busca conversacional: a interface lembra uma página de busca, mas cada pergunta é encaminhada ao GitHub Copilot e pode continuar o contexto da conversa.

## Arquitetura

```text
Navegador (HTML/CSS/JS) -- POST /api/chat (SSE) --> Express (127.0.0.1:3000)
                                                      |
                                                      v
                                         @github/copilot-sdk
                                         Copilot CLI autenticado
```

O servidor mantém um único `CopilotClient` e uma sessão do SDK por conversa. As respostas são enviadas ao navegador em eventos Server-Sent Events. O navegador não recebe nem armazena credenciais; o SDK usa o usuário já conectado ao Copilot CLI. O servidor limita cada pergunta a 1000 caracteres, cada conversa a 10 perguntas e permite somente uma resposta em andamento por conversa.

O cliente do SDK é configurado em modo `empty`, sem ferramentas disponíveis, com solicitações de permissão negadas, sem instruções locais e sem telemetria de sessão. Ele usa o runtime compatível empacotado com essa versão do SDK e mantém os dados de autenticação na pasta existente `~/.copilot`; isso evita incompatibilidade de protocolo com uma instalação global mais nova do CLI. O app escuta apenas em `127.0.0.1`; não o publique nem encaminhe a porta para a internet.

> **Nota sobre o pacote:** o enunciado pede integração com a API do GitHub Copilot, sem exigir um pacote específico. Este projeto escolheu o `@github/copilot-sdk` 1.0.34, que funciona, mas está marcado como obsoleto no npm em favor do `@microsoft/copilot-sdk`. A migração ficou como melhoria futura, porque a versão 2 traz mudanças incompatíveis.

## Requisitos

- Node.js 22.12 ou superior.
- GitHub Copilot CLI instalado e conectado à conta com `/login`.
- Uma conta com plano Copilot ativo e cota disponível.

## Como executar

```sh
npm install
npm start
```

Abra [http://localhost:3000](http://localhost:3000). Para encerrar, use `Ctrl+C`.

## Testes

```sh
npm test
```

Os testes usam um Copilot falso e não enviam perguntas ao serviço nem consomem créditos.

## Segurança e consumo

- Não há campo de token, arquivo `.env` necessário ou credencial no frontend.
- `POST /api/chat` transmite a resposta progressivamente; `DELETE /api/chat/:id` encerra e remove a sessão.
- O modelo está definido como `auto`.
- As ferramentas do agente ficam desativadas. Pedidos de acesso são rejeitados; perguntas sobre arquivos locais não concedem acesso ao computador.
- A renderização de Markdown escapa o texto recebido e só cria elementos de formatação controlados pelo app.
- As respostas são limitadas a 200 palavras pela instrução de sistema; esse limite é orientativo para o modelo.
- Respostas e perguntas são processadas pelo GitHub Copilot; não publique o servidor, pois visitantes poderiam consumir a cota da conta conectada.

## Relato da atividade

### Como foi feito

Usei duas ferramentas de IA, com papéis diferentes:

- **GitHub Copilot CLI:** construiu o aplicativo (servidor, tela, testes e a primeira versão deste README) a partir de um prompt com os requisitos. Optei por não usar o `/fleet`: o projeto é pequeno, as partes dependem umas das outras e vários agentes em paralelo poderiam gastar mais créditos.
- **Claude Code:** ajudou a planejar a atividade e a escrever o prompt, revisou o código gerado, aplicou as correções abaixo e redigiu este relato, que eu revisei.

### O que a revisão encontrou

Os 9 testes gerados pelo Copilot passavam, mas nenhum cobria a tela. Os problemas só apareceram ao abrir o app no navegador:

| Problema | Causa | Correção |
| --- | --- | --- |
| O campo de busca abria no rodapé, e não no centro | O formulário estava fora da área inicial no HTML | Formulário movido para dentro de `#initialSearch` |
| As mensagens de erro sumiam assim que apareciam | A função que encerra o carregamento também apagava o texto de status | O texto agora fica até a próxima pergunta |
| No celular não havia botão "Parar" | O CSS escondia todos os botões do topo em telas estreitas | Só os botões de pesquisa ficam escondidos |
| Listas numeradas apareciam como 1, 1, 1 | Uma linha em branco fechava a lista | A lista continua aberta e mantém a numeração |
| Asteriscos sumiam dentro de código | O itálico era aplicado também ao código | Código e endereços de links ficam protegidos da formatação |

Foram acrescentados 5 testes, que cobrem a formatação das respostas, o bloqueio de HTML malicioso e a posição do campo de busca.

### O que foi verificado

- Com o Copilot real, em três perguntas curtas: a resposta chega aos poucos, a segunda pergunta mantém o contexto da primeira e o pedido para listar arquivos do computador não é atendido.
- Com respostas simuladas, sem gastar créditos: erros, botão "Parar", "Nova conversa" e a tela em tamanho de celular.

### Conclusão

O Copilot entregou rápido uma base que funcionava, mas testes passando não garantiram que a tela estivesse correta. Foi preciso abrir o app e revisar o código para chegar ao resultado pedido.
