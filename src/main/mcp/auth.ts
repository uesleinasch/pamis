import { timingSafeEqual } from 'crypto'
import { generateToken } from './config'

export interface StepIdentity {
  runId: number
  stepId: number
  memberId: number | null
  teamId: number | null
  depth: number
  iterative?: boolean
}

export type McpCaller = { kind: 'user' } | ({ kind: 'step' } & StepIdentity)

export interface StepTokenRegistry {
  issue: (identity: StepIdentity) => string
  revoke: (token: string) => void
  resolve: (token: string) => StepIdentity | null
}

export function isAuthorized(header: string | undefined, token: string): boolean {
  if (!header || token.length === 0) return false
  if (!header.startsWith('Bearer ')) return false

  const provided = Buffer.from(header.slice('Bearer '.length))
  const expected = Buffer.from(token)
  if (provided.length !== expected.length) return false

  return timingSafeEqual(provided, expected)
}

export function createStepTokenRegistry(makeToken = generateToken): StepTokenRegistry {
  const tokens = new Map<string, StepIdentity>()
  return {
    issue(identity) {
      const token = makeToken()
      tokens.set(token, identity)
      return token
    },
    revoke(token) {
      tokens.delete(token)
    },
    resolve(token) {
      return tokens.get(token) ?? null
    }
  }
}

/** Tokens dos passos em execução: só em memória, válidos enquanto o passo roda. */
export const stepTokens = createStepTokenRegistry()

export function resolveCaller(
  header: string | undefined,
  userToken: string,
  registry: StepTokenRegistry = stepTokens
): McpCaller | null {
  if (isAuthorized(header, userToken)) return { kind: 'user' }
  if (!header?.startsWith('Bearer ')) return null
  const identity = registry.resolve(header.slice('Bearer '.length))
  return identity ? { kind: 'step', ...identity } : null
}
