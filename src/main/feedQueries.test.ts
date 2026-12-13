import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import { autoModeAnswer, feedAnswerError, isFeedDeletable } from '@shared/feed'
import type { PublishFeedInput } from '@shared/types'
import type { SqliteLike } from './tagQueries'
import {
  answerFeedItem,
  deleteFeedItems,
  ensureFeedSchema,
  expireDueQuestions,
  expireQuestions,
  feedCounts,
  getFeedItem,
  listFeedItems,
  markFeedRead,
  missingFeedLink,
  pruneFeed,
  publishFeedItem,
  sqlTime,
  syncErrorFeedInput,
  autoBackupFailedFeedInput
} from './feedQueries'

let raw: DatabaseSync
let db: SqliteLike

beforeEach(() => {
  raw = new DatabaseSync(':memory:')
  raw.exec('PRAGMA foreign_keys = ON')
  raw.exec(`
    CREATE TABLE tasks (id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE workflows (id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE projects (id INTEGER PRIMARY KEY);
    CREATE TABLE workflow_runs (id INTEGER PRIMARY KEY, status TEXT NOT NULL DEFAULT 'rodando');
    CREATE TABLE workflow_run_steps (id INTEGER PRIMARY KEY);
    CREATE TABLE agent_teams (id INTEGER PRIMARY KEY, name TEXT, color TEXT);
    CREATE TABLE team_members (id INTEGER PRIMARY KEY, role TEXT, iterative INTEGER NOT NULL DEFAULT 0);
    INSERT INTO tasks VALUES (7, 'Planejar sprint');
    INSERT INTO workflows VALUES (3, 'Revisar PR');
    INSERT INTO projects VALUES (2);
    INSERT INTO workflow_runs (id) VALUES (66);
    INSERT INTO workflow_runs VALUES (68, 'ok');
    INSERT INTO workflow_run_steps VALUES (90);
    INSERT INTO agent_teams VALUES (1, 'Jacto', '#2f7d5b');
    INSERT INTO team_members VALUES (6, 'Designer', 1);
  `)
  db = {
    prepare: (sql) => raw.prepare(sql) as unknown as ReturnType<SqliteLike['prepare']>,
    transaction: (fn) => fn
  }
  ensureFeedSchema(db)
  ensureFeedSchema(db)
})

const age = (id: number, days: number, column = 'read_at'): void => {
  raw.exec(`UPDATE feed_items SET ${column} = datetime('now', '-${days} days') WHERE id = ${id}`)
}

describe('missingFeedLink', () => {
  it('aceita vínculos que existem ou ausentes', () => {
    expect(missingFeedLink(db, {})).toBeNull()
    expect(
      missingFeedLink(db, { task_id: 7, project_id: 2, workflow_id: 3, run_id: 66 })
    ).toBeNull()
  })

  it('aponta o vínculo que não existe', () => {
    expect(missingFeedLink(db, { task_id: 99 })).toBe('Task 99 não existe.')
    expect(missingFeedLink(db, { task_id: 7, project_id: 5 })).toBe('Projeto 5 não existe.')
    expect(missingFeedLink(db, { workflow_id: 8 })).toBe('Workflow 8 não existe.')
    expect(missingFeedLink(db, { run_id: 67 })).toBe('Execução 67 não existe.')
  })
})

describe('publishFeedItem', () => {
  it('grava o item com vínculos, nomes e rota da tarefa', () => {
    const item = publishFeedItem(db, {
      origin: 'time',
      title: '  Designer pergunta  ',
      kind: 'texto',
      task_id: 7,
      workflow_id: 3,
      run_id: 66,
      step_id: 90,
      node_id: 'n4',
      team_id: 1,
      member_id: 6
    })
    expect(item).toMatchObject({
      origin: 'time',
      kind: 'texto',
      title: 'Designer pergunta',
      body: '',
      state: 'aguardando',
      ask_state: 'aguardando',
      task_name: 'Planejar sprint',
      workflow_name: 'Revisar PR',
      team_name: 'Jacto',
      team_color: '#2f7d5b',
      member_role: 'Designer',
      member_iterative: true,
      step_id: 90,
      node_id: 'n4',
      route: '/task/7',
      read_at: null
    })
  })

  it('informativo nasce não lido, sem estado de pergunta; rota explícita vence', () => {
    const item = publishFeedItem(db, {
      origin: 'workflow',
      title: 'Falhou',
      task_id: 7,
      route: '/workflows/runs/66'
    })
    expect(item).toMatchObject({ state: 'nao_lido', ask_state: null, route: '/workflows/runs/66' })
  })

  it('recusa título vazio e origem desconhecida', () => {
    expect(() => publishFeedItem(db, { origin: 'mcp', title: '  ' })).toThrow()
    expect(() => publishFeedItem(db, { origin: 'permissao' as never, title: 'x' })).toThrow()
  })

  it('dedupe_key repetido não grava outro item', () => {
    expect(
      publishFeedItem(db, { origin: 'prazo', title: 'Prazo hoje', dedupe_key: 'k' })
    ).not.toBeNull()
    expect(
      publishFeedItem(db, { origin: 'prazo', title: 'Prazo hoje', dedupe_key: 'k' })
    ).toBeNull()
    expect(feedCounts(db).total).toBe(1)
  })

  it('apagar a tarefa só solta o vínculo', () => {
    const item = publishFeedItem(db, { origin: 'sistema', title: 'Desbloqueada', task_id: 7 })!
    raw.exec('DELETE FROM tasks WHERE id = 7')
    expect(getFeedItem(db, item.id)).toMatchObject({ task_id: null, task_name: null })
  })
})

describe('listFeedItems e feedCounts', () => {
  beforeEach(() => {
    publishFeedItem(db, { origin: 'workflow', title: 'Publicar a release?', kind: 'confirmar' })
    publishFeedItem(db, {
      origin: 'integracao',
      sub_origin: 'Jira',
      title: 'Importação falhou',
      body: 'token 401'
    })
    publishFeedItem(db, { origin: 'prazo', title: 'Prazo hoje', task_id: 7 })
    markFeedRead(db, [3], true)
    raw.exec("UPDATE feed_items SET created_at = '2026-12-01 10:00:00' WHERE id = 1")
  })

  it('ordena do mais novo para o mais antigo', () => {
    expect(listFeedItems(db).map((i) => i.id)).toEqual([3, 2, 1])
  })

  it('filtra por origem, estado, não lidos, busca e período', () => {
    expect(listFeedItems(db, { origin: 'integracao' }).map((i) => i.id)).toEqual([2])
    expect(listFeedItems(db, { state: 'aguardando' }).map((i) => i.id)).toEqual([1])
    expect(listFeedItems(db, { state: 'lido' }).map((i) => i.id)).toEqual([3])
    expect(listFeedItems(db, { state: 'nao_lido' }).map((i) => i.id)).toEqual([2])
    expect(listFeedItems(db, { unread: true }).map((i) => i.id)).toEqual([2, 1])
    expect(listFeedItems(db, { search: '401' }).map((i) => i.id)).toEqual([2])
    expect(listFeedItems(db, { search: 'jira' }).map((i) => i.id)).toEqual([2])
    expect(listFeedItems(db, { search: 'sprint' }).map((i) => i.id)).toEqual([3])
    expect(listFeedItems(db, { search: '%' })).toEqual([])
    expect(listFeedItems(db, { to: '2026-12-02' }).map((i) => i.id)).toEqual([1])
    expect(listFeedItems(db, { from: '2026-12-02T00:00:00.000Z' }).map((i) => i.id)).toEqual([3, 2])
  })

  it('filtra pelas execuções da árvore', () => {
    const linked = publishFeedItem(db, { origin: 'workflow', title: 'Da run', run_id: 66 })
    expect(listFeedItems(db, { run_ids: [66, 67] }).map((i) => i.id)).toEqual([linked.id])
    expect(listFeedItems(db, { run_ids: [] })).toEqual([])
  })

  it('pagina com limit e offset', () => {
    expect(listFeedItems(db, { limit: 1, offset: 1 }).map((i) => i.id)).toEqual([2])
  })

  it('conta total, não lidos e perguntas aguardando', () => {
    expect(feedCounts(db)).toEqual({ total: 3, unread: 2, pending: 1 })
  })

  it('marca um, vários e todos como lido ou não lido', () => {
    expect(markFeedRead(db, [3], true)).toBe(0)
    expect(markFeedRead(db, [1, 2], true)).toBe(2)
    expect(feedCounts(db).unread).toBe(0)
    expect(markFeedRead(db, [2], false)).toBe(1)
    expect(markFeedRead(db, [], true)).toBe(0)
    expect(markFeedRead(db, 'all', false)).toBe(2)
    expect(feedCounts(db).unread).toBe(3)
    expect(markFeedRead(db, 'all', true)).toBe(3)
  })
})

describe('answerFeedItem', () => {
  it('grava a resposta, marca lido e fecha a pergunta', () => {
    const item = publishFeedItem(db, { origin: 'workflow', title: 'Publicar?', kind: 'confirmar' })!
    const answered = answerFeedItem(db, item.id, 'sim')
    expect(answered).toMatchObject({ state: 'respondida', answer: 'sim' })
    expect(answered.answered_at).not.toBeNull()
    expect(answered.read_at).not.toBeNull()
    expect(() => answerFeedItem(db, item.id, 'nao')).toThrow(/não espera resposta/)
  })

  it('recusa resposta fora das opções, item informativo e item inexistente', () => {
    const ask = publishFeedItem(db, { origin: 'workflow', title: 'WebFetch?', kind: 'permissao' })!
    const info = publishFeedItem(db, { origin: 'workflow', title: 'Falhou' })!
    expect(() => answerFeedItem(db, ask.id, 'talvez')).toThrow(/inválida/)
    expect(() => answerFeedItem(db, info.id, 'sim')).toThrow(/não é uma pergunta/)
    expect(() => answerFeedItem(db, 999, 'sim')).toThrow(/não existe/)
  })

  it('texto livre é aparado', () => {
    const ask = publishFeedItem(db, { origin: 'time', title: 'Qual?', kind: 'texto' })!
    expect(answerFeedItem(db, ask.id, '  etiqueta  ').answer).toBe('etiqueta')
  })
})

describe('deleteFeedItems', () => {
  it('apaga informativo, respondida, expirada e aguardando sem execução; guarda a da execução', () => {
    const info = publishFeedItem(db, { origin: 'sistema', title: 'Backup' })!
    const answered = publishFeedItem(db, { origin: 'workflow', title: 'Ok?', kind: 'confirmar' })!
    answerFeedItem(db, answered.id, 'sim')
    const expired = publishFeedItem(db, {
      origin: 'workflow',
      title: 'Prazo?',
      kind: 'confirmar',
      run_id: 66
    })!
    expireQuestions(db, 'run_id', 66, 'Execução encerrada.')
    const loose = publishFeedItem(db, { origin: 'mcp', title: 'Qual?', kind: 'texto' })!
    const running = publishFeedItem(db, {
      origin: 'time',
      title: 'Seguir?',
      kind: 'confirmar',
      run_id: 66
    })!
    expect(isFeedDeletable(running)).toBe(false)
    expect(isFeedDeletable(loose)).toBe(true)
    const ids = [info.id, answered.id, expired.id, loose.id, running.id, 999]
    expect(deleteFeedItems(db, ids)).toBe(4)
    expect(listFeedItems(db).map((i) => i.id)).toEqual([running.id])
    expect(deleteFeedItems(db, [])).toBe(0)
  })
})

describe('pergunta ligada a execução encerrada', () => {
  it('nasce expirada e pode ser apagada; com a execução ativa, espera', () => {
    const late = publishFeedItem(db, {
      origin: 'mcp',
      title: 'Pergunta tardia?',
      kind: 'confirmar',
      run_id: 68
    })!
    expect(late).toMatchObject({
      ask_state: 'expirada',
      expired_reason: 'A execução já tinha terminado.'
    })
    expect(isFeedDeletable(late)).toBe(true)
    expect(deleteFeedItems(db, [late.id])).toBe(1)
    const info = publishFeedItem(db, { origin: 'mcp', title: 'Aviso', run_id: 68 })!
    expect(info.ask_state).toBeNull()
    expect(info.read_at).toBeNull()
    const live = publishFeedItem(db, {
      origin: 'mcp',
      title: 'Ok?',
      kind: 'confirmar',
      run_id: 66
    })!
    expect(live.ask_state).toBe('aguardando')
  })
})

describe('autoModeAnswer', () => {
  it('permite permissão com regra e responde sim à confirmação', () => {
    expect(autoModeAnswer({ kind: 'permissao', permission_rule: 'Bash(npm test)' })).toBe(
      'permitir'
    )
    expect(autoModeAnswer({ kind: 'confirmar', permission_rule: null })).toBe('sim')
  })

  it('deixa o comando destrutivo e a pergunta de texto para o usuário', () => {
    expect(autoModeAnswer({ kind: 'permissao', permission_rule: null })).toBeNull()
    expect(autoModeAnswer({ kind: 'texto', permission_rule: null })).toBeNull()
    expect(autoModeAnswer({ kind: 'informativo', permission_rule: null })).toBeNull()
  })
})

describe('feedAnswerError', () => {
  it('aceita só as opções de cada tipo e texto não vazio', () => {
    expect(feedAnswerError('confirmar', 'nao')).toBeNull()
    expect(feedAnswerError('permissao', 'sempre')).toBeNull()
    expect(feedAnswerError('permissao', 'sim')).not.toBeNull()
    expect(feedAnswerError('texto', '   ')).not.toBeNull()
    expect(feedAnswerError('texto', 'x'.repeat(4001))).not.toBeNull()
    expect(feedAnswerError('informativo', 'sim')).not.toBeNull()
  })
})

describe('pruneFeed', () => {
  it('apaga lidos e respondidos com mais de 30 dias e guarda o resto', () => {
    const oldRead = publishFeedItem(db, { origin: 'sistema', title: 'Backup' })!
    const recentRead = publishFeedItem(db, { origin: 'sistema', title: 'Backup 2' })!
    const oldUnread = publishFeedItem(db, { origin: 'prazo', title: 'Prazo' })!
    const oldPending = publishFeedItem(db, {
      origin: 'workflow',
      title: 'Pergunta',
      kind: 'texto'
    })!
    const oldAnswered = publishFeedItem(db, {
      origin: 'workflow',
      title: 'Ok?',
      kind: 'confirmar'
    })!
    const lateAnswer = publishFeedItem(db, {
      origin: 'workflow',
      title: 'Ok 2?',
      kind: 'confirmar'
    })!
    markFeedRead(db, [oldRead.id, recentRead.id, oldPending.id, lateAnswer.id], true)
    answerFeedItem(db, oldAnswered.id, 'sim')
    answerFeedItem(db, lateAnswer.id, 'nao')
    age(oldRead.id, 31)
    age(recentRead.id, 29)
    age(oldUnread.id, 90, 'created_at')
    age(oldPending.id, 40)
    age(oldAnswered.id, 31)
    age(oldAnswered.id, 31, 'answered_at')
    age(lateAnswer.id, 40)

    expect(pruneFeed(db)).toBe(2)
    expect(
      listFeedItems(db)
        .map((i) => i.id)
        .sort()
    ).toEqual([recentRead.id, oldUnread.id, oldPending.id, lateAnswer.id].sort())
  })
})

describe('syncErrorFeedInput', () => {
  it('agrupa os erros da mesma integração na mesma hora', () => {
    const at = (iso: string): PublishFeedInput => syncErrorFeedInput('Jira', '401', new Date(iso))
    expect(at('2026-12-09T10:05:00Z')).toMatchObject({
      origin: 'integracao',
      sub_origin: 'Jira',
      tone: 'erro',
      route: '/settings?section=jira'
    })
    expect(publishFeedItem(db, at('2026-12-09T10:05:00Z'))).not.toBeNull()
    expect(publishFeedItem(db, at('2026-12-09T10:59:00Z'))).toBeNull()
    expect(publishFeedItem(db, at('2026-12-09T11:00:00Z'))).not.toBeNull()
    expect(
      publishFeedItem(db, syncErrorFeedInput('Notion', 'x', new Date('2026-12-09T11:00:00Z')))
    ).not.toBeNull()
  })
})

describe('autoBackupFailedFeedInput', () => {
  it('[CORE-19] avisa a falha do backup automático uma vez por dia local', () => {
    const at = (h: number, day = 9): PublishFeedInput =>
      autoBackupFailedFeedInput('pasta desmontada', new Date(2026, 11, day, h, 30))
    expect(at(1)).toMatchObject({
      origin: 'sistema',
      tone: 'erro',
      body: 'pasta desmontada',
      route: '/settings?section=backup'
    })
    expect(publishFeedItem(db, at(1))).not.toBeNull()
    for (let h = 2; h < 24; h++) expect(publishFeedItem(db, at(h))).toBeNull()
    expect(publishFeedItem(db, at(0, 10))).not.toBeNull()
  })
})

describe('expirar perguntas', () => {
  const ask = (extra: Partial<PublishFeedInput> = {}): number =>
    (
      publishFeedItem(db, { origin: 'workflow', kind: 'confirmar', title: 'Ok?', ...extra }) as {
        id: number
      }
    ).id

  it('expira só as perguntas aguardando da run ou do passo', () => {
    const a = ask({ run_id: 66, step_id: 90 })
    const b = ask()
    publishFeedItem(db, { origin: 'workflow', title: 'aviso', run_id: 66 })
    expect(expireQuestions(db, 'run_id', 66, 'A execução foi cancelada.')).toBe(1)
    expect(getFeedItem(db, a)).toMatchObject({
      state: 'expirada',
      expired_reason: 'A execução foi cancelada.'
    })
    expect(getFeedItem(db, b)?.state).toBe('aguardando')
    expect(expireQuestions(db, 'step_id', 90, 'x')).toBe(0)
    expect(() => answerFeedItem(db, a, 'sim')).toThrow(/expirada/)
  })

  it('expira as de prazo vencido e devolve os itens', () => {
    const now = new Date('2026-12-09T12:00:00Z')
    const due = ask({ expires_at: sqlTime(new Date('2026-12-09T11:59:00Z')), run_id: 66 })
    ask({ expires_at: sqlTime(new Date('2026-12-09T13:00:00Z')) })
    ask()
    const expired = expireDueQuestions(db, 'O prazo venceu.', now)
    expect(expired.map((i) => [i.id, i.state, i.run_id])).toEqual([[due, 'expirada', 66]])
    expect(expireDueQuestions(db, 'O prazo venceu.', now)).toEqual([])
  })

  it('lista por run', () => {
    ask({ run_id: 66 })
    ask()
    expect(listFeedItems(db, { run_id: 66 }).map((i) => i.run_id)).toEqual([66])
  })
})
