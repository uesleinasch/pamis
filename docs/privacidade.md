# Privacidade

Atualizada em 07/12/2026.

A Pamis é um app de desktop que guarda tudo no seu computador. Não existe servidor da
Pamis: tarefas, notas, desenhos e tempo ficam no banco local do app, e nada é enviado para nós.
Esse banco fica em `~/.config/pamis/` ou, para quem atualizou do CrafyTask ou do TickTask, em
`~/.config/ticktask/`.

## Conta Google

Conectar o Google é opcional. Ao conectar, o app pede só estas permissões:

| Permissão                     | Para quê                                                                                                    |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `calendar.app.created`        | Criar e manter uma agenda "Pamis" com os eventos das tarefas que você marcar. O app não lê suas outras agendas. |
| `drive.file`                  | Criar e atualizar, na pasta "Pamis", as notas de tarefas e cadernos que você mandar para o Drive. O app só vê os arquivos que ele mesmo criou. |
| `openid` e `userinfo.email`   | Mostrar em Configurações qual conta está conectada.                                                         |

Os dados vão direto do seu computador para as APIs do Google. Eles não passam por servidor da
Pamis, não são vendidos, não são compartilhados com terceiros e não são usados para publicidade
nem para treinar modelos de IA.

O uso e a transferência de informações recebidas das APIs do Google seguem a
[Política de Dados do Usuário dos Serviços de API do Google](https://developers.google.com/terms/api-services-user-data-policy),
incluindo os requisitos de Uso Limitado.

O token de acesso fica cifrado no seu computador (pelo chaveiro do sistema) e não entra nos
backups do app.

## Como desconectar

Em **Configurações → Google → Desconectar**, ou em
[myaccount.google.com/permissions](https://myaccount.google.com/permissions). Desconectar não
apaga o que já foi criado na agenda "Pamis" nem no Drive; você pode apagar por lá.

## Outras integrações

Notion e Jira também são opcionais e usam credenciais que você mesmo informa. Os dados vão do seu
computador direto para esses serviços.

## Contato

Dúvidas ou pedidos sobre privacidade: abra uma issue em
[github.com/uesleinasch/pamis/issues](https://github.com/uesleinasch/pamis/issues).
