import { readdirSync, readFileSync, existsSync } from 'fs'
import { join, relative } from 'path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const ROOT = join(__dirname, '../../..')
const ANTD_DECLARATION = /\/node_modules\/(antd|@rc-component|@ant-design)\//

function runtimeDeprecatedComponents(): Set<string> {
  const dir = join(ROOT, 'node_modules/antd/es')
  const names = new Set<string>()
  for (const entry of readdirSync(dir)) {
    const file = join(dir, entry, 'index.js')
    if (!existsSync(file)) continue
    for (const match of readFileSync(file, 'utf8').matchAll(/The `(\w+)` component is deprecated/g))
      names.add(match[1])
  }
  return names
}

function scanRenderer(): { files: number; findings: string[] } {
  const config = ts.getParsedCommandLineOfConfigFile(
    join(ROOT, 'tsconfig.web.json'),
    {},
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} }
  )
  if (!config) throw new Error('tsconfig.web.json não carregou')
  const program = ts.createProgram(config.fileNames, config.options)
  const checker = program.getTypeChecker()
  const runtime = runtimeDeprecatedComponents()

  const isDeprecated = (symbol: ts.Symbol): boolean => {
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
    return (target.declarations ?? []).some(
      (decl) =>
        ANTD_DECLARATION.test(decl.getSourceFile().fileName) &&
        ts.getJSDocTags(decl).some((tag) => tag.tagName.text === 'deprecated')
    )
  }
  const contextualProps = (owner: ts.Expression | ts.JsxAttributes, name: string): ts.Symbol[] => {
    const type = checker.getContextualType(owner)
    if (!type) return []
    const types = type.isUnion() ? type.types : [type]
    return types.flatMap((t) => t.getProperty(name) ?? [])
  }
  const allDeprecated = (symbols: ts.Symbol[]): boolean =>
    symbols.length > 0 && symbols.every(isDeprecated)

  const files = program
    .getSourceFiles()
    .filter((sf) => sf.fileName.includes('/src/renderer/src/') && !sf.isDeclarationFile)
  const findings: string[] = []
  for (const sf of files) {
    const report = (node: ts.Node, what: string): void => {
      const { line } = sf.getLineAndCharacterOfPosition(node.getStart())
      findings.push(`${relative(ROOT, sf.fileName)}:${line + 1} ${what}`)
    }
    const visit = (node: ts.Node): void => {
      if (ts.isImportSpecifier(node)) {
        const from = node.parent.parent.parent.moduleSpecifier
        const name = (node.propertyName ?? node.name).text
        const symbol = checker.getSymbolAtLocation(node.name)
        if (ts.isStringLiteral(from) && from.text === 'antd' && runtime.has(name))
          report(node, name)
        else if (symbol && isDeprecated(symbol)) report(node, name)
      } else if (ts.isJsxAttribute(node)) {
        const name = node.name.getText()
        if (allDeprecated(contextualProps(node.parent, name))) report(node, name)
      } else if (
        (ts.isPropertyAssignment(node) ||
          ts.isShorthandPropertyAssignment(node) ||
          ts.isMethodDeclaration(node)) &&
        ts.isObjectLiteralExpression(node.parent) &&
        !ts.isComputedPropertyName(node.name)
      ) {
        const name = node.name.getText()
        if (allDeprecated(contextualProps(node.parent, name))) report(node, name)
      } else if (ts.isPropertyAccessExpression(node)) {
        const symbol = checker.getSymbolAtLocation(node.name)
        if (symbol && isDeprecated(symbol)) report(node, node.getText())
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
  }
  return { files: files.length, findings }
}

describe('antd no renderer', () => {
  it('não usa componente nem prop que o antd instalado marca como depreciado', () => {
    const { files, findings } = scanRenderer()
    expect(files).toBeGreaterThan(100)
    expect(findings).toEqual([])
  }, 120_000)
})
