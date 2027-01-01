import { defineStore } from 'pinia'
import { computed, readonly, ref } from 'vue'
import { normalizePlayDuration } from '@/utils/config'

export type AudioPermissionStatus = 'unsupported' | 'locked' | 'unlocked'
export type PlaybackState = 'idle' | 'playing' | 'paused'

export interface PlaybackTask {
  id: string
  name: string
  bell: string
  bells: string[]
  /** 累计播放时长（秒）；缺省表示播完所有铃声 */
  durationSeconds?: number
  /** 循环播放铃声；仅在设置播放时长时生效，避免无限循环 */
  loop?: boolean
  startedAt: string
}

type AudioContextConstructor = typeof AudioContext

const AudioContextClass: AudioContextConstructor | undefined =
  typeof window === 'undefined'
    ? undefined
    : (window.AudioContext ??
      (window as Window & { webkitAudioContext?: AudioContextConstructor }).webkitAudioContext)

const STATUS_CHECK_INTERVAL = 3000
/** 默认提示音单次播放时长（秒） */
const DEFAULT_TONE_DURATION = 1.5

export const useAudioStore = defineStore('audio', () => {
  const status = ref<AudioPermissionStatus>(AudioContextClass ? 'locked' : 'unsupported')
  const playbackVolume = ref(1)
  const playbackState = ref<PlaybackState>('idle')
  const currentTask = ref<PlaybackTask | null>(null)
  const lastTask = ref<PlaybackTask | null>(null)
  const currentBellIndex = ref(0)
  /** 当前任务所有铃声的总时长（秒）；null 表示仍在解析中 */
  const bellTotalDuration = ref<number | null>(null)
  /** 当前播放实际开始时的墙上时间（毫秒） */
  const playbackStartedAtMs = ref<number | null>(null)
  /** 累计暂停时长（毫秒），用于修正结束时间显示 */
  const pausedTotalMs = ref(0)
  const pausedAtMs = ref<number | null>(null)

  let audioContext: AudioContext | null = null
  let pendingUnlock: Promise<boolean> | null = null
  let statusTimer: ReturnType<typeof setInterval> | null = null
  let activeSource: AudioScheduledSourceNode | null = null
  let outputGain: GainNode | null = null
  let playbackToken = 0
  let pendingQueue: File[] = []
  let decodedQueue: (AudioBuffer | null | undefined)[] = []
  let decodePromises: Promise<AudioBuffer | null>[] = []
  let queueIndex = 0
  let queueStarted = false
  let cyclePlayed = false
  /** 是否循环播放；仅在设置了播放时长时生效 */
  let loopPlayback = false
  /** 累计播放时长（秒）；null 表示不限时长，播完所有铃声为止 */
  let playbackDuration: number | null = null
  let durationTimeout: ReturnType<typeof setTimeout> | null = null
  /** 已累计的有效播放秒数（不含暂停期间） */
  let elapsedDuration = 0
  /** 当前这段连续播放开始时 AudioContext.currentTime 的值 */
  let durationRunStart = 0
  let durationClockStarted = false
  let durationPaused = false
  /** 当前音源计划停止的 AudioContext 时间，用于恢复播放时按剩余时长重新安排 */
  let activeSourceStopAt: number | null = null
  let pausedAtClock = 0

  const displayTask = computed(() => currentTask.value ?? lastTask.value)
  const isPlaying = computed(() => playbackState.value === 'playing')
  const isPaused = computed(() => playbackState.value === 'paused')
  /** 当前任务本次播放预计持续的有效播放秒数（不含暂停），用于计算结束时间 */
  const effectiveDurationSeconds = computed<number | null>(() => {
    const task = currentTask.value
    if (!task) return null
    const limit = normalizePlayDuration(task.durationSeconds) ?? null
    // 循环播放受播放时长严格限制
    if (task.loop && limit !== null) return limit
    const natural = bellTotalDuration.value
    if (natural === null) return limit
    return limit !== null ? Math.min(limit, natural) : natural
  })

  function getPlaybackEndAt(nowMs = Date.now()): Date | null {
    const task = currentTask.value
    if (!task) return null
    const total = effectiveDurationSeconds.value
    if (total === null) return null
    const startedAt = playbackStartedAtMs.value ?? Date.parse(task.startedAt)
    if (Number.isNaN(startedAt)) return null
    let paused = pausedTotalMs.value
    if (playbackState.value === 'paused' && pausedAtMs.value !== null) {
      paused += Math.max(0, nowMs - pausedAtMs.value)
    }
    return new Date(startedAt + total * 1000 + paused)
  }

  function clearDurationTimeout() {
    if (durationTimeout !== null) {
      clearTimeout(durationTimeout)
      durationTimeout = null
    }
  }

  /** 到点严格结束播放：停止当前音源并结束整个任务 */
  function finishAtDuration() {
    clearDurationTimeout()
    playbackToken += 1
    stopActiveSource()
    finishPlayback()
  }

  function scheduleDurationTimeout(context: AudioContext) {
    clearDurationTimeout()
    if (
      playbackDuration === null ||
      !durationClockStarted ||
      durationPaused ||
      playbackState.value !== 'playing'
    ) {
      return
    }
    const remaining = remainingDuration(context)
    if (remaining === null) return
    durationTimeout = setTimeout(() => {
      durationTimeout = null
      if (playbackState.value !== 'playing' || playbackDuration === null) return
      if (reachedDuration(context)) {
        finishAtDuration()
      } else {
        scheduleDurationTimeout(context)
      }
    }, Math.max(0, remaining * 1000))
  }

  function finishPlayback() {
    clearDurationTimeout()
    playbackState.value = 'idle'
    currentTask.value = null
    pendingQueue = []
    decodedQueue = []
    decodePromises = []
    queueIndex = 0
    queueStarted = false
    cyclePlayed = false
    loopPlayback = false
    playbackDuration = null
    elapsedDuration = 0
    durationRunStart = 0
    durationClockStarted = false
    durationPaused = false
    activeSourceStopAt = null
    pausedAtClock = 0
    bellTotalDuration.value = null
    playbackStartedAtMs.value = null
    pausedTotalMs.value = 0
    pausedAtMs.value = null
  }

  function setDurationLimit(durationSeconds?: number) {
    playbackDuration = normalizePlayDuration(durationSeconds) ?? null
    elapsedDuration = 0
    durationRunStart = 0
    durationClockStarted = false
    durationPaused = false
    activeSourceStopAt = null
    pausedAtClock = 0
  }

  /** 以 AudioContext.currentTime 计时；暂停时冻结已播放秒数，恢复后从剩余时长继续计时。 */
  function ensureDurationClock(context: AudioContext) {
    if (playbackDuration !== null && !durationClockStarted) {
      elapsedDuration = 0
      durationRunStart = context.currentTime
      durationClockStarted = true
      durationPaused = false
      scheduleDurationTimeout(context)
    }
  }

  function remainingDuration(context: AudioContext): number | null {
    if (playbackDuration === null) return null
    if (!durationClockStarted) return playbackDuration
    const elapsed = durationPaused
      ? elapsedDuration
      : elapsedDuration + Math.max(0, context.currentTime - durationRunStart)
    return Math.max(0, playbackDuration - elapsed)
  }

  function reachedDuration(context: AudioContext): boolean {
    const remaining = remainingDuration(context)
    return remaining !== null && remaining <= 0.01
  }

  function limitSourceDuration(
    context: AudioContext,
    source: AudioScheduledSourceNode,
    naturalDuration: number,
  ) {
    const remaining = remainingDuration(context)
    if (remaining === null) return
    try {
      const stopAt = context.currentTime + Math.min(naturalDuration, remaining)
      source.stop(stopAt)
      if (activeSource === source) activeSourceStopAt = stopAt
    } catch {
      // 已停止
    }
  }

  function getOutputGain(context: AudioContext): GainNode {
    if (!outputGain || outputGain.context !== context) {
      outputGain = context.createGain()
      outputGain.connect(context.destination)
    }
    outputGain.gain.value = playbackVolume.value
    return outputGain
  }

  function getAudioContext(): AudioContext | null {
    if (!AudioContextClass) {
      return null
    }
    if (!audioContext || audioContext.state === 'closed') {
      audioContext = new AudioContextClass()
      outputGain = null
    }
    return audioContext
  }

  function applyVolume() {
    if (audioContext && outputGain) {
      outputGain.gain.value = playbackVolume.value
    }
  }

  function markUnlocked() {
    status.value = 'unlocked'
    if (statusTimer !== null) {
      clearInterval(statusTimer)
      statusTimer = null
    }
  }

  function checkAudioStatus() {
    if (status.value === 'unlocked') {
      return
    }
    if (audioContext?.state === 'running') {
      markUnlocked()
    }
  }

  function startStatusCheck() {
    if (statusTimer !== null || status.value === 'unlocked' || !AudioContextClass) {
      return
    }
    statusTimer = setInterval(checkAudioStatus, STATUS_CHECK_INTERVAL)
  }

  async function unlock(): Promise<boolean> {
    if (!AudioContextClass) {
      return false
    }
    if (status.value === 'unlocked') {
      // 暂停播放会挂起 AudioContext；再次播放前需恢复，否则新任务会静默卡住。
      const context = getAudioContext()
      if (!context) return false
      if (context.state === 'suspended') {
        // 先取消被暂停的队列，避免恢复 AudioContext 时旧铃声与新铃声同时发声。
        stopCurrent()
        try {
          await context.resume()
        } catch {
          return false
        }
      }
      return context.state === 'running'
    }
    if (pendingUnlock) {
      return pendingUnlock
    }

    pendingUnlock = (async () => {
      try {
        const context = getAudioContext()
        if (!context) {
          return false
        }
        if (context.state === 'suspended') {
          await context.resume()
        }
        // iOS Safari 需要在用户手势中播放一次静音音频才能解锁播放能力。
        const source = context.createBufferSource()
        source.buffer = context.createBuffer(1, 1, context.sampleRate)
        source.connect(context.destination)
        source.start(0)
        if (context.state !== 'running') {
          status.value = 'locked'
          return false
        }
        markUnlocked()
        return true
      } catch {
        status.value = 'locked'
        return false
      } finally {
        pendingUnlock = null
      }
    })()

    return pendingUnlock
  }

  function stopActiveSource() {
    if (activeSource) {
      activeSource.onended = null
      try {
        activeSource.stop()
      } catch {
        // 已停止
      }
      activeSource.disconnect()
      activeSource = null
    }
    activeSourceStopAt = null
  }

  function stopCurrent() {
    playbackToken += 1
    stopActiveSource()
    finishPlayback()
  }

  function startSource(source: AudioScheduledSourceNode, onEnded?: () => void) {
    stopActiveSource()
    activeSource = source
    source.onended = () => {
      if (activeSource === source) {
        activeSource = null
        if (onEnded) {
          onEnded()
        } else {
          finishPlayback()
        }
      }
    }
    source.start()
  }

  async function playAudioFile(file: File): Promise<boolean> {
    if (!(await unlock())) {
      return false
    }

    const context = getAudioContext()
    if (!context) {
      return false
    }

    try {
      const buffer = await context.decodeAudioData(await file.arrayBuffer())
      const source = context.createBufferSource()
      source.buffer = buffer
      source.connect(getOutputGain(context))
      finishPlayback()
      playbackToken += 1
      currentBellIndex.value = 0
      startSource(source)
      return true
    } catch {
      return false
    }
  }

  function playDefaultTone(context: AudioContext, onEnded?: () => void) {
    const remaining = remainingDuration(context)
    if (remaining !== null && remaining <= 0.005) {
      finishPlayback()
      return
    }
    const now = context.currentTime
    const scale = remaining === null ? 1 : Math.min(1, remaining / DEFAULT_TONE_DURATION)
    const toneDuration = DEFAULT_TONE_DURATION * scale
    const oscillator = context.createOscillator()
    const gain = context.createGain()

    oscillator.type = 'sine'
    oscillator.frequency.setValueAtTime(1046.5, now)
    oscillator.frequency.exponentialRampToValueAtTime(783.99, now + 1.2 * scale)
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.exponentialRampToValueAtTime(0.25, now + 0.02 * scale)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.4 * scale)

    oscillator.connect(gain)
    gain.connect(getOutputGain(context))
    startSource(oscillator, onEnded)
    oscillator.stop(now + toneDuration)
    if (activeSource === oscillator) activeSourceStopAt = now + toneDuration
  }

  async function playBell(audioFile?: File, volume = 1): Promise<boolean> {
    setVolume(volume)
    if (audioFile) {
      return playAudioFile(audioFile)
    }
    if (!(await unlock())) {
      return false
    }

    const context = getAudioContext()
    if (!context) {
      return false
    }

    finishPlayback()
    playbackToken += 1
    currentBellIndex.value = 0
    playDefaultTone(context)
    return true
  }

  function startBuffer(
    context: AudioContext,
    token: number,
    buffer: AudioBuffer,
    index: number,
  ) {
    const source = context.createBufferSource()
    source.buffer = buffer
    source.connect(getOutputGain(context))
    currentBellIndex.value = index
    if (!queueStarted) {
      playbackStartedAtMs.value = Date.now()
    }
    queueStarted = true
    cyclePlayed = true
    ensureDurationClock(context)
    startSource(source, () => {
      if (token !== playbackToken) return
      if (reachedDuration(context)) {
        currentBellIndex.value = index
        finishPlayback()
      } else {
        void playQueueItem(context, token)
      }
    })
    limitSourceDuration(context, source, buffer.duration)
  }

  function playQueueItem(context: AudioContext, token: number): Promise<boolean> {
    return new Promise((resolve) => {
      if (token !== playbackToken) {
        resolve(false)
        return
      }
      if (reachedDuration(context)) {
        // 达到设定的累计播放时长，停止后续铃声，保留当前铃声进度。
        currentBellIndex.value = Math.max(0, queueIndex - 1)
        finishPlayback()
        resolve(true)
        return
      }
      if (pendingQueue.length === 0) {
        // 任务未配置铃声时播放默认提示音；循环模式下重复播放直到达到播放时长。
        currentBellIndex.value = 0
        if (!queueStarted) {
          playbackStartedAtMs.value = Date.now()
        }
        ensureDurationClock(context)
        queueStarted = true
        cyclePlayed = true
        playDefaultTone(context, () => {
          if (token !== playbackToken) return
          if (!loopPlayback || reachedDuration(context)) {
            finishPlayback()
          } else {
            void playQueueItem(context, token)
          }
        })
        resolve(true)
        return
      }
      if (queueIndex >= pendingQueue.length) {
        if (loopPlayback && cyclePlayed) {
          // 一轮铃声播完后从头循环，持续到播放时长结束。
          queueIndex = 0
          cyclePlayed = false
        } else {
          // 非循环模式播完所有铃声即结束；循环模式下整轮都无法解码也按失败结束，避免无限重试。
          if (!loopPlayback || !queueStarted) {
            currentBellIndex.value = Math.max(0, queueIndex - 1)
          }
          const started = queueStarted
          finishPlayback()
          resolve(started)
          return
        }
      }
      const index = queueIndex
      const file = pendingQueue[index]
      queueIndex = index + 1
      if (!file) {
        resolve(playQueueItem(context, token))
        return
      }
      const cached = decodedQueue[index]
      if (cached !== undefined) {
        if (cached) {
          startBuffer(context, token, cached, index)
          resolve(true)
        } else {
          resolve(playQueueItem(context, token))
        }
        return
      }
      const decoding = decodePromises[index]
      if (!decoding) {
        resolve(playQueueItem(context, token))
        return
      }
      decoding.then((buffer) => {
        if (token !== playbackToken) {
          resolve(false)
          return
        }
        if (!buffer) {
          // 跳过无法解码的铃声，继续播放队列中的下一个
          resolve(playQueueItem(context, token))
          return
        }
        if (reachedDuration(context)) {
          currentBellIndex.value = Math.max(0, index)
          finishPlayback()
          resolve(true)
          return
        }
        startBuffer(context, token, buffer, index)
        resolve(true)
      })
    })
  }

  async function playSequence(
    audioFiles: File[] = [],
    volume = 1,
    task?: Omit<PlaybackTask, 'startedAt'>,
  ): Promise<boolean> {
    if (!(await unlock())) {
      return false
    }
    const context = getAudioContext()
    if (!context) {
      return false
    }
    setVolume(volume)
    const token = ++playbackToken
    clearDurationTimeout()
    pendingQueue = [...audioFiles]
    decodedQueue = new Array(pendingQueue.length).fill(undefined)
    queueIndex = 0
    queueStarted = false
    cyclePlayed = false
    setDurationLimit(task?.durationSeconds)
    // 未设置播放时长时强制关闭循环，防止无限循环播放。
    loopPlayback = Boolean(task?.loop) && playbackDuration !== null
    pausedTotalMs.value = 0
    pausedAtMs.value = null
    playbackStartedAtMs.value = null
    currentBellIndex.value = 0
    if (task) {
      const entry: PlaybackTask = { ...task, startedAt: new Date().toISOString() }
      currentTask.value = entry
      lastTask.value = entry
    }
    playbackState.value = 'playing'
    // 预先并行解码所有铃声：播放顺序循环时可直接复用，同时尽快得到铃声总时长用于计算结束时间。
    const sessionLength = pendingQueue.length
    if (sessionLength === 0) {
      bellTotalDuration.value = DEFAULT_TONE_DURATION
      decodePromises = []
    } else {
      bellTotalDuration.value = null
      let settled = 0
      let total = 0
      decodePromises = pendingQueue.map((file, index) => {
        const promise = file
          .arrayBuffer()
          .then((data) => context.decodeAudioData(data))
          .then((buffer) => {
            if (token === playbackToken) {
              decodedQueue[index] = buffer
            }
            return buffer
          })
          .catch(() => null)
          .then((buffer) => {
            if (token === playbackToken) {
              settled += 1
              if (buffer) total += buffer.duration
              if (settled === sessionLength) {
                bellTotalDuration.value = total
              }
            }
            return buffer
          })
        return promise
      })
    }
    const started = await playQueueItem(context, token)
    if (!started && token === playbackToken) {
      finishPlayback()
    }
    return started
  }

  async function playTask(
    task: Omit<PlaybackTask, 'startedAt'>,
    audioFiles: File[] = [],
    volume = 1,
  ): Promise<boolean> {
    return playSequence(audioFiles, volume, task)
  }

  async function pause(): Promise<boolean> {
    if (playbackState.value !== 'playing') return false
    const context = audioContext
    if (!context || context.state !== 'running') return false
    const pauseClock = context.currentTime
    clearDurationTimeout()
    try {
      await context.suspend()
      if (durationClockStarted && !durationPaused) {
        elapsedDuration += Math.max(0, pauseClock - durationRunStart)
        durationPaused = true
      }
      pausedAtClock = pauseClock
      pausedAtMs.value = Date.now()
      playbackState.value = 'paused'
      return true
    } catch {
      scheduleDurationTimeout(context)
      return false
    }
  }

  async function resume(): Promise<boolean> {
    if (playbackState.value !== 'paused') return false
    const context = audioContext
    if (!context) return false
    try {
      await context.resume()
      const now = context.currentTime
      if (durationPaused) {
        durationRunStart = now
        durationPaused = false
      }
      if (pausedAtMs.value !== null) {
        pausedTotalMs.value += Math.max(0, Date.now() - pausedAtMs.value)
        pausedAtMs.value = null
      }
      // 暂停期间不计入播放时长：重新安排当前音源的停止时刻，保证剩余时长从恢复后继续计算。
      if (activeSource && activeSourceStopAt !== null) {
        const leftover = Math.max(0, activeSourceStopAt - pausedAtClock)
        const stopAt = now + leftover
        try {
          activeSource.stop(stopAt)
          activeSourceStopAt = stopAt
        } catch {
          // 已停止
        }
      }
      playbackState.value = 'playing'
      scheduleDurationTimeout(context)
      return true
    } catch {
      return false
    }
  }

  async function stop(): Promise<boolean> {
    stopCurrent()
    if (audioContext?.state === 'suspended') {
      await audioContext.resume().catch(() => undefined)
    }
    return true
  }

  /** 解锁音频并播放一次默认提示音，用于首次授权。 */
  async function enableSound(): Promise<boolean> {
    const ok = await unlock()
    if (ok) {
      await playBell()
    }
    return ok
  }

  /** 设置当前播放音量（用于单次播放及播放中实时调整，不持久化） */
  function setVolume(value: number) {
    playbackVolume.value = Math.min(1, Math.max(0, value))
    applyVolume()
  }

  startStatusCheck()

  return {
    status: readonly(status),
    playbackVolume: readonly(playbackVolume),
    playbackState,
    currentTask,
    lastTask,
    currentBellIndex,
    displayTask,
    isPlaying,
    isPaused,
    effectiveDurationSeconds,
    getPlaybackEndAt,
    unlock,
    enableSound,
    playBell,
    playAudioFile,
    playSequence,
    playTask,
    pause,
    resume,
    stop,
    stopCurrent,
    setVolume,
  }
}, {
  persist: {
    key: 'web-school-bell:audio',
    pick: ['lastTask', 'currentBellIndex'],
  },
})
