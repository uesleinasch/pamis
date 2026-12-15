// Em AppImage o process.execPath aponta para o volume temporário montado (/tmp/.mount_*), que
// some quando o processo sai; APPIMAGE guarda o caminho real do arquivo distribuído.
export function launcherPath(
  env: NodeJS.ProcessEnv = process.env,
  execPath: string = process.execPath
): string {
  return env.APPIMAGE || execPath
}
