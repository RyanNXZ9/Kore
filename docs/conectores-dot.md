# Contas do Dot no Kore Desktop

Abra **Contas & MCP** na barra superior. Se usava a conexão por página, conecte cada conta novamente. O modelo ativo pode receber os dados que consultar, inclusive o texto completo de mensagens. O Kore mantém metadados recentes para alertas e agenda. Uma mensagem solicitada pode ficar no histórico da conversa.

## Gmail, Google Agenda e YouTube

Clique em **Entrar com Google** e autorize o serviço no navegador. O Kore usa o cliente OAuth que acompanha o aplicativo. Os serviços pedem permissões separadas. Para consultar o YouTube, escolha a identidade do canal.

### Configuração para distribuição

No [Google Cloud](https://console.cloud.google.com/apis/library), ative Gmail API, Google Calendar API e YouTube Data API v3. Configure a tela de consentimento e crie um [cliente para computador](https://console.cloud.google.com/auth/clients). Forneça `KORE_GOOGLE_CLIENT_ID` e `KORE_GOOGLE_CLIENT_SECRET` desse cliente no ambiente de empacotamento do Kore. O empacotador gera `resources/google-oauth.json`. Use apenas credenciais de aplicativo instalado, pois os arquivos distribuídos são legíveis. Nunca inclua tokens de contas pessoais ou chaves de servidor.

No Windows, a distribuição de produção também aceita o cliente Desktop em `%LOCALAPPDATA%\Kore\publisher\google-desktop.json` na máquina de empacotamento. As variáveis de ambiente têm prioridade. Não inclua o arquivo no repositório. Em modo de teste, o Google permite apenas contas adicionadas ao público de teste.

Sem configuração do distribuidor, o Kore ainda usa um cliente já salvo no cofre local. Na ausência dos dois, a tela informa a indisponibilidade do login.

As permissões são de leitura. O Google pode exigir nova autorização. Para distribuição pública, confira os [requisitos de verificação](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification).

## Outlook

Instale [Node.js 22 ou superior com npm](https://nodejs.org/) no local padrão do Windows. Clique em **Conectar** e conclua a autorização Microsoft. O Kore instala [Softeria MS 365 MCP](https://github.com/Softeria/ms-365-mcp-server) sob demanda. Políticas da organização podem exigir aprovação de administrador.

## Shopify

O [MCP da mgcrea](https://github.com/mgcrea/mcp-shopify) também requer Node.js e npm. Para uma loja da sua organização, crie e instale um aplicativo no [Dev Dashboard](https://dev.shopify.com/dashboard). Conceda `read_products` para catálogo e `read_orders` para pedidos. O período disponível depende das permissões concedidas.

Clique em **Conectar** na Shopify. Informe o domínio permanente da loja, como `minhaloja.myshopify.com`, o Client ID e o Client secret do app e clique em **Validar**. Não envie chaves pelo chat. O Kore guarda as credenciais localmente e o MCP solicita o token de acesso. Esse [fluxo da Shopify](https://shopify.dev/docs/apps/build/authentication-authorization/client-credentials-grant) exige que loja e aplicativo pertençam à mesma organização. Para instalações em lojas de terceiros é necessário outro fluxo de distribuição e autorização.

## GitHub

Instale o [GitHub CLI](https://cli.github.com/). Ao conectar, o gh copia um código temporário para a área de transferência. Cole-o na página de autorização aberta pelo gh. O Dot pode consultar repositórios, issues e pull requests.

## Conferir e remover

Peça ao Dot “Leia o último e-mail do Gmail e cite a última frase”, “Compare as visualizações dos meus cinco últimos vídeos” ou “Liste os pedidos pagos da minha loja”. O texto de e-mails é carregado em partes quando necessário. Anexos binários ficam fora da leitura.

Use **Desconectar** para retirar o acesso da conexão no Kore. Para revogar permissões no provedor, use o painel de aplicativos autorizados da conta. A desconexão não apaga conversas anteriores.
