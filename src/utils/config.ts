import type { BellTask, ProjectConfig } from '@/types/bell'

export const AUDIO_EXTENSIONS = [
  'mp3',
  'wav',
  'ogg',
  'm4a',
  'aac',
  'flac',
  'webm',
  'opus',
] as const

export const CONFIG_FILENAMES = [
  'config.json',
  'tasks.json',
  'schedule.json',
  'bell-tasks.json',
  'settings.json',
] as const

export const DEFAULT_CONFIG_FILENAME = 'config.json'
export const CONFIG_VERSION = 1

export function isAudioFile(name: string): boolean {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  return (AUDIO_EXTENSIONS as readonly string[]).includes(ext)
}

export function isConfigFile(name: string): boolean {
  return (CONFIG_FILENAMES as readonly string[]).includes(name.toLowerCase())
}

export function configPriority(name: string): number {
  const index = CONFIG_FILENAMES.findIndex((item) => item === name.toLowerCase())
  return index === -1 ? Number.MAX_SAFE_INTEGER : index
}

export function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')
}

export function formatTime(value: string): string {
  const match = value.trim().match(/^(\d{1,2}):(\d{1,2})(?::\d{1,2})?$/)
  if (!match) return ''
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return ''
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

export function createTaskId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `task-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function normalizeWeekdays(value: unknown): number[] {
  if (Array.isArray(value)) {
    if (value.length === 7 && value.every((item) => typeof item === 'boolean')) {
      return value.flatMap((checked, index) => (checked ? [index + 1] : []))
    }
    return Array.from(
      new Set(
        value
          .map((item) => Number(item))
          .filter((day) => Number.isInteger(day) && day >= 1 && day <= 7),
      ),
    ).sort((a, b) => a - b)
  }
  if (typeof value === 'string') {
    return Array.from(
      new Set(
        value
          .split(/[,\s]+/)
          .map((item) => Number(item))
          .filter((day) => Number.isInteger(day) && day >= 1 && day <= 7),
      ),
    ).sort((a, b) => a - b)
  }
  return []
}

/** 将配置中的音量统一归一化到 0~1；支持 0~1 小数或 0~100 百分比（含 "80%" 字符串），缺省为 1。 */
export function normalizeVolume(value: unknown): number {
  let num: number
  if (typeof value === 'number') {
    num = value
  } else if (typeof value === 'string') {
    const match = value.trim().match(/^(\d+(?:\.\d+)?)\s*%?$/)
    if (!match) return 1
    num = Number(match[1])
  } else {
    return 1
  }
  if (!Number.isFinite(num)) return 1
  const ratio = num > 1 ? num / 100 : num
  return Math.min(1, Math.max(0, Math.round(ratio * 100) / 100))
}

/** 将播放时长归一化为秒数；支持数字或 "10" / "10s" / "10秒"，无效或 <=0 返回 undefined（不限时长）。 */
export function normalizePlayDuration(value: unknown): number | undefined {
  let num: number
  if (typeof value === 'number') {
    num = value
  } else if (typeof value === 'string') {
    const match = value.trim().match(/^(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?|秒)?$/i)
    if (!match) return undefined
    num = Number(match[1])
  } else {
    return undefined
  }
  if (!Number.isFinite(num) || num <= 0) return undefined
  return Math.round(num * 100) / 100
}

/** 归一化循环播放开关；仅接受 true / 1 等明确开启的值。 */
export function normalizeLoop(value: unknown): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value === 1
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase()
    return text === 'true' || text === '1' || text === 'yes'
  }
  return false
}

function firstString(record: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }
  }
  return ''
}

export function parseConfig(raw: unknown): BellTask[] {
  const source = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object'
      ? (raw as Record<string, unknown>).tasks ??
        (raw as Record<string, unknown>).schedules ??
        (raw as Record<string, unknown>).items
      : null

  if (!Array.isArray(source)) {
    return []
  }

  const tasks: BellTask[] = []
  for (const item of source) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const rawTime = firstString(record, ['time', 'at', 'start', 'startTime'])
    const time = formatTime(
      rawTime ||
        (typeof record.time === 'number' || typeof record.at === 'number'
          ? String(record.time ?? record.at)
          : ''),
    )
    const name = firstString(record, ['name', 'title', 'label']) || '未命名任务'
    const bell = normalizePath(
      firstString(record, ['bell', 'bellFile', 'ringtone', 'file', 'audio', 'sound']),
    )
    const rawBells = record.bells ?? record.bellFiles ?? record.ringtones
    const bells = Array.isArray(rawBells)
      ? Array.from(
          new Set(
            rawBells
              .map((item) => (typeof item === 'string' ? normalizePath(item) : ''))
              .filter(Boolean),
          ),
        )
      : bell
        ? [bell]
        : []
    const weekdays = normalizeWeekdays(
      record.weekdays ?? record.repeatDays ?? record.days ?? record.repeat ?? record.weekday,
    )
    const enabled =
      typeof record.enabled === 'boolean'
        ? record.enabled
        : typeof record.active === 'boolean'
          ? record.active
          : true
    const volume = normalizeVolume(record.volume)
    const durationSeconds = normalizePlayDuration(
      record.durationSeconds ??
        record.duration ??
        record.playDuration ??
        record.playbackDuration ??
        record.playSeconds,
    )

    const loop =
      durationSeconds !== undefined &&
      normalizeLoop(record.loop ?? record.loopPlayback ?? record.repeatLoop)

    tasks.push({
      id: firstString(record, ['id']) || createTaskId(),
      name,
      time,
      bell: bells[0] ?? '',
      bells,
      weekdays,
      enabled,
      volume,
      ...(durationSeconds !== undefined ? { durationSeconds } : {}),
      ...(loop ? { loop: true } : {}),
    })
  }

  return tasks
}

export function serializeConfig(tasks: BellTask[]): string {
  const config: ProjectConfig = {
    version: CONFIG_VERSION,
    tasks: tasks.map((task) => {
      const durationSeconds = normalizePlayDuration(task.durationSeconds)
      const loop = durationSeconds !== undefined && normalizeLoop(task.loop)
      return {
        id: task.id,
        name: task.name,
        time: task.time,
        bell: task.bells[0] ?? '',
        bells: [...task.bells],
        weekdays: [...task.weekdays].sort((a, b) => a - b),
        enabled: task.enabled,
        volume: normalizeVolume(task.volume),
        ...(durationSeconds !== undefined ? { durationSeconds } : {}),
        ...(loop ? { loop: true } : {}),
      }
    }),
  }
  return `${JSON.stringify(config, null, 2)}\n`
}

export function formatWeekdays(weekdays: number[]): string {
  if (weekdays.length === 0) return '仅手动播放'
  if (weekdays.length === 7) return '每天'
  return [...weekdays]
    .sort((a, b) => a - b)
    .map((day) => `周${['一', '二', '三', '四', '五', '六', '日'][day - 1]}`)
    .join('、')
}
