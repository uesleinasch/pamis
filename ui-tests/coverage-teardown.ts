import { writeCoverage } from './coverage'

export default async function teardown(): Promise<void> {
  await writeCoverage()
}
