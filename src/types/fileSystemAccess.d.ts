/** File System Access API 类型补充（部分 TS lib.dom 尚未包含）。 */

interface FileSystemPermissionOptions {
  mode?: 'read' | 'readwrite'
}

interface FileSystemDirectoryHandle {
  entries(): AsyncIterableIterator<[string, FileSystemHandle]>
  queryPermission(options?: FileSystemPermissionOptions): Promise<PermissionState>
  requestPermission(options?: FileSystemPermissionOptions): Promise<PermissionState>
}

interface Window {
  showDirectoryPicker?: (options?: {
    id?: string
    mode?: 'read' | 'readwrite'
  }) => Promise<FileSystemDirectoryHandle>
}
