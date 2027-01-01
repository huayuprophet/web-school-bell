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
  normalizePlayDuration,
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
  /** 累计播放时长（秒）；空值表示播完所有铃声 */
  durationSeconds?: number | null
}

export interface ActionResult {
  ok: boolean
  message: string
}

/** 统一描述含有 bell / bells 字段的任务、播放记录或运行栏任务。 */
export interface BellSource {
  bell?: string
  bells?: string[]
  durationSeconds?: number | null
}

/** 归一化铃声路径数组：去重、去空、统一路径分隔符。 */
export function normalizeBellPaths(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return Array.from(
    new Set(
      value
        .filter((item): item is string => typeof item === 'string')
        .map(normalizePath)
        .filter(Boolean),
    ),
  )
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

  const sortedTasks = computed(() =>
    [...tasks.value].sort(
      (a, b) => a.time.localeCompare(b.time) || a.name.localeCompare(b.name, 'zh-CN'),
    ),
  )

  const todayTasks = computed(() =>
    sortedTasks.value.filter((task) => {
      if (!task.enabled) return false
      if (task.weekdays.length === 0) {
        return task.lastPlayedDate !== todayDate.value
      }
      return task.weekdays.includes(todayWeekday.value)
    }),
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

  function validateTask(input: TaskInput): ActionResult {
    if (!input.name.trim()) return { ok: false, message: '请填写任务名称' }
    if (!formatTime(input.time)) return { ok: false, message: '请填写有效的播放时间' }
    if (input.durationSeconds !== undefined && input.durationSeconds !== null) {
      if (normalizePlayDuration(input.durationSeconds) === undefined) {
        return { ok: false, message: '播放时长需为大于 0 的秒数' }
      }
    }
    for (const bell of normalizeBellPaths(input.bells)) {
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
    const bells = normalizeBellPaths(input.bells)
    const durationSeconds = normalizePlayDuration(input.durationSeconds)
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
        ...(durationSeconds !== undefined ? { durationSeconds } : {}),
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
    const bells = normalizeBellPaths(input.bells)
    const durationSeconds = normalizePlayDuration(input.durationSeconds)
    const updated: BellTask = {
      ...current,
      name: input.name.trim(),
      time: formatTime(input.time),
      bell: bells[0] ?? '',
      bells,
      weekdays: [...input.weekdays].sort((a, b) => a - b),
      enabled: input.enabled,
      volume: normalizeVolume(input.volume),
      ...(durationSeconds !== undefined
        ? { durationSeconds }
        : { durationSeconds: undefined }),
    }
    tasks.value = tasks.value.map((task) => (task.id === id ? updated : task))
    return saveConfig()
  }

  async function removeTask(id: string): Promise<ActionResult> {
    if (!isReady.value) return { ok: false, message: '请先选择项目文件夹' }
    tasks.value = tasks.value.filter((task) => task.id !== id)
    return saveConfig()
  }

  async function clearTasks(): Promise<ActionResult> {
    tasks.value = []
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

  /** 取出任务或播放记录中的铃声列表，兼容旧配置只有 bell 的情况。 */
  function getTaskBells(source: BellSource): string[] {
    const bells = normalizeBellPaths(source.bells)
    return bells.length > 0 ? bells : source.bell ? [normalizePath(source.bell)] : []
  }

  function describeBell(bell: string): string {
    if (!bell) return '默认提示音'
    return resolveBell(bell)?.name ?? bell.split('/').pop() ?? bell
  }

  function describeBells(source: BellSource, separator = ' → '): string {
    const bells = getTaskBells(source)
    if (bells.length === 0) return '默认提示音'
    return bells.map((bell) => resolveBell(bell)?.name || '铃声缺失').join(separator)
  }

  function getTaskUsageCount(bellPath: string): number {
    const path = normalizePath(bellPath)
    return tasks.value.filter((task) => getTaskBells(task).includes(path)).length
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

  /** 统一试听入口：空列表播默认提示音，单文件直接播放，多文件按顺序播放。 */
  async function previewBells(
    bellPaths: string[],
    volume = 1,
    durationSeconds?: number | null,
  ): Promise<ActionResult> {
    const gain = normalizeVolume(volume)
    const limit = normalizePlayDuration(durationSeconds)
    const bells = normalizeBellPaths(bellPaths)
    const { files, missing } = resolveTaskBells(bells)
    if (missing.length) {
      return { ok: false, message: `找不到铃声文件：${missing.join('、')}` }
    }
    if (bells.length <= 1) {
      const ok = await audioStore.playBell(files[0], gain, limit)
      if (!ok) {
        return {
          ok: false,
          message: bells.length
            ? '请先启用声音后再试听，或检查音频格式是否受支持'
            : '请先启用声音后再试听',
        }
      }
      return {
        ok: true,
        message: bells.length ? `正在试听 ${describeBell(bells[0] ?? '')}` : '已播放默认提示音',
      }
    }
    const ok = await audioStore.playSequence(files, gain, undefined, limit)
    return ok
      ? { ok: true, message: `正在按顺序试听 ${files.length} 个铃声` }
      : { ok: false, message: '请先启用声音后再试听，或检查音频格式是否受支持' }
  }

  function previewBell(bellPath: string, volume = 1): Promise<ActionResult> {
    return previewBells(bellPath ? [bellPath] : [], volume)
  }

  function previewTask(source: BellSource & { volume?: number }): Promise<ActionResult> {
    return previewBells(getTaskBells(source), normalizeVolume(source.volume), source.durationSeconds)
  }

  function testSound(): Promise<ActionResult> {
    const firstTask = tasks.value.find((task) => getTaskBells(task).length > 0)
    return previewBell(
      firstTask ? getTaskBells(firstTask)[0] ?? '' : audioFiles.value[0]?.path || '',
      firstTask ? normalizeVolume(firstTask.volume) : 1,
    )
  }

  function recordPlayLog(params: {
    task: { id: string; name: string }
    bells: string[]
    date: string
    time: string
    ok: boolean
    message?: string
  }) {
    playLogs.value = [
      {
        id: createTaskId(),
        taskId: params.task.id,
        taskName: params.task.name,
        bell: params.bells[0] ?? '',
        bells: params.bells,
        date: params.date,
        time: params.time,
        createdAt: new Date().toISOString(),
        status: (params.ok ? 'played' : 'failed') as PlayLog['status'],
        ...(params.message ? { message: params.message } : {}),
      },
      ...playLogs.value,
    ].slice(0, 100)
  }

  type TaskPlayResult =
    | { ok: true; bells: string[] }
    | { ok: false; bells: string[]; reason: 'missing' | 'audio'; missing: string[] }

  /** 任务播放的公共流程：解析铃声、按任务音量与播放时长播放，供手动执行与定时触发复用。 */
  async function playPlaybackTask(
    task: BellSource & { id: string; name: string; volume?: number },
  ): Promise<TaskPlayResult> {
    const bells = getTaskBells(task)
    const { files, missing } = resolveTaskBells(bells)
    if (missing.length) {
      return { ok: false, bells, reason: 'missing', missing }
    }
    const durationSeconds = normalizePlayDuration(task.durationSeconds)
    const ok = await audioStore.playTask(
      {
        id: task.id,
        name: task.name,
        bell: bells[0] ?? '',
        bells,
        ...(durationSeconds !== undefined ? { durationSeconds } : {}),
      },
      files,
      normalizeVolume(task.volume),
    )
    return ok ? { ok: true, bells } : { ok: false, bells, reason: 'audio', missing: [] }
  }

  async function executeTask(
    source: BellSource & { id: string; name: string; volume?: number },
  ): Promise<ActionResult> {
    const matched = tasks.value.find((item) => item.id === source.id)
    // 运行栏的上次任务与正在播放任务携带相同配置；即使配置中缺少时长，也继承调用方传入的时长。
    const task = matched
      ? { ...matched, durationSeconds: matched.durationSeconds ?? source.durationSeconds }
      : source
    const result = await playPlaybackTask(task)
    if (!result.ok) {
      return {
        ok: false,
        message:
          result.reason === 'missing'
            ? `找不到铃声文件：${result.missing.join('、')}`
            : '请先启用声音后再执行任务，或检查铃声文件格式是否受支持',
      }
    }
    const now = new Date()
    recordPlayLog({
      task,
      bells: result.bells,
      date: formatDate(now),
      time: formatClock(now),
      ok: true,
    })
    return { ok: true, message: `正在执行任务「${task.name}」` }
  }

  async function triggerTask(task: BellTask, date: string, clock: string) {
    const result = await playPlaybackTask(task)
    const message = !result.ok
      ? result.reason === 'missing'
        ? `找不到铃声文件：${result.missing.join('、')}`
        : '浏览器尚未启用声音，请点击右上角“启用声音”后重试'
      : undefined

    recordPlayLog({ task, bells: result.bells, date, time: clock, ok: result.ok, message })

    if (task.weekdays.length === 0 && result.ok) {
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
    sortedTasks,
    todayTasks,
    todayPlayedCount,
    nextTask,
    resolveBell,
    getTaskBells,
    describeBell,
    describeBells,
    getTaskUsageCount,
    selectFolder,
    reload,
    disconnect,
    saveConfig,
    exportConfig,
    addTask,
    updateTask,
    removeTask,
    clearTasks,
    setTaskEnabled,
    setTaskVolume,
    uploadAudioFile,
    previewBell,
    previewBells,
    previewTask,
    testSound,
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
          const bells = normalizeBellPaths(
            Array.isArray(task.bells)
              ? task.bells
              : typeof task.bell === 'string'
                ? [task.bell]
                : [],
          )
          const durationSeconds = normalizePlayDuration(
            task.durationSeconds ?? task.duration ?? task.playDuration,
          )
          const normalized: Record<string, unknown> = { ...task, bell: bells[0] ?? '', bells }
          if (durationSeconds !== undefined) normalized.durationSeconds = durationSeconds
          else delete normalized.durationSeconds
          return normalized
        })
      }
    },
  },
})
