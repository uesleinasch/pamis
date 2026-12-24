#!/usr/bin/env node
// Uso: node scripts/v8-coverage.mjs <dir> [out/main|out/renderer]
// Converte a cobertura V8 crua de <dir>/raw (NODE_V8_COVERAGE do main e da ponte; na UI, também o CDP)
// para <dir>/coverage-final.json (istanbul), mapeada pelos sourcemaps de out/ para os arquivos de
// src/. Unit, e2e e UI passam todos pelo ast-v8-to-istanbul, para as instruções serem as mesmas
// nas três fontes. Requer o build com --sourcemap.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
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
  const outFiles = readdirSync(outDir, { recursive: true })
    .filter((name) => name.endsWith('.js'))
    .map((name) => join(outDir, name))
  const lengths = new Map()
  const lengthOf = (file) => {
    if (!lengths.has(file)) lengths.set(file, readFileSync(file, 'utf8').length)
    return lengths.get(file)
  }
  // Dois scripts de out/ rodam sem a URL do arquivo: o worker do modo código (o main lê o bundle e
  // o roda com eval: true, URL "[worker eval]") e a ponte stdio (o app a copia para o userData, que
  // o e2e apaga antes desta conversão). O script vira o arquivo de out/ de mesmo tamanho.
  const fileOf = (script) => {
    let candidates
    if (script.url === '[worker eval]') candidates = outFiles
    else if (script.url.startsWith('file://')) {
      const file = fileURLToPath(script.url)
      if (file.startsWith(outDir)) return file.endsWith('.js') ? file : null
      candidates = outFiles.filter((f) => basename(f) === basename(file))
    } else return null
    const length = Math.max(...script.functions.flatMap((f) => f.ranges.map((r) => r.endOffset)))
    const matches = candidates.filter((f) => lengthOf(f) === length)
    return matches.length === 1 ? matches[0] : null
  }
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
      const file = fileOf(script)
      if (!file) continue
      const source = await load(file)
      if (!source) continue
      const data = await astV8ToIstanbul({
        ...source,
        coverage: { url: pathToFileURL(file).href, functions: script.functions },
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
