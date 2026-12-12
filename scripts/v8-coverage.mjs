#!/usr/bin/env node
// Uso: node scripts/v8-coverage.mjs <dir> [out/main|out/renderer]
// Converte a cobertura V8 crua de <dir>/raw (NODE_V8_COVERAGE do main no e2e, CDP da janela na UI)
// para <dir>/coverage-final.json (istanbul), mapeada pelos sourcemaps de out/ para os arquivos de
// src/. Unit, e2e e UI passam todos pelo ast-v8-to-istanbul, para as instruções serem as mesmas
// nas três fontes. Requer o build com --sourcemap.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import astV8ToIstanbul from 'ast-v8-to-istanbul'
import libCoverage from 'istanbul-lib-coverage'
import { parseAstAsync } from 'vitest/node'

const root = resolve(import.meta.dirname, '..')
const srcDir = `${resolve(root, 'src')}/`

export async function convertV8Coverage(dir, out = 'out/main') {
  const outDir = `${resolve(root, out)}/`
  const rawDir = join(dir, 'raw')
  const map = libCoverage.createCoverageMap({})
  if (!existsSync(rawDir)) return map
  const sources = new Map()
  const load = async (file) => {
    if (!sources.has(file)) {
      const code = readFileSync(file, 'utf8')
      const mapFile = `${file}.map`
      sources.set(
        file,
        existsSync(mapFile)
          ? {
              code,
              sourceMap: JSON.parse(readFileSync(mapFile, 'utf8')),
              ast: await parseAstAsync(code)
            }
          : null
      )
    }
    return sources.get(file)
  }

  for (const name of readdirSync(rawDir).filter((n) => n.endsWith('.json'))) {
    const { result } = JSON.parse(readFileSync(join(rawDir, name), 'utf8'))
    for (const script of result) {
      if (!script.url.startsWith('file://')) continue
      const file = fileURLToPath(script.url)
      if (!file.startsWith(outDir) || !file.endsWith('.js')) continue
      const source = await load(file)
      if (!source) continue
      const data = await astV8ToIstanbul({
        ...source,
        coverage: { url: script.url, functions: script.functions },
        wrapperLength: 0
      })
      for (const [path, fileCoverage] of Object.entries(data)) {
        if (path.startsWith(srcDir)) map.merge({ [path]: fileCoverage })
      }
    }
  }
  return map
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = resolve(process.argv[2] ?? 'coverage/e2e')
  const map = await convertV8Coverage(dir, process.argv[3])
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'coverage-final.json'), JSON.stringify(map.toJSON()))
  console.log(
    `cobertura: ${map.files().length} arquivos de src/ em ${join(dir, 'coverage-final.json')}`
  )
}
