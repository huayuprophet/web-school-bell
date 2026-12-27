import { defineStore } from 'pinia'
import { readonly, ref } from 'vue'

export type AudioPermissionStatus = 'unsupported' | 'locked' | 'unlocked'

type AudioContextConstructor = typeof AudioContext

const AudioContextClass: AudioContextConstructor | undefined =
  typeof window === 'undefined'
    ? undefined
    : (window.AudioContext ??
      (window as Window & { webkitAudioContext?: AudioContextConstructor }).webkitAudioContext)

const STATUS_CHECK_INTERVAL = 3000

export const useAudioStore = defineStore('audio', () => {
  const status = ref<AudioPermissionStatus>(AudioContextClass ? 'locked' : 'unsupported')
  const volume = ref(1)

  let audioContext: AudioContext | null = null
  let pendingUnlock: Promise<boolean> | null = null
  let statusTimer: ReturnType<typeof setInterval> | null = null
  let activeSource: AudioBufferSourceNode | null = null
  let outputGain: GainNode | null = null

  function getOutputGain(context: AudioContext): GainNode {
    if (!outputGain || outputGain.context !== context) {
      outputGain = context.createGain()
      outputGain.connect(context.destination)
    }
    outputGain.gain.value = volume.value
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
      outputGain.gain.value = volume.value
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
      return true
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

  function stopCurrent() {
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
      stopCurrent()
      const source = context.createBufferSource()
      source.buffer = buffer
      source.connect(getOutputGain(context))
      activeSource = source
      source.onended = () => {
        if (activeSource === source) activeSource = null
      }
      source.start(0)
      return true
    } catch {
      return false
    }
  }

  async function playBell(audioFile?: File): Promise<boolean> {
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

    stopCurrent()
    const now = context.currentTime
    const oscillator = context.createOscillator()
    const gain = context.createGain()

    oscillator.type = 'sine'
    oscillator.frequency.setValueAtTime(1046.5, now)
    oscillator.frequency.exponentialRampToValueAtTime(783.99, now + 1.2)
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.exponentialRampToValueAtTime(0.25, now + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.4)

    oscillator.connect(gain)
    gain.connect(getOutputGain(context))
    oscillator.start(now)
    oscillator.stop(now + 1.5)
    return true
  }

  function setVolume(value: number) {
    volume.value = Math.min(1, Math.max(0, value))
    applyVolume()
  }

  startStatusCheck()

  return {
    status: readonly(status),
    volume,
    unlock,
    playBell,
    playAudioFile,
    stopCurrent,
    setVolume,
  }
}, {
  persist: {
    key: 'web-school-bell:audio',
    pick: ['volume'],
  },
})
