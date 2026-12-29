# Google Calendar

Leva para uma agenda do Google os **blocos de tempo**, as **datas agendadas** e os **prazos** das
tarefas que você escolher. A sincronização vai só da Pamis para o Google.

O app cria uma agenda secundária própria, chamada **Pamis**, e só tem permissão sobre as agendas
que ele mesmo criou (escopo `calendar.app.created`): ele não lê nem altera suas outras agendas.

## Conectar

Em **Configurações → Google**, clique em **Conectar com Google**. O navegador abre no login do
Google: entre com a conta cuja agenda vai receber os eventos e permita o acesso à agenda. Na tela
"O Google não verificou este app", clique em **Avançado** → **Acessar Pamis**.

Conectado, a seção mostra a conta e as **Permissões**:

- **Agenda** — a agenda Pamis (escopo `calendar.app.created`).
- **Google Drive** — clique em **Permitir** quando quiser, ou deixe o primeiro envio pedir. O app
  só vê os arquivos que ele mesmo criar no seu Drive (escopo `drive.file`). Com ele, o botão Google
  Drive das notas da tarefa e da página do caderno, e **Enviar ao Google Drive** no menu do
  caderno, mandam o mesmo Markdown do export local (com imagens e desenho) para a pasta
  **Pamis**: `Tarefas/#id Nome/` e `Cadernos/<caderno>/`. A tarefa enviada fica atualizada a
  cada salvamento até você escolher **Parar de atualizar**; **Abrir pasta**, em Permissões, abre a
  pasta no Drive.

Para tirar uma permissão, desconecte a conta: o Google revoga o acesso todo de uma vez. A
[política de privacidade](../privacidade.md) diz o que o app faz com cada permissão.

### Usar um cliente OAuth próprio

Quem prefere um projeto seu no Google Cloud abre **Avançado: usar um cliente OAuth próprio** na
mesma seção. O guia passa por:

1. **Criar um projeto no Google Cloud** — em
   [Novo projeto](https://console.cloud.google.com/projectcreate). Não precisa de faturamento.
2. **Ativar as APIs** — a
   [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com)
   e, para o Drive, a [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com).
3. **Branding** — em [Branding](https://console.cloud.google.com/auth/branding): nome, e-mail de
   suporte, público **External**, e-mail de contato, página inicial, política de privacidade e
   domínio autorizado.

    !!! warning
        Não envie logo: com logo, o Google passa a exigir a verificação do app.

4. **Audience: publicar o app** — em
   [Audience](https://console.cloud.google.com/auth/audience), clique em **Publish app** para o
   status virar *In production*. Não envie para verificação.

    !!! warning
        Em *Testing* o Google derruba o acesso a cada 7 dias.

5. **Criar o client "Desktop app"** — em
   [Clients](https://console.cloud.google.com/auth/clients), escolha **Desktop app**, copie o ID e
   a chave secreta e cole no app. O Google mostra a chave secreta completa só nessa hora.
6. **Conectar com o cliente próprio**.

Trocar entre o cliente da Pamis e um próprio desconecta a conta e cria uma agenda Pamis
nova: cada cliente só enxerga a agenda que ele mesmo criou.

## Escolher o que vai para a agenda

A sincronização é **por tarefa**. No detalhe da tarefa, seção **Agenda**, ligue **Google
Calendar**. Desligar apaga os eventos daquela tarefa.

Para cada tarefa marcada:

| Na Pamis | Na agenda Pamis |
| --- | --- |
| Bloco de tempo | evento com hora |
| Programado para | evento de dia inteiro — ou com hora, se a tarefa tem Início/Fim |
| Prazo | evento de dia inteiro — ou com hora, se o prazo tem hora |
| Tarefa finalizada | o título ganha `✓ ` |
| Tarefa excluída ou desmarcada | os eventos são apagados |

Em **Configurações → Google**, card **Agenda Pamis**, ficam **Sincronizar automaticamente** (atualiza a agenda a
cada mudança nas tarefas marcadas) e **Ressincronizar todas**.

## Limites

- Só envia: editar ou apagar o evento no Google não muda a tarefa (e a próxima sincronização
  recria o evento).
- Desconectar **não** apaga a agenda Pamis no Google.
- O token fica cifrado pelo chaveiro do sistema e **não entra no backup** — em outro computador,
  conecte de novo.

## Agenda que se chamava TickTask

Quem já usava a integração tem uma agenda chamada **TickTask**. Ela é renomeada para **Pamis** no
lugar: é a mesma agenda, com os mesmos eventos e o mesmo compartilhamento. O app troca o nome na
primeira sincronização depois da atualização (ou ao conectar de novo) e só se ela ainda se chamar
TickTask; se você deu outro nome a ela, o nome fica.

A descrição dos eventos passa de `TickTask #id` para `Pamis #id`. Cada evento antigo é atualizado
na próxima vez que a tarefa dele sincronizar; para atualizar todos de uma vez, use
**Ressincronizar todas**.
