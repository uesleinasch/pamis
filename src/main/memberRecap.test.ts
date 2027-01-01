import { describe, expect, it } from 'vitest'
import type { WorkflowNode } from '@shared/types'
import {
  MEMBER_RECAP_CHARS,
  MEMBER_RECAP_MAX_STEPS,
  keepEnd,
  memberRecap,
  takesMemberRecap,
  withMemberRecap
} from './memberRecap'

const node = (type: WorkflowNode['type'], session?: WorkflowNode['session']): WorkflowNode => ({
  id: 'n',
  type,
  position: { x: 0, y: 0 },
  member_id: 1,
  session
})

describe('takesMemberRecap', () => {
  it('só o nó Membro no padrão recebe o resumo', () => {
    expect(takesMemberRecap(node('membro'))).toBe(true)
    expect(takesMemberRecap(node('membro', 'padrao'))).toBe(true)
    expect(takesMemberRecap(node('membro', 'continuar'))).toBe(false)
    expect(takesMemberRecap(node('membro', 'bifurcar'))).toBe(false)
    expect(takesMemberRecap(node('membro', 'nova'))).toBe(false)
    expect(takesMemberRecap(node('agente'))).toBe(false)
    expect(takesMemberRecap(node('instrucao'))).toBe(false)
    expect(takesMemberRecap(node('membro'), 'nova')).toBe(true)
    expect(takesMemberRecap(node('membro'), 'continuar')).toBe(false)
  })
})

describe('keepEnd', () => {
  it('texto curto passa inteiro, sem espaço nas pontas', () => {
    expect(keepEnd('  relatório  ')).toBe('relatório')
  })

  it('texto longo perde o começo e fica com o fim', () => {
    const text = `${'a'.repeat(MEMBER_RECAP_CHARS)}FIM`
    const kept = keepEnd(text)
    expect(kept.startsWith('[… começo cortado]\n')).toBe(true)
    expect(kept.endsWith('aFIM')).toBe(true)
    expect(kept.split('\n')[1]).toHaveLength(MEMBER_RECAP_CHARS)
  })

  it('não corta um emoji ao meio', () => {
    const kept = keepEnd(`x😀${'b'.repeat(4)}`, 5)
    expect(kept).toBe('[… começo cortado]\nbbbb')
  })
})

describe('memberRecap', () => {
  it('sem passo anterior com saída, não há resumo e o prompt fica igual', () => {
    expect(memberRecap([])).toBeNull()
    expect(memberRecap([{ id: 3, output: '   ' }])).toBeNull()
    expect(withMemberRecap('Faça X', [])).toBe('Faça X')
  })

  it('põe o resumo no começo, com o id de cada passo, do mais antigo ao mais novo', () => {
    const prompt = withMemberRecap('Corrija o que o QA achou', [
      { id: 4, output: 'Implementei o CSV.' },
      { id: 9, output: 'Ajustei o separador.' }
    ])
    expect(prompt).toBe(
      [
        '## O que você já entregou nesta execução',
        'Esta é uma sessão nova. Seus passos anteriores nesta execução terminaram com estas saídas:',
        '### Passo 4\nImplementei o CSV.',
        '### Passo 9\nAjustei o separador.',
        '## Pedido de agora',
        'Corrija o que o QA achou'
      ].join('\n\n')
    )
  })

  it('fica só com os passos mais recentes', () => {
    const steps = Array.from({ length: MEMBER_RECAP_MAX_STEPS + 2 }, (_, i) => ({
      id: i + 1,
      output: `saída ${i + 1}`
    }))
    const recap = memberRecap(steps) as string
    expect(recap).not.toContain('### Passo 2\n')
    expect(recap).toContain('### Passo 3\n')
    expect(recap).toContain(`### Passo ${MEMBER_RECAP_MAX_STEPS + 2}\n`)
  })
})
