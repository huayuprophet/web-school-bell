<script setup lang="ts">
import { computed } from 'vue'
import { useActionMessage } from '@/composables/useActionMessage'
import { useScheduleStore } from '@/stores/schedule'
import { isDirectoryPickerSupported } from '@/utils/projectFiles'

const scheduleStore = useScheduleStore()
const notify = useActionMessage()

const pickerSupported = isDirectoryPickerSupported()
const lastSavedText = computed(() =>
  scheduleStore.lastSavedAt
    ? new Date(scheduleStore.lastSavedAt).toLocaleString('zh-CN')
    : '尚未修改保存',
)

const configSample = `{
  "version": 1,
  "tasks": [
    {
      "id": "task-1",
      "name": "上课铃",
      "time": "08:00",
      "bell": "bells/class-begin.mp3",
      "bells": ["bells/class-begin.mp3", "bells/class-over.wav"],
      "weekdays": [1, 2, 3, 4, 5],
      "enabled": true,
      "volume": 0.8,
      "durationSeconds": 10,
      "loop": true
    }
  ]
}`

function handleSelectFolder() {
  void notify(scheduleStore.selectFolder())
}

function handleReload() {
  void notify(scheduleStore.reload())
}

function handleSave() {
  void notify(scheduleStore.saveConfig(), 'error')
}

function handleExport() {
  notify(scheduleStore.exportConfig(), 'error')
}

async function handleDisconnect() {
  await scheduleStore.disconnect()
  notify({ ok: true, message: '已断开项目文件夹' })
}
</script>

<template>
  <div class="settings-page">
    <n-flex vertical :size="6" class="page-heading">
      <n-h2 style="margin: 0">系统设置</n-h2>
      <n-p style="margin: 0">选择项目文件夹，从中读取配置文件与铃声文件。</n-p>
    </n-flex>

    <n-card title="项目文件夹" :bordered="false" class="section-card">
      <n-flex vertical :size="16">
        <n-alert
          :type="scheduleStore.isReady ? 'success' : 'info'"
          :title="scheduleStore.isReady ? `已连接：${scheduleStore.folderName}` : '未选择项目文件夹'"
        >
          {{
            scheduleStore.isReady
              ? `读取权限：${scheduleStore.isReadOnly ? '只读（浏览器降级模式）' : '可读写'}；配置文件：${scheduleStore.configPath}；铃声文件：${scheduleStore.audioFiles.length} 个；任务：${scheduleStore.tasks.length} 项；最近保存：${lastSavedText}`
              : '点击「选择项目文件夹」，应用会自动扫描其中的音频文件与配置文件（优先读取 config.json，也支持 tasks.json / schedule.json 等），并在修改任务后写回配置文件。'
          }}
        </n-alert>

        <n-space :size="10">
          <n-button type="primary" :loading="scheduleStore.loading" @click="handleSelectFolder">
            {{ scheduleStore.isReady ? '重新选择项目文件夹' : '选择项目文件夹' }}
          </n-button>
          <n-button v-if="scheduleStore.isReady" :loading="scheduleStore.loading" @click="handleReload">
            重新读取文件
          </n-button>
          <n-button
            v-if="scheduleStore.isReady"
            :loading="scheduleStore.saving"
            @click="handleSave"
          >
            保存配置
          </n-button>
          <n-button v-if="scheduleStore.isReadOnly && scheduleStore.isReady" @click="handleExport">
            导出 config.json
          </n-button>
          <n-button v-if="scheduleStore.isReady" quaternary type="error" @click="handleDisconnect">
            断开文件夹
          </n-button>
        </n-space>

        <n-text depth="3" style="font-size: 12px">
          浏览器支持：
          {{
            pickerSupported
              ? '当前浏览器支持 File System Access API，可直接读写所选文件夹（需在 HTTPS 或 localhost 环境）。'
              : '当前浏览器不支持可写目录访问，将使用只读方式读取所选文件夹，修改保存在浏览器本地，可通过「导出 config.json」下载。建议使用 Chrome / Edge 以获得完整功能。'
          }}
        </n-text>
      </n-flex>
    </n-card>

    <n-card title="配置文件格式" :bordered="false" class="section-card">
      <n-flex vertical :size="12">
        <n-text depth="2">
          在项目文件夹中放置 <code>config.json</code>（或 <code>tasks.json</code> / <code>schedule.json</code>）即可加载任务；新增或修改任务时会自动写回该文件。
        </n-text>
        <pre class="config-sample">{{ configSample }}</pre>
        <n-ul style="margin: 0; padding-left: 20px">
          <li><code>time</code>：播放时间，24 小时制 <code>HH:mm</code></li>
          <li><code>name</code>：任务名称</li>
          <li><code>bell</code>：首个响铃文件相对于项目文件夹的路径（兼容旧配置），留空则使用默认提示音</li>
          <li><code>bells</code>：按顺序播放的响铃文件路径数组；留空或 <code>[]</code> 则使用默认提示音</li>
          <li><code>weekdays</code>：重复播放的星期，<code>1</code>=周一 … <code>7</code>=周日；为空数组表示不自动播放，仅手动执行</li>
          <li><code>enabled</code>：是否启用该任务</li>
          <li><code>volume</code>：该任务的播放音量，<code>0</code>~<code>1</code>（也支持 <code>0</code>~<code>100</code> 百分比）；缺省为 <code>1</code></li>
          <li><code>durationSeconds</code>：累计播放时长（秒），多铃声按序累计计时，到达即结束任务；设为 <code>0</code>、缺省或省略表示不限制时长、播完所有铃声（也兼容 <code>duration</code> / <code>playDuration</code>）</li>
          <li><code>loop</code>：是否循环播放铃声；仅在设置了大于 0 的 <code>durationSeconds</code> 时生效，铃声会重复播放直到达到播放时长（也兼容 <code>loopPlayback</code> / <code>repeatLoop</code>）</li>
        </n-ul>
      </n-flex>
    </n-card>
  </div>
</template>

<style scoped>
.page-heading {
  margin-bottom: 20px;
}

.section-card {
  margin-bottom: 16px;
}

.config-sample {
  margin: 0;
  padding: 14px 16px;
  border-radius: 8px;
  background: #f2f4f7;
  color: #2c3e50;
  font-size: 13px;
  line-height: 1.6;
  overflow-x: auto;
}

code {
  padding: 1px 5px;
  border-radius: 4px;
  background: #eef1f5;
  font-size: 12px;
}
</style>
