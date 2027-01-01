import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import { useAudioStore } from '@/stores/audio'
import { useNoticeStore } from '@/stores/notices'
import type {
  AudioFileEntry,
  BellTask,
  ConfigFileEntry,
  FolderAccessMode,
  PlayLog,
} from '@/types/bell'
import {
  DEFAULT_CONFIG_FILENAME,
  createTaskId,
  formatTime,
  normalizePath,
  normalizeVolume,
  parseConfig,
  serializeConfig,
} from '@/utils/config'
import {
  buildFallbackScan,
  ensurePermission,
  pickFilesWithInput,
  pickProjectFolder,
  readConfigFiles,
  scanProjectFolder,
  writeAudioFile,
  writeTextFile,
} from '@/utils/projectFiles'
import {
  clearDirectoryHandle,
  loadDirectoryHandle,
  saveDirectoryHandle,
} from '@/utils/handleStorage'

export interface TaskInput {
  name: string
  time: string
  bells: string[]
  weekdays: number[]
  enabled: boolean
  volume: number
}

export interface ActionResult {
  ok: boolean
  message: string
}

function formatDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function formatClock(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function getWeekday(date: Date): number {
  return date.getDay() === 0 ? 7 : date.getDay()
}

/** 仅接受由真实播放写入的记录，过滤持久化的示例/损坏数据。 */
function isValidPlayLog(value: unknown): value is PlayLog {
  if (!value || typeof value !== 'object') return false
  const log = value as Record<string, unknown>
  if (typeof log.id !== 'string' || typeof log.taskId !== 'string') return false
  if (typeof log.taskName !== 'string' || !log.taskName.trim()) return false
  if (typeof log.bell !== 'string') return false
  if (typeof log.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(log.date)) return false
  if (typeof log.time !== 'string' || !/^\d{2}:\d{2}$/.test(log.time)) return false
  if (typeof log.createdAt !== 'string' || Number.isNaN(Date.parse(log.createdAt))) return false
  if (log.status !== 'played' && log.status !== 'failed') return false
  if (log.bells !== undefined && (!Array.isArray(log.bells) || !log.bells.every((item) => typeof item === 'string'))) return false
  if (log.message !== undefined && typeof log.message !== 'string') return false
  if (/^(demo|sample|example|mock|fake)[-_]/i.test(log.id)) return false
  return true
}

export const useScheduleStore = defineStore('schedule', () => {
  const audioStore = useAudioStore()
  const noticeStore = useNoticeStore()

  const directoryHandle = shallowRef<FileSystemDirectoryHandle | null>(null)
  const folderName = ref('')
  const accessMode = ref<FolderAccessMode>('none')
  const audioFiles = ref<AudioFileEntry[]>([])
  const configPath = ref(DEFAULT_CONFIG_FILENAME)
  const tasks = ref<BellTask[]>([])
  const playLogs = ref<PlayLog[]>([])
  const loading = ref(false)
  const saving = ref(false)
  const lastSavedAt = ref<string | null>(null)
  const errorMessage = ref('')
  const currentNow = ref(new Date())

  let fallbackFiles: { path: string; file: File }[] | null = null
  let timer: ReturnType<typeof setInterval> | null = null
  const triggeredKeys = new Set<string>()

  const isReady = computed(() => accessMode.value !== 'none')
  const isReadOnly = computed(() => accessMode.value === 'readonly')
  const todayWeekday = computed(() => getWeekday(currentNow.value))
  const todayDate = computed(() => formatDate(currentNow.value))
  const currentClock = computed(() => formatClock(currentNow.value))

  const audioPathMap = computed(() => {
    const map = new Map<string, AudioFileEntry>()
    for (const entry of audioFiles.value) {
      map.set(normalizePath(entry.path).toLowerCase(), entry)
    }
    return map
  })

  const todayTasks = computed(() =>
    tasks.value
      .filter((task) => {
        if (!task.enabled) return false
        if (task.weekdays.length === 0) {
          return task.lastPlayedDate !== todayDate.value
        }
        return task.weekdays.includes(todayWeekday.value)
      })
      .sort((a, b) => a.time.localeCompare(b.time) || a.name.localeCompare(b.name, 'zh-CN')),
  )

  const todayPlayedCount = computed(
    () => playLogs.value.filter((log) => log.date === todayDate.value && log.status === 'played').length,
  )

  const nextTask = computed(() =>
    todayTasks.value.find((task) => task.time >= currentClock.value) ?? null,
  )

  function resolveBell(bellPath: string): AudioFileEntry | undefined {
    if (!bellPath) return undefined
    const normalized = normalizePath(bellPath).toLowerCase()
    const exact = audioPathMap.value.get(normalized)
    if (exact) return exact
    const basename = normalized.split('/').pop()
    for (const [path, entry] of audioPathMap.value) {
      if (path.split('/').pop() === basename) return entry
    }
    return undefined
  }

  function applyScanResult(
    folder: string,
    scan: { audioFiles: AudioFileEntry[]; configFiles: ConfigFileEntry[] },
    mode: FolderAccessMode,
  ) {
    folderName.value = folder
    audioFiles.value = scan.audioFiles
    accessMode.value = mode
    configPath.value = DEFAULT_CONFIG_FILENAME
  }

  async function applyConfigFiles(configFiles: ConfigFileEntry[]) {
    const loaded = await readConfigFiles(configFiles)
    if (loaded) {
      configPath.value = loaded.configPath
      tasks.value = parseConfig(loaded.raw)
      return
    }
    tasks.value = []
  }

  async function openFolder(handle: FileSystemDirectoryHandle): Promise<ActionResult> {
    loading.value = true
    errorMessage.value = ''
    try {
      const permission = await ensurePermission(handle, 'read')
      if (permission !== 'granted') {
        return { ok: false, message: '未获得文件夹读取权限' }
      }
      const scan = await scanProjectFolder(handle)
      const writePermission = typeof handle.queryPermission === 'function'
        ? await handle.queryPermission({ mode: 'readwrite' }).catch(() => 'denied')
        : 'granted'
      const mode: FolderAccessMode = writePermission === 'granted' ? 'readwrite' : 'readonly'

      if (folderName.value && folderName.value !== scan.folderName) {
        playLogs.value = []
      }
      directoryHandle.value = handle
      fallbackFiles = null
      applyScanResult(scan.folderName, scan, mode)
      await applyConfigFiles(scan.configFiles)
      await saveDirectoryHandle(handle)
      lastSavedAt.value = null
      return {
        ok: true,
        message: `已读取「${scan.folderName}」：${tasks.value.length} 个任务，${audioFiles.value.length} 个铃声文件`,
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : '读取项目文件夹失败'
      errorMessage.value = message
      return { ok: false, message }
    } finally {
      loading.value = false
    }
  }

  async function openFallbackFolder(folder: string, files: { path: string; file: File }[]) {
    loading.value = true
    errorMessage.value = ''
    try {
      if (folderName.value && folderName.value !== folder) {
        playLogs.value = []
      }
      directoryHandle.value = null
      fallbackFiles = files
      const scan = buildFallbackScan(folder, files)
      applyScanResult(folder, scan, 'readonly')
      await applyConfigFiles(scan.configFiles)
      await clearDirectoryHandle()
      return {
        ok: true,
        message: `已读取「${folder}」（只读模式）：${tasks.value.length} 个任务，${audioFiles.value.length} 个铃声文件`,
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : '读取项目文件夹失败'
      errorMessage.value = message
      return { ok: false, message }
    } finally {
      loading.value = false
    }
  }

  async function selectFolder(): Promise<ActionResult> {
    if (typeof window.showDirectoryPicker === 'function') {
      const handle = await pickProjectFolder()
      if (!handle) return { ok: false, message: '已取消选择文件夹' }
      return openFolder(handle)
    }

    const result = await pickFilesWithInput()
    if (!result) return { ok: false, message: '已取消选择文件夹' }
    return openFallbackFolder(result.folderName, result.files)
  }

  async function reload(): Promise<ActionResult> {
    if (directoryHandle.value) {
      return openFolder(directoryHandle.value)
    }
    if (fallbackFiles && folderName.value) {
      return openFallbackFolder(folderName.value, fallbackFiles)
    }
    return { ok: false, message: '请先选择项目文件夹' }
  }

  async function disconnect() {
    directoryHandle.value = null
    fallbackFiles = null
    audioFiles.value = []
    tasks.value = []
    playLogs.value = []
    configPath.value = DEFAULT_CONFIG_FILENAME
    folderName.value = ''
    accessMode.value = 'none'
    lastSavedAt.value = null
    await clearDirectoryHandle()
  }

  async function saveConfig(): Promise<ActionResult> {
    const content = serializeConfig(tasks.value)
    if (directoryHandle.value && accessMode.value === 'readwrite') {
      saving.value = true
      try {
        const permission = await ensurePermission(directoryHandle.value, 'readwrite')
        if (permission !== 'granted') {
          return { ok: false, message: '没有写入权限，请重新选择项目文件夹' }
        }
        await writeTextFile(directoryHandle.value, configPath.value, content)
        lastSavedAt.value = new Date().toISOString()
        return { ok: true, message: `已保存配置到 ${configPath.value}` }
      } catch (error) {
        const message = error instanceof Error ? error.message : '保存配置文件失败'
        return { ok: false, message }
      } finally {
        saving.value = false
      }
    }
    if (accessMode.value === 'readonly') {
      lastSavedAt.value = new Date().toISOString()
      return { ok: true, message: '只读模式下任务已持久化到浏览器本地，可点击“导出配置”下载 config.json' }
    }
    return { ok: false, message: '请先选择项目文件夹' }
  }

  function exportConfig(): ActionResult {
    const blob = new Blob([serializeConfig(tasks.value)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = configPath.value.split('/').pop() || DEFAULT_CONFIG_FILENAME
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    return { ok: true, message: '配置文件已导出' }
  }

  function normalizeBells(paths: string[]): string[] {
    return Array.from(new Set(paths.map(normalizePath).filter(Boolean)))
  }

  function validateTask(input: TaskInput): ActionResult {
    if (!input.name.trim()) return { ok: false, message: '请填写任务名称' }
    if (!formatTime(input.time)) return { ok: false, message: '请填写有效的播放时间' }
    for (const bell of normalizeBells(input.bells)) {
      if (!resolveBell(bell) && !audioFiles.value.some((item) => item.path === bell)) {
        return { ok: false, message: `找不到指定的铃声文件：${bell}` }
      }
    }
    return { ok: true, message: '' }
  }

  async function addTask(input: TaskInput): Promise<ActionResult> {
    if (!isReady.value) return { ok: false, message: '请先选择项目文件夹' }
    const check = validateTask(input)
    if (!check.ok) return check
    const bells = normalizeBells(input.bells)
    tasks.value = [
      ...tasks.value,
      {
        id: createTaskId(),
        name: input.name.trim(),
        time: formatTime(input.time),
        bell: bells[0] ?? '',
        bells,
        weekdays: [...input.weekdays].sort((a, b) => a - b),
        enabled: input.enabled,
        volume: normalizeVolume(input.volume),
      },
    ]
    return saveConfig()
  }

  async function updateTask(id: string, input: TaskInput): Promise<ActionResult> {
    if (!isReady.value) return { ok: false, message: '请先选择项目文件夹' }
    const check = validateTask(input)
    if (!check.ok) return check
    const index = tasks.value.findIndex((task) => task.id === id)
    if (index === -1) return { ok: false, message: '任务不存在' }
    const current = tasks.value[index]
    if (!current) return { ok: false, message: '任务不存在' }
    const bells = normalizeBells(input.bells)
    const updated: BellTask = {
      ...current,
      name: input.name.trim(),
      time: formatTime(input.time),
      bell: bells[0] ?? '',
      bells,
      weekdays: [...input.weekdays].sort((a, b) => a - b),
      enabled: input.enabled,
      volume: normalizeVolume(input.volume),
    }
    tasks.value = tasks.value.map((task) => (task.id === id ? updated : task))
    return saveConfig()
  }

  async function removeTask(id: string): Promise<ActionResult> {
    if (!isReady.value) return { ok: false, message: '请先选择项目文件夹' }
    tasks.value = tasks.value.filter((task) => task.id !== id)
    return saveConfig()
  }

  async function setTaskEnabled(id: string, enabled: boolean): Promise<ActionResult> {
    if (!isReady.value) return { ok: false, message: '请先选择项目文件夹' }
    tasks.value = tasks.value.map((task) => (task.id === id ? { ...task, enabled } : task))
    return saveConfig()
  }

  async function setTaskVolume(id: string, volume: number): Promise<ActionResult> {
    if (!isReady.value) return { ok: false, message: '请先选择项目文件夹' }
    const normalized = normalizeVolume(volume)
    tasks.value = tasks.value.map((task) =>
      task.id === id ? { ...task, volume: normalized } : task,
    )
    if (audioStore.currentTask?.id === id) {
      audioStore.setVolume(normalized)
    }
    return saveConfig()
  }

  async function uploadAudioFile(file: File): Promise<ActionResult> {
    if (!directoryHandle.value || accessMode.value !== 'readwrite') {
      return { ok: false, message: '仅可读写模式下才能把铃声文件写入项目文件夹' }
    }
    try {
      const path = await writeAudioFile(directoryHandle.value, file, 'bells')
      audioFiles.value = [
        ...audioFiles.value,
        { path, name: path.split('/').pop() ?? file.name, size: file.size, file },
      ].sort((a, b) => a.path.localeCompare(b.path, 'zh-CN'))
      return { ok: true, message: `已添加铃声文件 ${path}` }
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : '写入铃声文件失败',
      }
    }
  }

  async function previewBell(bellPath: string, volume = 1): Promise<ActionResult> {
    const gain = normalizeVolume(volume)
    const entry = resolveBell(bellPath)
    if (!entry) {
      if (!bellPath) {
        const ok = await audioStore.playBell(undefined, gain)
        return ok
          ? { ok: true, message: '已播放默认提示音' }
          : { ok: false, message: '请先启用声音后再试听' }
      }
      return { ok: false, message: `找不到铃声文件：${bellPath}` }
    }
    const ok = await audioStore.playBell(entry.file, gain)
    return ok
      ? { ok: true, message: `正在试听 ${entry.name}` }
      : { ok: false, message: '请先启用声音后再试听，或检查音频格式是否受支持' }
  }

  async function previewBells(bellPaths: string[], volume = 1): Promise<ActionResult> {
    const gain = normalizeVolume(volume)
    const { files, missing } = resolveTaskBells(bellPaths)
    if (missing.length) {
      return { ok: false, message: `找不到铃声文件：${missing.join('、')}` }
    }
    const ok = await audioStore.playSequence(files, gain)
    return ok
      ? { ok: true, message: `正在按顺序试听 ${files.length} 个铃声` }
      : { ok: false, message: '请先启用声音后再试听，或检查音频格式是否受支持' }
  }

  function getTaskBells(task: { bell: string; bells?: string[] }): string[] {
    return task.bells?.length ? task.bells : task.bell ? [task.bell] : []
  }

  function resolveTaskBells(bells: string[]): { files: File[]; missing: string[] } {
    const files: File[] = []
    const missing: string[] = []
    for (const bell of bells) {
      const entry = resolveBell(bell)
      if (entry) {
        files.push(entry.file)
      } else {
        missing.push(bell)
      }
    }
    return { files, missing }
  }

  async function executeTask(
    source: { id: string; name: string; bell: string; bells?: string[]; volume?: number },
  ): Promise<ActionResult> {
    const task = tasks.value.find((item) => item.id === source.id) ?? source
    const bells = getTaskBells(task)
    const { files, missing } = resolveTaskBells(bells)
    if (missing.length) {
      return { ok: false, message: `找不到铃声文件：${missing.join('、')}` }
    }
    const ok = await audioStore.playTask(
      { id: task.id, name: task.name, bell: bells[0] ?? '', bells },
      files,
      normalizeVolume(task.volume),
    )
    if (!ok) {
      return { ok: false, message: '请先启用声音后再执行任务，或检查铃声文件格式是否受支持' }
    }
    const now = new Date()
    playLogs.value = [
      {
        id: createTaskId(),
        taskId: task.id,
        taskName: task.name,
        bell: bells[0] ?? '',
        bells,
        date: formatDate(now),
        time: formatClock(now),
        createdAt: now.toISOString(),
        status: 'played' as const,
      },
      ...playLogs.value,
    ].slice(0, 100)
    return { ok: true, message: `正在执行任务「${task.name}」` }
  }

  async function triggerTask(task: BellTask, date: string, clock: string) {
    const bells = getTaskBells(task)
    const { files, missing } = resolveTaskBells(bells)
    let ok = false
    let message: string | undefined

    if (missing.length) {
      message = `找不到铃声文件：${missing.join('、')}`
    } else {
      ok = await audioStore.playTask(
        { id: task.id, name: task.name, bell: bells[0] ?? '', bells },
        files,
        normalizeVolume(task.volume),
      )
      if (!ok) message = '浏览器尚未启用声音，请点击右上角“启用声音”后重试'
    }

    playLogs.value = [
      {
        id: createTaskId(),
        taskId: task.id,
        taskName: task.name,
        bell: bells[0] ?? '',
        bells,
        date,
        time: clock,
        createdAt: new Date().toISOString(),
        status: ok ? ('played' as const) : ('failed' as const),
        ...(message ? { message } : {}),
      },
      ...playLogs.value,
    ].slice(0, 100)

    if (task.weekdays.length === 0 && ok) {
      tasks.value = tasks.value.map((item) =>
        item.id === task.id ? { ...item, lastPlayedDate: date } : item,
      )
      await saveConfig()
    }

    if (message) {
      noticeStore.pushNotice({
        type: 'warning',
        title: `播放提醒：${task.name}`,
        message,
      })
    }
  }

  function tick() {
    const now = new Date()
    currentNow.value = now
    const clock = formatClock(now)
    const date = formatDate(now)
    const weekday = getWeekday(now)

    for (const task of tasks.value) {
      if (!task.enabled || task.time !== clock) continue
      if (task.weekdays.length > 0 && !task.weekdays.includes(weekday)) continue
      if (task.weekdays.length === 0 && task.lastPlayedDate === date) continue

      const key = `${task.id}|${date}|${clock}`
      if (triggeredKeys.has(key)) continue
      triggeredKeys.add(key)
      if (triggeredKeys.size > 200) {
        for (const item of triggeredKeys) {
          if (!item.includes(`|${date}|`)) triggeredKeys.delete(item)
        }
      }
      void triggerTask(task, date, clock)
    }
  }

  async function initialize() {
    tick()
    if (timer === null) {
      timer = setInterval(tick, 1000)
    }
    const handle = await loadDirectoryHandle()
    if (!handle) {
      // webkitdirectory 只读模式无法恢复目录句柄，重置连接状态，保留持久化的任务数据。
      if (accessMode.value === 'readonly') {
        accessMode.value = 'none'
        folderName.value = ''
        audioFiles.value = []
      }
      return
    }
    const permission = await ensurePermission(handle, 'read').catch(() => 'denied')
    if (permission === 'granted') {
      await openFolder(handle)
    }
  }

  return {
    folderName,
    accessMode,
    audioFiles,
    configPath,
    tasks,
    playLogs,
    loading,
    saving,
    lastSavedAt,
    errorMessage,
    currentNow,
    isReady,
    isReadOnly,
    todayWeekday,
    todayDate,
    currentClock,
    todayTasks,
    todayPlayedCount,
    nextTask,
    resolveBell,
    selectFolder,
    reload,
    disconnect,
    saveConfig,
    exportConfig,
    addTask,
    updateTask,
    removeTask,
    setTaskEnabled,
    setTaskVolume,
    uploadAudioFile,
    previewBell,
    previewBells,
    executeTask,
    initialize,
  }
}, {
  persist: {
    key: 'web-school-bell:schedule',
    pick: ['tasks', 'playLogs', 'folderName', 'accessMode', 'configPath', 'lastSavedAt'],
    afterHydrate(context) {
      const store = context.store as unknown as { playLogs?: unknown; tasks?: unknown }
      if (Array.isArray(store.playLogs)) {
        store.playLogs = store.playLogs.filter(isValidPlayLog)
      } else {
        store.playLogs = []
      }
      if (Array.isArray(store.tasks)) {
        store.tasks = (store.tasks as Record<string, unknown>[]).map((task) => {
          const bells = Array.isArray(task.bells)
            ? Array.from(new Set(task.bells.filter((item): item is string => typeof item === 'string' && Boolean(item))))
            : typeof task.bell === 'string' && task.bell
              ? [task.bell]
              : []
          return { ...task, bell: bells[0] ?? '', bells }
        })
      }
    },
  },
})
