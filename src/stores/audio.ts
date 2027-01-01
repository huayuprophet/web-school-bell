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
  startedAt: string
}

type AudioContextConstructor = typeof AudioContext

const AudioContextClass: AudioContextConstructor | undefined =
  typeof window === 'undefined'
    ? undefined
    : (window.AudioContext ??
      (window as Window & { webkitAudioContext?: AudioContextConstructor }).webkitAudioContext)

const STATUS_CHECK_INTERVAL = 3000

export const useAudioStore = defineStore('audio', () => {
  const status = ref<AudioPermissionStatus>(AudioContextClass ? 'locked' : 'unsupported')
  const playbackVolume = ref(1)
  const playbackState = ref<PlaybackState>('idle')
  const currentTask = ref<PlaybackTask | null>(null)
  const lastTask = ref<PlaybackTask | null>(null)
  const currentBellIndex = ref(0)

  let audioContext: AudioContext | null = null
  let pendingUnlock: Promise<boolean> | null = null
  let statusTimer: ReturnType<typeof setInterval> | null = null
  let activeSource: AudioScheduledSourceNode | null = null
  let outputGain: GainNode | null = null
  let playbackToken = 0
  let pendingQueue: File[] = []
  let queueIndex = 0
  let queueStarted = false
  /** 累计播放时长（秒）；null 表示不限时长，播完所有铃声为止 */
  let playbackDuration: number | null = null
  let durationStartTime = 0
  let durationClockStarted = false

  const displayTask = computed(() => currentTask.value ?? lastTask.value)
  const isPlaying = computed(() => playbackState.value === 'playing')
  const isPaused = computed(() => playbackState.value === 'paused')

  function finishPlayback() {
    playbackState.value = 'idle'
    currentTask.value = null
    pendingQueue = []
    queueIndex = 0
    queueStarted = false
    playbackDuration = null
    durationClockStarted = false
  }

  function setDurationLimit(durationSeconds?: number) {
    playbackDuration = normalizePlayDuration(durationSeconds) ?? null
    durationClockStarted = false
  }

  /** 以 AudioContext.currentTime 计时；暂停时 currentTime 停止推进，因此暂停时间不计入时长。 */
  function beginDurationClock(context: AudioContext, durationSeconds?: number) {
    setDurationLimit(durationSeconds)
    if (playbackDuration !== null) {
      durationStartTime = context.currentTime
      durationClockStarted = true
    }
  }

  function ensureDurationClock(context: AudioContext) {
    if (playbackDuration !== null && !durationClockStarted) {
      durationStartTime = context.currentTime
      durationClockStarted = true
    }
  }

  function remainingDuration(context: AudioContext): number | null {
    if (playbackDuration === null) return null
    if (!durationClockStarted) return playbackDuration
    return Math.max(0, playbackDuration - (context.currentTime - durationStartTime))
  }

  function reachedDuration(context: AudioContext): boolean {
    const remaining = remainingDuration(context)
    return remaining !== null && remaining <= 0.01
  }

  function limitSourceDuration(
    context: AudioContext,
    source: AudioScheduledSourceNode,
    naturalDuration?: number,
  ) {
    const remaining = remainingDuration(context)
    if (remaining === null) return
    const limit = naturalDuration === undefined ? remaining : Math.min(naturalDuration, remaining)
    try {
      source.stop(context.currentTime + Math.max(0, limit))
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

  async function playAudioFile(file: File, durationSeconds?: number): Promise<boolean> {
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
      beginDurationClock(context, durationSeconds)
      startSource(source)
      limitSourceDuration(context, source, buffer.duration)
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
    const scale = remaining === null ? 1 : Math.min(1, remaining / 1.5)
    const toneDuration = 1.5 * scale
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
  }

  async function playBell(audioFile?: File, volume = 1, durationSeconds?: number): Promise<boolean> {
    setVolume(volume)
    if (audioFile) {
      return playAudioFile(audioFile, durationSeconds)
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
    beginDurationClock(context, durationSeconds)
    playDefaultTone(context)
    return true
  }

  function playQueueItem(context: AudioContext, token: number): Promise<boolean> {
    return new Promise((resolve) => {
      if (token !== playbackToken) {
        resolve(false)
        return
      }
      if (queueIndex >= pendingQueue.length) {
        if (queueStarted) {
          // 保留最后一个已播放铃声的下标，供运行栏展示上次运行进度。
          currentBellIndex.value = Math.max(0, queueIndex - 1)
          finishPlayback()
          resolve(true)
        } else if (pendingQueue.length === 0) {
          // 任务未配置铃声时播放默认提示音，属于一次成功的播放。
          currentBellIndex.value = 0
          ensureDurationClock(context)
          playDefaultTone(context, () => {
            if (token === playbackToken) finishPlayback()
          })
          resolve(true)
        } else {
          // 队列中的铃声全部解码失败，按失败处理。
          resolve(false)
        }
        return
      }
      if (reachedDuration(context)) {
        // 达到设定的累计播放时长，停止后续铃声，保留当前铃声进度。
        currentBellIndex.value = Math.max(0, queueIndex - 1)
        finishPlayback()
        resolve(true)
        return
      }
      const file = pendingQueue[queueIndex]
      queueIndex += 1
      if (!file) {
        resolve(playQueueItem(context, token))
        return
      }
      file
        .arrayBuffer()
        .then((data) => context.decodeAudioData(data))
        .then((buffer) => {
          if (token !== playbackToken) {
            resolve(false)
            return
          }
          if (reachedDuration(context)) {
            currentBellIndex.value = Math.max(0, queueIndex - 2)
            finishPlayback()
            resolve(true)
            return
          }
          const source = context.createBufferSource()
          source.buffer = buffer
          source.connect(getOutputGain(context))
          currentBellIndex.value = queueIndex - 1
          queueStarted = true
          ensureDurationClock(context)
          startSource(source, () => {
            if (token !== playbackToken) return
            if (reachedDuration(context)) {
              currentBellIndex.value = Math.max(0, queueIndex - 1)
              finishPlayback()
            } else {
              void playQueueItem(context, token)
            }
          })
          limitSourceDuration(context, source, buffer.duration)
          resolve(true)
        })
        .catch(() => {
          // 跳过无法解码的铃声，继续播放队列中的下一个
          resolve(playQueueItem(context, token))
        })
    })
  }

  async function playSequence(
    audioFiles: File[] = [],
    volume = 1,
    task?: Omit<PlaybackTask, 'startedAt'>,
    durationSeconds?: number,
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
    pendingQueue = [...audioFiles]
    queueIndex = 0
    queueStarted = false
    setDurationLimit(durationSeconds ?? task?.durationSeconds)
    currentBellIndex.value = 0
    if (task) {
      const entry: PlaybackTask = { ...task, startedAt: new Date().toISOString() }
      currentTask.value = entry
      lastTask.value = entry
    }
    playbackState.value = 'playing'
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
    return playSequence(audioFiles, volume, task, task.durationSeconds)
  }

  async function pause(): Promise<boolean> {
    if (playbackState.value !== 'playing') return false
    const context = audioContext
    if (!context || context.state !== 'running') return false
    try {
      await context.suspend()
      playbackState.value = 'paused'
      return true
    } catch {
      return false
    }
  }

  async function resume(): Promise<boolean> {
    if (playbackState.value !== 'paused') return false
    const context = audioContext
    if (!context) return false
    try {
      await context.resume()
      playbackState.value = 'playing'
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
