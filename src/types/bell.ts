export const WEEKDAYS = [
  { value: 1, label: '周一', short: '一' },
  { value: 2, label: '周二', short: '二' },
  { value: 3, label: '周三', short: '三' },
  { value: 4, label: '周四', short: '四' },
  { value: 5, label: '周五', short: '五' },
  { value: 6, label: '周六', short: '六' },
  { value: 7, label: '周日', short: '日' },
] as const

export interface BellTask {
  id: string
  name: string
  time: string
  /** 首个铃声路径，兼容旧配置；实际播放以 bells 为准 */
  bell: string
  /** 按播放顺序排列的铃声路径列表；为空表示默认提示音 */
  bells: string[]
  /** 1=周一 ... 7=周日；为空表示单次播放（不重复） */
  weekdays: number[]
  enabled: boolean
  /** 播放音量 0~1，默认 1 */
  volume: number
  /** 本次任务累计播放时长（秒）；缺省表示播完所有铃声 */
  durationSeconds?: number
  /** 单次任务最近一次播放日期 YYYY-MM-DD */
  lastPlayedDate?: string
}

export interface ProjectConfig {
  version: number
  tasks: BellTask[]
}

export interface AudioFileEntry {
  /** 相对于项目文件夹的路径，使用 / 分隔 */
  path: string
  name: string
  size: number
  file: File
}

export interface ConfigFileEntry {
  path: string
  name: string
  file: File
}

export type FolderAccessMode = 'readwrite' | 'readonly' | 'none'

export interface PlayLog {
  id: string
  taskId: string
  taskName: string
  bell: string
  date: string
  time: string
  /** 实际播放发生时的 ISO 时间戳，用于区分真实播放记录 */
  createdAt: string
  /** 本次播放按顺序排列的铃声路径，兼容旧记录时取 bell */
  bells?: string[]
  status: 'played' | 'failed'
  message?: string
}
