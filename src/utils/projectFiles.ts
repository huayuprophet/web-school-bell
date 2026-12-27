import type { AudioFileEntry, ConfigFileEntry } from '@/types/bell'
import { configPriority, isAudioFile, isConfigFile, normalizePath } from '@/utils/config'

const IGNORED_DIRS = new Set(['node_modules', '.git', 'dist', '.vscode', '.idea'])
const MAX_SCAN_ENTRIES = 3000
const MAX_SCAN_DEPTH = 6

export interface ProjectScanResult {
  folderName: string
  audioFiles: AudioFileEntry[]
  configFiles: ConfigFileEntry[]
}

export interface FallbackFile {
  path: string
  file: File
}

export function isDirectoryPickerSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function'
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

export async function pickProjectFolder(): Promise<FileSystemDirectoryHandle | null> {
  if (!isDirectoryPickerSupported() || !window.showDirectoryPicker) {
    return null
  }
  try {
    return await window.showDirectoryPicker({ id: 'web-school-bell', mode: 'readwrite' })
  } catch (error) {
    if (isAbortError(error)) return null
    throw error
  }
}

export async function ensurePermission(
  handle: FileSystemDirectoryHandle,
  mode: 'read' | 'readwrite' = 'read',
): Promise<PermissionState> {
  if (typeof handle.queryPermission !== 'function') return 'granted'
  const current = await handle.queryPermission({ mode })
  if (current === 'granted') return 'granted'
  if (typeof handle.requestPermission === 'function') {
    return handle.requestPermission({ mode })
  }
  return current
}

export async function scanProjectFolder(
  handle: FileSystemDirectoryHandle,
): Promise<ProjectScanResult> {
  const audioFiles: AudioFileEntry[] = []
  const configFiles: ConfigFileEntry[] = []
  let count = 0

  async function walk(dir: FileSystemDirectoryHandle, prefix: string, depth: number) {
    if (depth > MAX_SCAN_DEPTH || count >= MAX_SCAN_ENTRIES) return
    for await (const [name, entry] of dir.entries()) {
      if (count >= MAX_SCAN_ENTRIES) break
      if (name.startsWith('.') || IGNORED_DIRS.has(name.toLowerCase())) continue
      count += 1
      const path = normalizePath(prefix ? `${prefix}/${name}` : name)
      if (entry.kind === 'directory') {
        await walk(entry as FileSystemDirectoryHandle, path, depth + 1)
      } else if (entry.kind === 'file') {
        try {
          const file = await (entry as FileSystemFileHandle).getFile()
          if (isAudioFile(name)) {
            audioFiles.push({ path, name, size: file.size, file })
          } else if (isConfigFile(name)) {
            configFiles.push({ path, name, file })
          }
        } catch {
          // 忽略无法读取的单个文件
        }
      }
    }
  }

  await walk(handle, '', 0)
  audioFiles.sort((a, b) => a.path.localeCompare(b.path, 'zh-CN'))
  configFiles.sort((a, b) => configPriority(a.name) - configPriority(b.name) || a.path.localeCompare(b.path))
  return { folderName: handle.name, audioFiles, configFiles }
}

export async function readConfigFiles(
  configFiles: ConfigFileEntry[],
): Promise<{ raw: unknown; configPath: string } | null> {
  for (const entry of configFiles) {
    try {
      const text = await entry.file.text()
      if (!text.trim()) continue
      return { raw: JSON.parse(text) as unknown, configPath: entry.path }
    } catch {
      // 跳过格式错误的配置文件，尝试下一个候选
    }
  }
  return null
}

async function getParentDirectory(
  root: FileSystemDirectoryHandle,
  relativePath: string,
  create: boolean,
): Promise<{ dir: FileSystemDirectoryHandle; fileName: string }> {
  const parts = normalizePath(relativePath).split('/').filter(Boolean)
  const fileName = parts.pop()
  if (!fileName) throw new Error('无效的文件路径')
  let dir = root
  for (const part of parts) {
    dir = await dir.getDirectoryHandle(part, { create })
  }
  return { dir, fileName }
}

export async function writeTextFile(
  root: FileSystemDirectoryHandle,
  relativePath: string,
  content: string,
): Promise<void> {
  const { dir, fileName } = await getParentDirectory(root, relativePath, true)
  const fileHandle = await dir.getFileHandle(fileName, { create: true })
  const writable = await fileHandle.createWritable()
  try {
    await writable.write(content)
    await writable.close()
  } catch (error) {
    await writable.abort().catch(() => undefined)
    throw error
  }
}

export async function writeAudioFile(
  root: FileSystemDirectoryHandle,
  file: File,
  targetDir = 'bells',
): Promise<string> {
  const safeName = file.name.replace(/[\\/:*?"<>|]/g, '_')
  const { dir } = await getParentDirectory(root, targetDir, true)
  let fileName = safeName
  let suffix = 1
  const dot = safeName.lastIndexOf('.')
  const base = dot > 0 ? safeName.slice(0, dot) : safeName
  const ext = dot > 0 ? safeName.slice(dot) : ''
  while (true) {
    try {
      await dir.getFileHandle(fileName)
      fileName = `${base} (${suffix++})${ext}`
    } catch {
      break
    }
  }
  const fileHandle = await dir.getFileHandle(fileName, { create: true })
  const writable = await fileHandle.createWritable()
  try {
    await writable.write(file)
    await writable.close()
  } catch (error) {
    await writable.abort().catch(() => undefined)
    throw error
  }
  return normalizePath(`${normalizePath(targetDir)}/${fileName}`)
}

/** 不支持 showDirectoryPicker 时的只读降级：通过 webkitdirectory 选择文件夹。 */
export function pickFilesWithInput(): Promise<{ folderName: string; files: FallbackFile[] } | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.setAttribute('webkitdirectory', '')
    input.style.display = 'none'
    document.body.appendChild(input)

    const cleanup = () => {
      input.remove()
    }

    input.onchange = () => {
      const fileList = input.files
      cleanup()
      if (!fileList || fileList.length === 0) {
        resolve(null)
        return
      }
      const files: FallbackFile[] = []
      for (const file of Array.from(fileList)) {
        const relative = normalizePath(
          (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
        )
        const segments = relative.split('/')
        if (segments.length > 1) segments.shift()
        files.push({ path: normalizePath(segments.join('/')), file })
      }
      const firstPath = (fileList[0] as File & { webkitRelativePath?: string }).webkitRelativePath
      const folderName = firstPath ? firstPath.split('/')[0] || '项目文件夹' : '项目文件夹'
      resolve({ folderName, files })
    }
    input.onerror = () => {
      cleanup()
      reject(new Error('读取文件夹失败'))
    }
    input.click()
  })
}

export function buildFallbackScan(
  folderName: string,
  files: FallbackFile[],
): ProjectScanResult {
  const audioFiles: AudioFileEntry[] = []
  const configFiles: ConfigFileEntry[] = []
  for (const { path, file } of files) {
    const name = path.split('/').pop() ?? file.name
    if (isAudioFile(name)) {
      audioFiles.push({ path, name, size: file.size, file })
    } else if (isConfigFile(name)) {
      configFiles.push({ path, name, file })
    }
  }
  audioFiles.sort((a, b) => a.path.localeCompare(b.path, 'zh-CN'))
  configFiles.sort((a, b) => configPriority(a.name) - configPriority(b.name))
  return { folderName, audioFiles, configFiles }
}
