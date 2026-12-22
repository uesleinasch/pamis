import path from 'path'
import { DB_FILE } from './backupPlan'

export const DEV_USER_DATA_DIR = 'ticktask-dev'
export const LEGACY_USER_DATA_DIR = 'ticktask'
export const USER_DATA_DIR = 'pamis'

export interface UserDataOverrideSource {
  isPackaged: boolean
  env: Record<string, string | undefined>
  appData: string
  exists: (file: string) => boolean
}

// O dev tem pasta própria porque, com a mesma pasta, cairia na trava de instância única (que é
// por pasta) ou mexeria nos dados reais. A pasta ticktask só conta com o banco dentro: o Electron
// cria a pasta do `name` do package.json, vazia, em todo boot, mesmo depois do setPath.
export function resolveUserDataOverride(source: UserDataOverrideSource): string {
  const explicit = source.env.TICKTASK_USER_DATA?.trim()
  if (explicit) return path.resolve(explicit)
  if (!source.isPackaged) return path.join(source.appData, DEV_USER_DATA_DIR)
  const legacy = path.join(source.appData, LEGACY_USER_DATA_DIR)
  if (source.exists(path.join(legacy, DB_FILE))) return legacy
  return path.join(source.appData, USER_DATA_DIR)
}
