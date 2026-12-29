import { app } from 'electron'
import { existsSync, mkdirSync } from 'fs'
import { promises as fs } from 'fs'
import path from 'path'
import type { NotesOwner } from '@shared/types'
import { getTaskDrawing, notebookDb, updateTaskDrawing } from './database'
import { createDrawingStore, type DrawingSave, type DrawingSaveResult } from './drawingStore'
import { getPage, updatePageDrawing } from './notebookQueries'

const DIR_NAME = 'drawings'

function drawingsDir(owner: NotesOwner): string {
  const root = path.join(app.getPath('userData'), DIR_NAME)
  const dir = owner.kind === 'page' ? path.join(root, 'pages') : root
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

export function drawingPreviewPath(owner: NotesOwner): string {
  return path.join(drawingsDir(owner), `${owner.id}.png`)
}

export async function readDrawingPreview(owner: NotesOwner): Promise<Buffer | null> {
  const filePath = drawingPreviewPath(owner)
  if (!existsSync(filePath)) return null
  return fs.readFile(filePath)
}

export async function deleteDrawingPreview(owner: NotesOwner): Promise<void> {
  await fs.rm(drawingPreviewPath(owner), { force: true })
}

export function readOwnerDrawing(owner: NotesOwner): string | null | undefined {
  if (owner.kind === 'task') return getTaskDrawing(owner.id)
  const page = getPage(notebookDb(), owner.id)
  return page ? (page.drawing ?? null) : undefined
}

const store = createDrawingStore({
  read: readOwnerDrawing,
  write: (owner, drawing) =>
    owner.kind === 'task'
      ? updateTaskDrawing(owner.id, drawing)
      : updatePageDrawing(notebookDb(), owner.id, drawing),
  previewPath: drawingPreviewPath,
  writeFile: (file, bytes) => fs.writeFile(file, Buffer.from(bytes)),
  rename: (from, to) => fs.rename(from, to),
  remove: (file) => fs.rm(file, { force: true })
})

export function saveOwnerDrawing(
  owner: NotesOwner,
  input: DrawingSave
): Promise<DrawingSaveResult> {
  return store.save(owner, input)
}
