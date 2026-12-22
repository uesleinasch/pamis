# Integrações

Todas as integrações são **opcionais** e ficam em **Configurações** (ícone de engrenagem na barra
superior), no grupo *Integrações*. Um ponto ao lado de cada uma mostra o estado: verde (conectada
ou rodando), cinza (desligada) ou vermelho (MCP ligado mas sem conseguir iniciar).

As telas de configuração trazem um guia passo a passo embutido; estas páginas repetem esse guia e
explicam o que cada integração faz e não faz.

| Integração | Direção | Para quê |
| --- | --- | --- |
| [Notion](notion.md) | Pamis → Notion | espelhar tarefas, notas e cadernos num banco do Notion |
| [Google Calendar](google-calendar.md) | Pamis → Google | ver blocos de tempo, agendamentos e prazos na sua agenda |
| [Jira](jira.md) | Jira ↔ Pamis | importar issues atribuídas a você, transicionar status, editar campos, enviar worklog |
| [MCP](mcp.md) | assistente ↔ Pamis | deixar o Claude Code (ou outro cliente MCP) ler e organizar suas tarefas |
| [Ditado (Handy)](handy.md) | Handy → Pamis | falar e ver o texto no campo em que o cursor está |

!!! info "Agenda e cadernos renomeados"
    A agenda **TickTask** no Google e a página **Cadernos TickTask** no Notion passam a se chamar
    **Pamis** e **Cadernos Pamis**, sem trocar de id: os dados continuam no mesmo lugar. O banco
    **GTD APP** do Notion fica com o mesmo nome.
