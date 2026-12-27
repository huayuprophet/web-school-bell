<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { useNoticeStore } from '@/stores/notices'
import { useScheduleStore } from '@/stores/schedule'
import { useAudioStore } from '@/stores/audio'
import type { AppNotice, NoticeAction, NoticeActionKey } from '@/stores/notices'

const noticeStore = useNoticeStore()
const { notices } = storeToRefs(noticeStore)

const audioStore = useAudioStore()
const scheduleStore = useScheduleStore()
const pendingAction = ref<NoticeActionKey | null>(null)

async function handleAction(notice: AppNotice, action: NoticeAction) {
  if (action.key === 'dismiss') {
    noticeStore.remove(notice.id)
    return
  }

  if (action.key === 'select-folder') {
    const result = await scheduleStore.selectFolder()
    noticeStore.pushNotice({
      type: result.ok ? 'success' : 'warning',
      title: result.ok ? '项目文件夹已加载' : '选择项目文件夹',
      message: result.message,
    })
    return
  }

  if (action.key === 'reload') {
    window.location.reload()
    return
  }

  pendingAction.value = action.key
  try {
    if (await audioStore.unlock()) {
      await audioStore.playBell()
    }
  } finally {
    pendingAction.value = null
  }
}
</script>

<template>
  <n-space v-if="notices.length" vertical :size="12">
    <n-alert
      v-for="notice in notices"
      :key="notice.id"
      :type="notice.type"
      :title="notice.title"
      :closable="notice.closable !== false"
      @close="noticeStore.remove(notice.id)"
    >
      <n-flex vertical :size="12">
        <n-text class="notice-message">{{ notice.message }}</n-text>
        <n-flex justify="end" :size="8">
          <n-button
            v-if="notice.secondaryAction"
            size="small"
            quaternary
            :disabled="pendingAction !== null"
            @click="handleAction(notice, notice.secondaryAction)"
          >
            {{ notice.secondaryAction.label }}
          </n-button>
          <n-button
            v-if="notice.primaryAction"
            size="small"
            type="primary"
            :loading="pendingAction === notice.primaryAction.key"
            :disabled="pendingAction !== null && pendingAction !== notice.primaryAction.key"
            @click="handleAction(notice, notice.primaryAction)"
          >
            {{ notice.primaryAction.label }}
          </n-button>
        </n-flex>
      </n-flex>
    </n-alert>
  </n-space>
</template>

<style scoped>
.notice-message {
  word-break: break-word;
}
</style>
