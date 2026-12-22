# Instalação

A Pamis é distribuída só para **Linux**, em dois formatos. Os dois saem de cada versão publicada
em [github.com/uesleinasch/pamis/releases](https://github.com/uesleinasch/pamis/releases),
com o nome `pamis-<versão>.deb` e `pamis-<versão>.AppImage`.

| Formato | Para quem | Atualização |
| --- | --- | --- |
| `.deb` | Debian, Ubuntu, Linux Mint, Pop!_OS e derivados | instale o `.deb` novo por cima |
| AppImage | qualquer distribuição, sem instalar nada no sistema | baixe o arquivo novo e troque o antigo |

!!! tip "Qual escolher?"
    No Ubuntu e derivados, prefira o `.deb`: ele instala o perfil AppArmor que o sandbox do
    Chromium precisa no Ubuntu 24.04+, cria o atalho no menu e o comando `ticktask` no terminal.

## Pacote `.deb`

=== "Terminal"

    ```bash
    # troque 3.25.0 pela versão que você baixou
    sudo apt install ./pamis-3.25.0.deb
    ```

=== "Interface gráfica"

    Dê dois cliques no arquivo `.deb` e confirme a instalação no instalador de pacotes da sua
    distribuição.

O que o pacote instala:

- o app em `/opt/TickTask App/`;
- o comando `ticktask` em `/usr/bin` (via `update-alternatives`);
- a entrada **Pamis** no menu de aplicativos;
- no Ubuntu 24.04+, um perfil AppArmor em `/etc/apparmor.d/pamis` (veja abaixo).

Para remover: `sudo apt remove pamis`. Remover o pacote **não** apaga seus dados.

!!! info "Por que a pasta e o comando ainda se chamam `ticktask`?"
    O pacote se chama `pamis` e declara que substitui o antigo `ticktask` (`Replaces`, `Conflicts`
    e `Provides`): instalar o `pamis` remove o `ticktask` na mesma operação. O executável, a pasta
    `/opt/TickTask App` e a pasta de dados continuam com o nome antigo, para que atalhos, autostart,
    registro do MCP e dados sigam funcionando sem migrar nada. O nome que você vê na tela é Pamis.

## AppImage

```bash
chmod +x pamis-3.25.0.AppImage
./pamis-3.25.0.AppImage
```

O AppImage precisa da biblioteca FUSE 2. Se ele não abrir com um erro sobre `libfuse.so.2`:

```bash
sudo apt install libfuse2t64   # Ubuntu 24.04+
sudo apt install libfuse2      # Ubuntu 22.04 e anteriores
```

## Ubuntu 24.04+: AppArmor e o sandbox do Chromium

A partir do Ubuntu 24.04 o kernel vem com `kernel.apparmor_restrict_unprivileged_userns=1`: um
processo só pode criar *user namespaces* — que o sandbox do Chromium usa — se um perfil AppArmor
liberar isso. Sem o perfil, o app aborta logo ao abrir.

**Com o `.deb` isso já está resolvido.** O script de pós-instalação
(`build/linux/after-install.sh`) grava um perfil em `/etc/apparmor.d/pamis` que só concede
`userns` ao executável em `/opt/TickTask App/ticktask` e o carrega com `apparmor_parser`. Se não
for possível carregar o perfil, o script cai para o `chrome-sandbox` com SUID, que também funciona.

**Com o AppImage** não há etapa de instalação, então nada disso acontece. Se o AppImage fechar
logo ao abrir (no terminal aparece algo sobre *sandbox* ou *namespace*), escolha uma saída:

- use o `.deb` (recomendado no Ubuntu);
- ou rode sem o sandbox do Chromium, aceitando a perda dessa camada de isolamento:

    ```bash
    ./pamis-3.25.0.AppImage --no-sandbox
    ```

## Primeira execução

- O app abre na tela **Tarefas**, com o Inbox vazio e oito contextos padrão já criados
  (`@computador`, `@telefone`, `@reunião`, `@email`, `@leitura`, `@compras`, `@casa`,
  `@escritório`).
- **Fechar a janela não encerra o app**: ele continua no ícone da bandeja, com timers e servidor
  MCP rodando. Para sair de verdade, use **Sair** no menu da bandeja.
- Em **Configurações → Geral** você pode ligar **Iniciar a Pamis com o sistema**: o app sobe
  direto na bandeja ao fazer login, sem abrir janela.

## Onde ficam os dados

Tudo fica na pasta de dados do app. Numa instalação nova ela é `~/.config/pamis/`. Quem já usava
o CrafyTask ou o TickTask continua em `~/.config/ticktask/`: ao abrir, a Pamis usa essa pasta se
ela tiver o banco (`ticktask.db`) e não move nada. Sem o banco ali, usa a `pamis`.

```
~/.config/pamis/         # ou ~/.config/ticktask/, em quem atualizou
├── ticktask.db          # banco SQLite (tarefas, projetos, tempo, cadernos…)
├── notes-assets/        # imagens coladas nas notas
├── drawings/            # PNG gerado de cada desenho
├── notion-config.json   # integração com o Notion
├── gcal-config.json     # integração com o Google Calendar (token cifrado)
├── jira-config.json     # integração com o Jira (token cifrado)
├── mcp-config.json      # porta e token do servidor MCP
└── mcp-bridge.js        # ponte stdio do MCP, recopiada a cada inicialização
```

Uma pasta `~/.config/ticktask/` vazia pode aparecer também numa instalação nova: o Electron a
cria a cada inicialização. Ela não guarda nada e pode ser ignorada.

A variável de ambiente `TICKTASK_USER_DATA=<pasta>` troca a pasta de dados em qualquer build — útil
para testar com um banco separado. Veja [Backup e restauração](guias/backup.md) para guardar essa
pasta com segurança.

## Atualizar a partir do CrafyTask ou do TickTask

A Pamis é o CrafyTask (antes TickTask) com outro nome. A atualização é direta:

1. (Recomendado) Faça um backup em **Configurações → Backup → Fazer backup agora**.
2. Feche o app pelo ícone da bandeja → **Sair**.
3. Instale o `.deb` novo por cima (`sudo apt install ./pamis-<versão>.deb`). O pacote
   agora se chama `pamis` e substitui o `ticktask`: o apt remove o antigo e instala o novo na
   mesma operação, sem tocar na pasta de dados. Quem usava AppImage só troca o arquivo.
   Depois disso o `dpkg -l` ainda lista o `ticktask` com o estado `rc` (só o registro do pacote
   removido); `sudo apt purge ticktask` limpa esse registro sem afetar a Pamis.
4. Abra a Pamis. Tarefas, tempo registrado, notas, desenhos, cadernos e integrações estão lá.

Os dados são mantidos porque a Pamis continua na pasta `~/.config/ticktask/` quando encontra o
banco nela. Só uma instalação nova, sem esse banco, usa `~/.config/pamis/`. O resto do que
identifica os dados também não mudou:

| Item | Nome (não muda) |
| --- | --- |
| Pasta de dados de quem atualizou | `~/.config/ticktask/` (no modo de desenvolvimento, `~/.config/ticktask-dev/`) |
| Banco | `ticktask.db` |
| Variável para trocar a pasta | `TICKTASK_USER_DATA` |
| Esquema das imagens nas notas | `ticktask-asset://` |
| Executável e pasta do app | `ticktask` em `/opt/TickTask App/` (o pacote deb passou a se chamar `pamis`) |
| Script de backup | `scripts/ticktask-backup.sh` |
| Banco no Notion | "GTD APP" |

Por isso as integrações continuam funcionando sem reconfigurar: o Notion segue escrevendo no mesmo
banco e o Google na mesma agenda. A agenda do Google e a raiz dos cadernos no Notion são
renomeadas para **Pamis** e **Cadernos Pamis** no lugar, sem trocar de id.

O servidor MCP é a exceção: agora se registra como `pamis`. Quem registrou com o nome antigo
(`crafytask` ou `ticktask`) migra pelo botão **Migrar para pamis** em **Configurações → Servidor
MCP**, que mantém a porta e o token (ver [MCP](integracoes/mcp.md#migrar-do-nome-antigo)).
