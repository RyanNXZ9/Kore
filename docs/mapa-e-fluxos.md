# Mapa e fluxos no Kore Desktop

## Rede neural

Abra o ícone da rede na barra superior. Com o mapeamento automático ativo, o painel mostra uma sequência de chamadas encontrada no projeto e as ligações entre pastas e pacotes. Leia uma seta como “o arquivo da esquerda importa o da direita”. Expanda a ligação para localizar os arquivos.

O mapa também procura projetos irmãos cadastrados com mapeamento ativo quando um caminho relativo ou nome de pacote importado aponta para eles. Não é preciso ativar uma tela de comparação. O modo manual continua disponível por projeto.

Arraste os pontos para reposicioná-los. Os demais se afastam e se acomodam conforme as ligações. Arraste o fundo para navegar e use a roda para ampliar. A porcentagem restaura a posição. O mapa reduz o número de pontos visíveis em projetos grandes. A busca usa o índice e pode localizar arquivos que ficaram fora da visão geral.

Clique em um arquivo para ler seu **Resumo · Markdown** e o trecho do código. O campo abaixo do resumo mostra o caminho do arquivo em `%LOCALAPPDATA%\Kore\redes\<projeto>\markdown`. Cada arquivo indexado recebe um Markdown com símbolos, chamadas e ligações. Se editar o Markdown no disco, o Kore preserva a edição nas próximas varreduras. Edite as notas pessoais na aba Notas. Elas têm cópias Markdown geradas automaticamente na subpasta `notas`.

Em **Fluxo**, acompanhe os ramos encontrados, clique em uma função para rastrear suas chamadas e use **Reproduzir** para percorrer o caminho. Para investigar um trecho específico, fixe uma origem em **Início** e escolha o destino. O índice usa a estrutura sintática do Python e análise textual para outros formatos. Ele não executa o programa. Chamadas dinâmicas, bibliotecas externas, callbacks e nomes ambíguos podem ficar sem ligação ou ter relações imprecisas.

A ferramenta de IA `kore_project_map` consulta o índice em páginas. A indexação se aplica a formatos reconhecidos de código, configuração e documentação. Dependências instaladas, saídas de compilação, pastas ocultas, links simbólicos e arquivos minificados são ignorados. O painel indica falhas de leitura e arquivos acima de 8 MB ou binários.

## n8n 3.6.0

Na barra superior, clique no ícone de fluxo ao lado da rede. O Kore prepara localmente o motor e o editor incluídos. A primeira abertura pode levar alguns minutos. Em instalações novas, o Kore prepara a identidade interna do n8n, protege as credenciais no Windows e abre a lista de fluxos. O Dot usa a mesma sessão. Uma conta criada manualmente antes desta atualização é preservada. Se a sessão antiga expirar, entre nessa conta pela aba n8n.

O Dot pode listar, consultar, criar, editar e executar fluxos. Uma janela local pede autorização para criar, editar ou executar. Exemplo de sequência no chat do Dot

- “Crie um fluxo manual chamado Revisão que use o nó Kore Dot para criar uma tarefa de revisar os testes.”
- “Troque o texto da tarefa para revisar os módulos de importação.”
- “Execute Revisão e confira o resultado da execução.”

No editor, você também pode importar o [fluxo de exemplo](./Kore-Dot.n8n.json). O nó **Kore Dot** aceita tarefa, nota e evento. Informe uma data para eventos. Para consultar uma conta do Kore, adicione o nó **Kore Conectores**, escolha a conta e selecione a operação. A lista vem de **Contas & MCP**. O nó usa as mesmas permissões de leitura do Dot. Desconectar ou desativar uma conta no Kore interrompe as próximas consultas. Reconecte pelo Kore se a autorização do provedor expirar.

- Gmail e Outlook permitem pesquisar e ler mensagens pelo ID.
- Google Agenda permite buscar eventos por período.
- YouTube oferece canal, vídeos e playlists.
- Shopify oferece loja, produtos, coleções e pedidos.
- GitHub oferece perfil, repositórios, issues, pull requests e notificações.

Os nós próprios de terceiros do n8n mantêm suas credenciais independentes. Para reaproveitar a conexão do Kore em um fluxo anterior, escolha Kore Conectores na etapa de consulta. O histórico de execução do n8n pode incluir os dados retornados pelas contas.

Os dados da versão 3 ficam em `%LOCALAPPDATA%\Kore\workflows\data-3`. A versão 2 usa outra pasta. Para transferir fluxos da versão 2, importe o JSON exportado naquela instância. As portas locais são 5689 e 5690. O motor inicia ao abrir o editor ou chamar a ferramenta do Dot e fica ativo até encerrar o Kore. Webhooks externos exigem conectividade com a instância. Recursos licenciados, Kafka e o executor Python têm requisitos adicionais.


## WhatsApp por QR

Em **Contas & MCP → WhatsApp → Vincular por QR**, leia o código pelo menu **Aparelhos conectados** do celular. A integração comunitária Baileys usa o vínculo do aparelho. A sessão fica no cofre do Kore. As mensagens recentes de conversas individuais ficam em memória durante a sessão, até 1.500 textos. A sincronização inicial depende do telefone.

No Dot, peça para listar conversas recentes ou buscar um texto. No n8n, selecione **Kore Conectores → WhatsApp**. Use o campo `chat` de uma conversa como destino ou informe um telefone com DDI. Cada envio exige confirmação no Kore Desktop aberto.

Novos exemplos usam o nó Kore Conectores desativado. Para adaptar uma cópia anterior, substitua o último nó por **Kore Conectores → WhatsApp → Enviar texto com confirmação**. Use `{{ $json.destinatario }}` no telefone e `{{ $json.mensagem }}` no texto. O nó oficial WhatsApp Business Cloud continua usando as credenciais da Meta.
