import { app } from 'electron'

type E2eUrl = 'PAMIS_E2E_NOTION_URL' | 'PAMIS_E2E_JIRA_URL' | 'PAMIS_E2E_GOOGLE_URL'

// Só fora do app empacotado: na instalação real a variável não pode desviar credenciais.
export function e2eBaseUrl(name: E2eUrl): string | undefined {
  return app?.isPackaged === false ? process.env[name] || undefined : undefined
}

export function e2eFetch(name: E2eUrl): typeof fetch {
  const base = e2eBaseUrl(name)
  if (!base) return fetch
  return (input, init) => fetch(String(input).replace(/^https:\/\/[^/]+/, base), init)
}

/** O e2e encurta a espera antes de a delegação estacionar; fora dele, null. */
export function e2eDelegationParkMs(): number | null {
  const ms = app?.isPackaged === false ? Number(process.env.PAMIS_E2E_DELEGATION_PARK_MS) : NaN
  return ms > 0 ? ms : null
}
