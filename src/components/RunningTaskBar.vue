<script setup lang="ts">
import { computed } from 'vue'
import { useBellPlayer } from '@/composables/useBellPlayer'

const player = useBellPlayer()

const task = computed(() => player.displayTask)
const statusLabel = computed(() => {
  if (!task.value) return '暂无任务'
  if (player.isPlaying) return '正在运行'
  if (player.isPaused) return '已暂停'
  return '上次运行'
})
const statusType = computed(() => {
  if (player.isPlaying) return 'success'
  if (player.isPaused) return 'warning'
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
  const bells = task.value.bells?.length ? task.value.bells : task.value.bell ? [task.value.bell] : []
  if (bells.length === 0) return '默认提示音'
  const index = Math.min(player.currentBellIndex, bells.length - 1)
  const name = bells[index]?.split('/').pop() ?? '默认提示音'
  return bells.length > 1 ? `${index + 1}/${bells.length} · ${name}` : name
})

async function handlePause() {
  await player.pause()
}

async function handleResume() {
  await player.resume()
}

async function handleStop() {
  await player.stop()
}

async function handleExecute() {
  const current = player.displayTask
  if (!current) return
  await player.execute(current)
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
        {{ startedText }} · {{ bellName }}
      </n-text>
    </div>

    <n-button-group size="small">
      <n-tooltip trigger="hover">
        <template #trigger>
          <n-button :disabled="!player.isPlaying" @click="handlePause">暂停</n-button>
        </template>
        暂停当前铃声
      </n-tooltip>
      <n-tooltip trigger="hover">
        <template #trigger>
          <n-button :disabled="!player.isPaused" @click="handleResume">继续</n-button>
        </template>
        继续播放
      </n-tooltip>
      <n-tooltip trigger="hover">
        <template #trigger>
          <n-button :disabled="!player.currentTask" @click="handleStop">停止</n-button>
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
</style>
