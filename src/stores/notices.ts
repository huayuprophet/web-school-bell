import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { AudioPermissionStatus } from '@/stores/audio'

export type NoticeActionKey = 'enable-sound' | 'select-folder' | 'dismiss' | 'reload'

export interface NoticeAction {
  key: NoticeActionKey
  label: string
}

export interface AppNotice {
  id: string
  type: 'error' | 'info' | 'success' | 'warning'
  title: string
  message: string
  primaryAction?: NoticeAction
  secondaryAction?: NoticeAction
  closable?: boolean
}

const AUDIO_NOTICE_ID = 'audio-permission'
const AUDIO_UNSUPPORTED_NOTICE_ID = 'audio-unsupported'
const FOLDER_NOTICE_ID = 'project-folder'

export const useNoticeStore = defineStore('notices', () => {
  const notices = ref<AppNotice[]>([])

  function upsert(notice: AppNotice) {
    const index = notices.value.findIndex((item) => item.id === notice.id)
    if (index === -1) {
      notices.value.push(notice)
    } else {
      notices.value[index] = notice
    }
  }

  function remove(id: string) {
    notices.value = notices.value.filter((item) => item.id !== id)
  }

  function syncAudioStatus(status: AudioPermissionStatus) {
    if (status === 'locked') {
      upsert({
        id: AUDIO_NOTICE_ID,
        type: 'warning',
        title: '需要启用声音权限',
        message:
          '浏览器的自动播放策略要求在用户交互后才能播放声音，请点击“启用声音”完成授权。',
        primaryAction: {
          key: 'enable-sound',
          label: '启用声音',
        },
        secondaryAction: {
          key: 'dismiss',
          label: '稍后再说',
        },
        closable: false,
      })
      remove(AUDIO_UNSUPPORTED_NOTICE_ID)
      return
    }

    if (status === 'unsupported') {
      upsert({
        id: AUDIO_UNSUPPORTED_NOTICE_ID,
        type: 'error',
        title: '浏览器不支持音频',
        message: '当前浏览器不支持 Web Audio API，无法播放铃声，请更换浏览器。',
        primaryAction: {
          key: 'reload',
          label: '刷新页面',
        },
        secondaryAction: {
          key: 'dismiss',
          label: '知道了',
        },
        closable: false,
      })
      remove(AUDIO_NOTICE_ID)
      return
    }

    remove(AUDIO_NOTICE_ID)
    remove(AUDIO_UNSUPPORTED_NOTICE_ID)
  }

  function pushNotice(notice: Omit<AppNotice, 'id'>, autoDismissMs = 6000) {
    const id = `${notice.type}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    upsert({ ...notice, id, closable: notice.closable ?? true })
    if (autoDismissMs > 0) {
      setTimeout(() => remove(id), autoDismissMs)
    }
    return id
  }

  function syncFolderStatus(ready: boolean) {
    if (ready) {
      remove(FOLDER_NOTICE_ID)
      return
    }
    upsert({
      id: FOLDER_NOTICE_ID,
      type: 'info',
      title: '请选择项目文件夹',
      message:
        '铃声文件与任务配置（config.json）都从您选择的项目文件夹中读取，选择后可添加播放任务。',
      primaryAction: {
        key: 'select-folder',
        label: '选择项目文件夹',
      },
      secondaryAction: {
        key: 'dismiss',
        label: '稍后再说',
      },
      closable: false,
    })
  }

  return {
    notices,
    remove,
    pushNotice,
    syncAudioStatus,
    syncFolderStatus,
  }
})
