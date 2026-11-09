<script setup lang="ts">
const bellNames = ['上课铃', '下课铃', '课间操', '午休铃'] as const

const schedules = Array.from({ length: 24 }, (_, index) => {
  const hour = String(7 + Math.floor(index / 2)).padStart(2, '0')
  const minute = index % 2 === 0 ? '00' : '30'

  return {
    id: index + 1,
    time: `${hour}:${minute}`,
    name: bellNames[index % bellNames.length] ?? '上课铃',
    duration: `${5 + (index % 3) * 3} 秒`,
    played: index < 6,
  }
})
</script>

<template>
  <n-flex vertical :size="6" class="page-heading">
    <n-h2>首页</n-h2>
    <n-p>以下为示例内容，用于验证主内容区域的滚动效果。</n-p>
  </n-flex>

  <n-grid cols="1 s:2 l:4" responsive="screen" :x-gap="16" :y-gap="16">
    <n-grid-item>
      <n-card title="今日播报">
        <n-statistic label="已完成播放" :value="8" suffix="次" />
      </n-card>
    </n-grid-item>
    <n-grid-item>
      <n-card title="启用铃声">
        <n-statistic label="当前铃声数量" :value="12" suffix="个" />
      </n-card>
    </n-grid-item>
    <n-grid-item>
      <n-card title="播放计划">
        <n-statistic label="待执行计划" :value="3" suffix="项" />
      </n-card>
    </n-grid-item>
    <n-grid-item>
      <n-card title="在线设备">
        <n-statistic label="当前在线" :value="6" suffix="台" />
      </n-card>
    </n-grid-item>
  </n-grid>

  <n-card class="schedule-card" title="今日播放安排">
    <template #header-extra>
      <n-tag type="success" :bordered="false">共 {{ schedules.length }} 条</n-tag>
    </template>

    <n-list>
      <n-list-item v-for="item in schedules" :key="item.id">
        <n-flex align="center" justify="space-between" :size="16">
          <n-flex align="center" :size="16">
            <n-text class="schedule-time">{{ item.time }}</n-text>
            <n-text>{{ item.name }}</n-text>
          </n-flex>
          <n-flex align="center" :size="16">
            <n-text depth="3">{{ item.duration }}</n-text>
            <n-tag :type="item.played ? 'success' : 'default'" size="small" :bordered="false">
              {{ item.played ? '已播放' : '未播放' }}
            </n-tag>
          </n-flex>
        </n-flex>
      </n-list-item>
    </n-list>
  </n-card>
</template>

<style scoped>
.page-heading {
  margin-bottom: 20px;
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
