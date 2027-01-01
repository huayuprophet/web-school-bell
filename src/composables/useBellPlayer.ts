import { computed, reactive } from 'vue'
import { useMessage } from 'naive-ui'
import { useAudioStore } from '@/stores/audio'
import { useScheduleStore } from '@/stores/schedule'
import type { ActionResult } from '@/stores/schedule'
import type { AudioFileEntry } from '@/types/bell'

export interface BellTaskSource {
  id: string
  name: string
  bell: string
  bells?: string[]
}

/** 统一的铃声操作入口，供各页面/组件复用，与具体视图解耦。 */
export function useBellPlayer(options: { silent?: boolean } = {}) {
  const audioStore = useAudioStore()
  const scheduleStore = useScheduleStore()
  // 根布局位于 n-message-provider 之上，需通过 silent 跳过消息提示。
  const message = options.silent ? null : useMessage()

  const status = computed(() => audioStore.status)
  const playbackState = computed(() => audioStore.playbackState)
  const currentTask = computed(() => audioStore.currentTask)
  const currentBellIndex = computed(() => audioStore.currentBellIndex)
  const displayTask = computed(() => audioStore.displayTask)
  const isPlaying = computed(() => audioStore.isPlaying)
  const isPaused = computed(() => audioStore.isPaused)

  function resolveBell(bellPath: string): AudioFileEntry | undefined {
    return scheduleStore.resolveBell(bellPath)
  }

  function notify(result: ActionResult, failType: 'warning' | 'error' = 'warning'): ActionResult {
    if (message) {
      message[result.ok ? 'success' : failType](result.message)
    }
    return result
  }

  /** 解锁音频并播放一次默认提示音，用于首次授权。 */
  async function enableSound(): Promise<boolean> {
    const ok = await audioStore.unlock()
    if (ok) {
      await audioStore.playBell()
    }
    return ok
  }

  /** 试听指定的铃声文件（留空播放默认提示音），可指定试听音量。 */
  function preview(bellPath: string, volume?: number): Promise<ActionResult> {
    return scheduleStore.previewBell(bellPath, volume).then((result) => notify(result))
  }

  /** 按顺序试听多个铃声文件。 */
  function previewList(bellPaths: string[], volume?: number): Promise<ActionResult> {
    return scheduleStore.previewBells(bellPaths, volume).then((result) => notify(result))
  }

  /** 试听当前项目的代表性铃声（首个任务铃声 / 首个音频文件 / 默认提示音）。 */
  function testSound(): Promise<ActionResult> {
    const firstTask = scheduleStore.tasks.find((task) => task.bell)
    return preview(firstTask?.bell || scheduleStore.audioFiles[0]?.path || '', firstTask?.volume)
  }

  /** 手动立即执行一个任务，并写入播放记录。 */
  function execute(source: BellTaskSource): Promise<ActionResult> {
    return scheduleStore.executeTask(source).then((result) => notify(result))
  }

  async function pause(): Promise<boolean> {
    const ok = await audioStore.pause()
    if (!ok) message?.warning('暂停失败，请确认声音已启用')
    return ok
  }

  async function resume(): Promise<boolean> {
    const ok = await audioStore.resume()
    if (!ok) message?.warning('继续播放失败')
    return ok
  }

  async function stop(): Promise<boolean> {
    return audioStore.stop()
  }

  return reactive({
    status,
    playbackState,
    currentTask,
    currentBellIndex,
    displayTask,
    isPlaying,
    isPaused,
    resolveBell,
    enableSound,
    preview,
    previewList,
    testSound,
    execute,
    pause,
    resume,
    stop,
  })
}
