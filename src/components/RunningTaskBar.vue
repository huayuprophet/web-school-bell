<script setup lang="ts">
import { computed } from 'vue'
import { useAudioStore } from '@/stores/audio'
import { useScheduleStore } from '@/stores/schedule'

const audioStore = useAudioStore()
const scheduleStore = useScheduleStore()

const task = computed(() => audioStore.displayTask)
const statusLabel = computed(() => {
  if (!task.value) return '暂无任务'
  if (audioStore.isPlaying) return '正在运行'
  if (audioStore.isPaused) return '已暂停'
  return '上次运行'
})
const statusType = computed(() => {
  if (audioStore.isPlaying) return 'success'
  if (audioStore.isPaused) return 'warning'
  return 'default'
})
const startedText = computed(() => {
  if (!task.value?.startedAt) return ''
  const date = new Date(task.value.startedAt)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
})
const bellName = computed(() => {
  if (!task.value) return '默认提示音'
  const bells = scheduleStore.getTaskBells(task.value)
  if (bells.length === 0) return '默认提示音'
  const index = Math.min(audioStore.currentBellIndex, bells.length - 1)
  const name = scheduleStore.describeBell(bells[index] ?? '')
  return bells.length > 1 ? `${index + 1}/${bells.length} · ${name}` : name
})
const durationText = computed(() => {
  const current = task.value
  if (!current?.durationSeconds) return ''
  return current.loop
    ? ` · 限 ${current.durationSeconds} 秒（循环）`
    : ` · 限 ${current.durationSeconds} 秒`
})
const endTimeText = computed(() => {
  if (!audioStore.currentTask) return ''
  const now = scheduleStore.currentNow
  const endAt = audioStore.getPlaybackEndAt(now.getTime())
  if (!endAt) return ''
  const pad = (value: number) => String(value).padStart(2, '0')
  const clock = `${pad(endAt.getHours())}:${pad(endAt.getMinutes())}:${pad(endAt.getSeconds())}`
  const sameDay =
    endAt.getFullYear() === now.getFullYear() &&
    endAt.getMonth() === now.getMonth() &&
    endAt.getDate() === now.getDate()
  const datePrefix = sameDay ? '' : `${pad(endAt.getMonth() + 1)}-${pad(endAt.getDate())} `
  return `${datePrefix}${clock}`
})

async function handlePause() {
  await audioStore.pause()
}

async function handleResume() {
  await audioStore.resume()
}

async function handleStop() {
  await audioStore.stop()
}

async function handleExecute() {
  const current = audioStore.displayTask
  if (!current) return
  await scheduleStore.executeTask(current)
}
</script>

<template>
  <div class="running-task-bar">
    <div class="running-task-info">
      <span class="status-dot" :class="`status-${statusType}`" />
      <n-tag :type="statusType" size="small" :bordered="false">{{ statusLabel }}</n-tag>
      <n-text class="task-name" :strong="Boolean(task)">
        {{ task ? task.name : '尚无运行记录' }}
      </n-text>
      <n-text v-if="task" depth="3" class="task-meta">
        {{ startedText }} · {{ bellName }}{{ durationText }}
      </n-text>
      <n-text v-if="endTimeText" depth="2" class="task-meta task-end-time">
        {{ audioStore.isPaused ? '暂停中 · 预计结束' : '结束时间' }} {{ endTimeText }}
      </n-text>
    </div>

    <n-button-group size="small">
      <n-tooltip trigger="hover">
        <template #trigger>
          <n-button :disabled="!audioStore.isPlaying" @click="handlePause">暂停</n-button>
        </template>
        暂停当前铃声
      </n-tooltip>
      <n-tooltip trigger="hover">
        <template #trigger>
          <n-button :disabled="!audioStore.isPaused" @click="handleResume">继续</n-button>
        </template>
        继续播放
      </n-tooltip>
      <n-tooltip trigger="hover">
        <template #trigger>
          <n-button :disabled="!audioStore.currentTask" @click="handleStop">停止</n-button>
        </template>
        停止当前播放
      </n-tooltip>
      <n-tooltip trigger="hover">
        <template #trigger>
          <n-button :disabled="!task" type="primary" ghost @click="handleExecute">执行</n-button>
        </template>
        立即执行该任务
      </n-tooltip>
    </n-button-group>
  </div>
</template>

<style scoped>
.running-task-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  padding: 5px 10px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #f8fafc;
}

.running-task-info {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}

.status-dot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #cbd5e1;
}

.status-dot.status-success {
  background: #18a058;
  box-shadow: 0 0 0 3px rgba(24, 160, 88, 0.18);
}

.status-dot.status-warning {
  background: #f0a020;
}

.task-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
}

.task-meta {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.task-end-time {
  flex: none;
  color: #18a058;
}
</style>
