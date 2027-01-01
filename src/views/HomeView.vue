<script setup lang="ts">
import { computed } from 'vue'
import { useMessage } from 'naive-ui'
import { useBellPlayer } from '@/composables/useBellPlayer'
import { useScheduleStore } from '@/stores/schedule'
import { formatWeekdays } from '@/utils/config'

const scheduleStore = useScheduleStore()
const player = useBellPlayer()
const message = useMessage()

const clockText = computed(() => scheduleStore.currentNow.toLocaleTimeString('zh-CN', { hour12: false }))
const dateText = computed(() =>
  scheduleStore.currentNow.toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  }),
)

function describeTaskBells(task: { bell: string; bells?: string[] }): string {
  const bells = task.bells?.length ? task.bells : task.bell ? [task.bell] : []
  if (bells.length === 0) return '默认提示音'
  return bells
    .map((bell) => player.resolveBell(bell)?.name || (bell ? '铃声缺失' : '默认提示音'))
    .join(' → ')
}

function describeLogBells(log: { bell: string; bells?: string[] }): string {
  const bells = log.bells?.length ? log.bells : log.bell ? [log.bell] : []
  return bells.length ? bells.join(' → ') : '默认提示音'
}

const todayPlayedTaskIds = computed(
  () =>
    new Set(
      scheduleStore.playLogs
        .filter((log) => log.date === scheduleStore.todayDate && log.status === 'played')
        .map((log) => log.taskId),
    ),
)

const nextCountdown = computed(() => {
  const next = scheduleStore.nextTask
  if (!next) return ''
  const [hour, minute] = next.time.split(':').map(Number)
  if (hour === undefined || minute === undefined) return ''
  const target = new Date(scheduleStore.currentNow)
  target.setHours(hour, minute, 0, 0)
  const diff = Math.max(0, Math.floor((target.getTime() - scheduleStore.currentNow.getTime()) / 1000))
  const hours = Math.floor(diff / 3600)
  const minutes = Math.floor((diff % 3600) / 60)
  const seconds = diff % 60
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
})

async function handleSelectFolder() {
  const result = await scheduleStore.selectFolder()
  message[result.ok ? 'success' : 'warning'](result.message)
}
</script>

<template>
  <div class="home-page">
    <n-flex align="center" justify="space-between" :size="12" class="page-heading">
      <div>
        <n-h2 style="margin: 0">首页</n-h2>
        <n-text depth="3">{{ dateText }}</n-text>
      </div>
      <n-flex align="center" :size="16">
        <n-text class="clock-text">{{ clockText }}</n-text>
        <n-button v-if="!scheduleStore.isReady" type="primary" size="small" @click="handleSelectFolder">
          选择项目文件夹
        </n-button>
      </n-flex>
    </n-flex>

    <n-alert v-if="scheduleStore.nextTask" type="info" class="next-alert">
      下一次响铃：<strong>{{ scheduleStore.nextTask.time }} {{ scheduleStore.nextTask.name }}</strong>
      （{{ formatWeekdays(scheduleStore.nextTask.weekdays) }}）· 倒计时 {{ nextCountdown }}
    </n-alert>

    <n-grid cols="1 s:2 l:4" responsive="screen" :x-gap="16" :y-gap="16">
      <n-grid-item>
        <n-card title="今日已播放">
          <n-statistic label="成功播放次数" :value="scheduleStore.todayPlayedCount" suffix="次" />
        </n-card>
      </n-grid-item>
      <n-grid-item>
        <n-card title="今日播放安排">
          <n-statistic label="计划任务" :value="scheduleStore.todayTasks.length" suffix="项" />
        </n-card>
      </n-grid-item>
      <n-grid-item>
        <n-card title="播放任务">
          <n-statistic label="总任务 / 已启用" :value="scheduleStore.tasks.length" :suffix="`/ ${scheduleStore.tasks.filter((t) => t.enabled).length}`" />
        </n-card>
      </n-grid-item>
      <n-grid-item>
        <n-card title="铃声文件">
          <n-statistic label="项目文件夹内" :value="scheduleStore.audioFiles.length" suffix="个" />
        </n-card>
      </n-grid-item>
    </n-grid>

    <n-card class="schedule-card" title="今日播放安排">
      <template #header-extra>
        <n-tag type="success" :bordered="false">共 {{ scheduleStore.todayTasks.length }} 条</n-tag>
      </template>
      <n-list v-if="scheduleStore.todayTasks.length">
        <n-list-item v-for="item in scheduleStore.todayTasks" :key="item.id">
          <n-flex align="center" justify="space-between" :size="16">
            <n-flex align="center" :size="16">
              <n-text class="schedule-time">{{ item.time }}</n-text>
              <n-text strong>{{ item.name }}</n-text>
              <n-text depth="3" style="font-size: 12px">
                {{ describeTaskBells(item) }}
              </n-text>
            </n-flex>
            <n-flex align="center" :size="12">
              <n-text depth="3" style="font-size: 12px">{{ formatWeekdays(item.weekdays) }}</n-text>
              <n-tag
                :type="todayPlayedTaskIds.has(item.id) ? 'success' : 'default'"
                size="small"
                :bordered="false"
              >
                {{ todayPlayedTaskIds.has(item.id) ? '已播放' : '待播放' }}
              </n-tag>
            </n-flex>
          </n-flex>
        </n-list-item>
      </n-list>
      <n-empty v-else description="今天没有待播放的任务" />
    </n-card>

    <n-card class="schedule-card" title="最近播放记录">
      <template #header-extra>
        <n-tag :bordered="false">真实播放历史</n-tag>
      </template>
      <n-list v-if="scheduleStore.playLogs.length">
        <n-list-item v-for="log in scheduleStore.playLogs.slice(0, 10)" :key="log.id">
          <n-flex align="center" justify="space-between" :size="16">
            <n-flex align="center" :size="12">
              <n-text class="schedule-time">{{ log.date }} {{ log.time }}</n-text>
              <n-text>{{ log.taskName }}</n-text>
              <n-text depth="3" style="font-size: 12px">{{ describeLogBells(log) }}</n-text>
            </n-flex>
            <n-tag :type="log.status === 'played' ? 'success' : 'warning'" size="small" :bordered="false">
              {{ log.status === 'played' ? '播放成功' : log.message || '播放失败' }}
            </n-tag>
          </n-flex>
        </n-list-item>
      </n-list>
      <n-empty v-else description="暂无播放历史，任务实际播放后会在此显示" />
    </n-card>
  </div>
</template>

<style scoped>
.page-heading {
  margin-bottom: 20px;
  align-items: center;
}

.clock-text {
  font-size: 24px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: #18a058;
}

.next-alert {
  margin-bottom: 16px;
}

.schedule-card {
  margin-top: 16px;
}

.schedule-time {
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  color: #18a058;
}
</style>
