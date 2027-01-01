/** 默认提示音单次播放时长（秒） */
export const DEFAULT_TONE_DURATION = 1.5

/** 描述任务播放时长与循环配置的最小结构，任务配置、运行任务均可复用。 */
export interface PlaybackDurationSource {
  durationSeconds?: number | null
  loop?: boolean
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

/** 是否设置了大于 0 的有效播放时长。 */
export function hasPlaybackDuration(value: unknown): boolean {
  return normalizePlayDuration(value) !== undefined
}

/** 循环播放是否实际生效：必须同时设置了大于 0 的播放时长，避免无限循环。 */
export function isEffectiveLoop(loop: unknown, durationSeconds: unknown): boolean {
  return normalizeLoop(loop) && hasPlaybackDuration(durationSeconds)
}

/**
 * 计算本次播放实际持续的有效秒数（不含暂停）：
 * - 循环播放：始终以播放时长为上限，铃声循环到时长结束；
 * - 非循环：播放时长与铃声总时长谁先到就按谁结束；
 * - 铃声总时长未知时先按播放时长估算。
 */
export function resolveEffectivePlaybackSeconds(
  durationSeconds: unknown,
  loop: unknown,
  naturalDuration: number | null,
): number | null {
  const limit = normalizePlayDuration(durationSeconds) ?? null
  if (normalizeLoop(loop) && limit !== null) return limit
  if (naturalDuration === null) return limit
  return limit !== null ? Math.min(limit, naturalDuration) : naturalDuration
}

/** 统一描述任务播放时长；prefix 为 limit 时用于“限 X 秒”的展示场景。 */
export function formatPlaybackDuration(
  source: PlaybackDurationSource,
  prefix: 'full' | 'limit' = 'full',
): string {
  const duration = normalizePlayDuration(source.durationSeconds)
  if (duration === undefined) return prefix === 'limit' ? '' : '完整播放'
  const core = prefix === 'limit' ? `限 ${duration} 秒` : `${duration} 秒`
  return isEffectiveLoop(source.loop, duration) ? `${core}（循环）` : core
}

export interface PlaybackEndAtInput {
  /** 实际开始播放时的墙上时间（毫秒） */
  startedAtMs: number
  /** 本次播放预计持续的有效秒数（不含暂停） */
  effectiveDurationSeconds: number | null
  /** 已累计的暂停时长（毫秒） */
  pausedTotalMs: number
  /** 当前暂停开始时的墙上时间（毫秒），未暂停时为 null */
  pausedAtMs: number | null
  isPaused: boolean
  nowMs?: number
}

/** 根据播放参数与暂停状态计算预计结束时间。 */
export function computePlaybackEndAt(input: PlaybackEndAtInput): Date | null {
  const { startedAtMs, effectiveDurationSeconds, pausedTotalMs, pausedAtMs, isPaused } = input
  if (!Number.isFinite(startedAtMs) || effectiveDurationSeconds === null) return null
  let paused = pausedTotalMs
  if (isPaused && pausedAtMs !== null) {
    paused += Math.max(0, (input.nowMs ?? Date.now()) - pausedAtMs)
  }
  return new Date(startedAtMs + effectiveDurationSeconds * 1000 + paused)
}
