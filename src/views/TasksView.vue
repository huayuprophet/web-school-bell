<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { h } from 'vue'
import {
  NButton,
  NPopconfirm,
  NSwitch,
  NTag,
  NText,
  NTooltip,
  useDialog,
  useMessage,
} from 'naive-ui'
import type { DataTableColumns } from 'naive-ui'
import TaskVolumeControl from '@/components/TaskVolumeControl.vue'
import { useBellPlayer } from '@/composables/useBellPlayer'
import { useScheduleStore } from '@/stores/schedule'
import type { TaskInput } from '@/stores/schedule'
import { WEEKDAYS } from '@/types/bell'
import type { BellTask } from '@/types/bell'
import { formatWeekdays, normalizeVolume } from '@/utils/config'

const scheduleStore = useScheduleStore()
const player = useBellPlayer()
const message = useMessage()
const dialog = useDialog()

const showModal = ref(false)
const editingId = ref<string | null>(null)
const submitting = ref(false)
const previewing = ref(false)

const form = reactive<TaskInput>({
  name: '',
  time: '08:00',
  bell: '',
  weekdays: [1, 2, 3, 4, 5],
  enabled: true,
  volume: 1,
})

const bellOptions = computed(() => {
  const options = scheduleStore.audioFiles.map((entry) => ({
    label: entry.path,
    value: entry.path,
  }))
  if (form.bell && !options.some((item) => item.value === form.bell)) {
    options.unshift({ label: `${form.bell}（文件缺失）`, value: form.bell })
  }
  return [{ label: '默认提示音（不指定文件）', value: '' }, ...options]
})

const columns: DataTableColumns<BellTask> = [
  {
    title: '播放时间',
    key: 'time',
    width: 92,
    sorter: (a, b) => a.time.localeCompare(b.time),
    render: (row) =>
      h(NText, { strong: true, class: 'task-time' }, { default: () => row.time }),
  },
  {
    title: '任务名称',
    key: 'name',
    minWidth: 110,
    render: (row) =>
      h('span', { class: 'task-name' }, row.name),
  },
  {
    title: '铃声文件',
    key: 'bell',
    minWidth: 140,
    render: (row) => {
      if (!row.bell) {
        return h(NTag, { size: 'small', bordered: false }, { default: () => '默认提示音' })
      }
      const entry = player.resolveBell(row.bell)
      const label = entry?.name ?? row.bell.split('/').pop() ?? row.bell
      return h(
        NTooltip,
        { trigger: 'hover' },
        {
          trigger: () =>
            h(
              'span',
              { class: 'bell-cell' },
              [
                h(NText, { depth: entry ? 1 : 3 }, { default: () => label }),
                !entry
                  ? h(
                      NTag,
                      { size: 'tiny', type: 'warning', bordered: false },
                      { default: () => '缺失' },
                    )
                  : null,
              ],
            ),
          default: () => row.bell,
        },
      )
    },
  },
  {
    title: '重复播放（周一至周日）',
    key: 'weekdays',
    minWidth: 205,
    render: (row) => {
      if (row.weekdays.length === 0) {
        return h(
          NTag,
          { size: 'small', type: 'info', bordered: false },
          { default: () => '单次播放' },
        )
      }
      return h(
        'div',
        { class: 'weekday-tags' },
        WEEKDAYS.map((day) =>
          h(
            NTag,
            {
              key: day.value,
              size: 'small',
              bordered: false,
              type: row.weekdays.includes(day.value) ? 'success' : 'default',
              class: row.weekdays.includes(day.value) ? 'day-on' : 'day-off',
            },
            { default: () => day.short },
          ),
        ),
      )
    },
  },
  {
    title: '音量',
    key: 'volume',
    width: 100,
    render: (row) => h(TaskVolumeControl, { task: row }),
  },
  {
    title: '启用',
    key: 'enabled',
    width: 66,
    render: (row) =>
      h(NSwitch, {
        size: 'small',
        value: row.enabled,
        'onUpdate:value': (value: boolean) => {
          void scheduleStore.setTaskEnabled(row.id, value).then((result) => {
            message[result.ok ? 'success' : 'error'](result.message)
          })
        },
      }),
  },
  {
    title: '操作',
    key: 'actions',
    width: 200,
    render: (row) =>
      h('div', { class: 'row-actions' }, [
        h(
          NButton,
          { size: 'tiny', quaternary: true, type: 'primary', onClick: () => void handleExecute(row) },
          { default: () => '执行' },
        ),
        h(
          NButton,
          { size: 'tiny', quaternary: true, onClick: () => void handlePreview(row.bell) },
          { default: () => '试听' },
        ),
        h(
          NButton,
          { size: 'tiny', quaternary: true, onClick: () => openEdit(row) },
          { default: () => '编辑' },
        ),
        h(
          NPopconfirm,
          {
            'positive-text': '删除',
            'negative-text': '取消',
            onPositiveClick: () => void handleDelete(row),
          },
          {
            trigger: () =>
              h(NButton, { size: 'tiny', quaternary: true, type: 'error' }, { default: () => '删除' }),
            default: () => `确定删除任务「${row.name}」吗？`,
          },
        ),
      ]),
  },
]

const sortedTasks = computed(() =>
  [...scheduleStore.tasks].sort((a, b) => a.time.localeCompare(b.time) || a.name.localeCompare(b.name, 'zh-CN')),
)

function resetForm() {
  form.name = ''
  form.time = '08:00'
  form.bell = scheduleStore.audioFiles[0]?.path ?? ''
  form.weekdays = [1, 2, 3, 4, 5]
  form.enabled = true
  form.volume = 1
}

function openCreate() {
  editingId.value = null
  resetForm()
  showModal.value = true
}

function openEdit(task: BellTask) {
  editingId.value = task.id
  form.name = task.name
  form.time = task.time
  form.bell = task.bell
  form.weekdays = [...task.weekdays]
  form.enabled = task.enabled
  form.volume = normalizeVolume(task.volume)
  showModal.value = true
}

function setWeekdays(days: number[]) {
  form.weekdays = [...days]
}

async function handleSubmit() {
  submitting.value = true
  try {
    const result = editingId.value
      ? await scheduleStore.updateTask(editingId.value, { ...form, weekdays: [...form.weekdays] })
      : await scheduleStore.addTask({ ...form, weekdays: [...form.weekdays] })
    if (result.ok) {
      message.success(result.message)
      showModal.value = false
    } else {
      message.error(result.message)
    }
  } finally {
    submitting.value = false
  }
}

async function handleDelete(task: BellTask) {
  const result = await scheduleStore.removeTask(task.id)
  message[result.ok ? 'success' : 'error'](result.message)
}

async function handlePreview(bell: string, volume = 1) {
  previewing.value = true
  try {
    await player.preview(bell, volume)
  } finally {
    previewing.value = false
  }
}

async function handleExecute(task: BellTask) {
  await player.execute(task)
}

async function handleSaveConfig() {
  const result = await scheduleStore.saveConfig()
  message[result.ok ? 'success' : 'error'](result.message)
}

async function handleSelectFolder() {
  const result = await scheduleStore.selectFolder()
  message[result.ok ? 'success' : 'warning'](result.message)
}

async function handleReload() {
  const result = await scheduleStore.reload()
  message[result.ok ? 'success' : 'warning'](result.message)
}

function handleExport() {
  const result = scheduleStore.exportConfig()
  message[result.ok ? 'success' : 'error'](result.message)
}

function handleClearAll() {
  dialog.warning({
    title: '清空任务',
    content: '确定要清空所有播放任务并保存配置吗？',
    positiveText: '确定清空',
    negativeText: '取消',
    onPositiveClick: () => void handleSaveConfigAfterClear(),
  })
}

async function handleSaveConfigAfterClear() {
  scheduleStore.tasks = []
  const result = await scheduleStore.saveConfig()
  message[result.ok ? 'success' : 'error'](result.message)
}
</script>

<template>
  <div class="tasks-page">
    <n-flex align="center" justify="space-between" :size="12" class="page-heading">
      <div>
        <n-h2 style="margin: 0">播放任务</n-h2>
        <n-text depth="3" class="heading-sub">
          <template v-if="scheduleStore.isReady">
            项目文件夹：{{ scheduleStore.folderName }} · 配置文件：{{ scheduleStore.configPath }}
            <n-tag size="small" :type="scheduleStore.isReadOnly ? 'warning' : 'success'" :bordered="false">
              {{ scheduleStore.isReadOnly ? '只读模式' : '可读写' }}
            </n-tag>
          </template>
          <template v-else>尚未选择项目文件夹，任务与铃声将从您选择的文件夹中读取</template>
        </n-text>
      </div>

      <n-space :size="8">
        <n-button v-if="!scheduleStore.isReady" type="primary" @click="handleSelectFolder">
          选择项目文件夹
        </n-button>
        <n-button v-else quaternary size="small" @click="handleReload">重新读取</n-button>
        <n-button v-if="scheduleStore.isReadOnly" size="small" @click="handleExport">导出配置</n-button>
        <n-button
          v-if="scheduleStore.isReady"
          size="small"
          :loading="scheduleStore.saving"
          @click="handleSaveConfig"
        >
          保存配置
        </n-button>
        <n-button type="primary" @click="openCreate">添加任务</n-button>
      </n-space>
    </n-flex>

    <n-alert v-if="scheduleStore.isReady && scheduleStore.audioFiles.length === 0" type="warning" class="folder-alert">
      当前项目文件夹中未发现音频文件（支持 mp3 / wav / ogg / m4a / aac / flac 等）。可在「铃声管理」中选择音频文件写入项目文件夹。
    </n-alert>

    <n-card :bordered="false">
      <template #header>
        <n-flex align="center" :size="10">
          <span>任务列表</span>
          <n-tag :bordered="false" size="small">共 {{ sortedTasks.length }} 项</n-tag>
        </n-flex>
      </template>
      <template #header-extra>
        <n-space :size="8">
          <n-text depth="3" style="font-size: 12px">
            {{ formatWeekdays([1, 2, 3, 4, 5, 6, 7]) }}可逐日勾选；全不选表示仅播放一次
          </n-text>
          <n-popconfirm
            v-if="sortedTasks.length"
            positive-text="确定"
            negative-text="取消"
            @positive-click="handleClearAll"
          >
            <template #trigger>
              <n-button size="tiny" quaternary type="error">清空</n-button>
            </template>
            确定清空全部任务？
          </n-popconfirm>
        </n-space>
      </template>

      <n-data-table
        :columns="columns"
        :data="sortedTasks"
        :bordered="false"
        :single-line="false"
        :row-key="(row: BellTask) => row.id"
        :pagination="{ pageSize: 20, showSizePicker: true, pageSizes: [10, 20, 50] }"
        :scroll-x="960"
      >
        <template #empty>
          <n-empty description="暂无播放任务，点击右上角「添加任务」创建">
            <template #extra>
              <n-button size="small" type="primary" @click="openCreate">添加任务</n-button>
            </template>
          </n-empty>
        </template>
      </n-data-table>
    </n-card>

    <n-modal
      v-model:show="showModal"
      preset="card"
      :title="editingId ? '编辑播放任务' : '添加播放任务'"
      style="width: 620px; max-width: 95vw"
      :mask-closable="false"
    >
      <n-form label-placement="left" label-width="110" :show-require-mark="false">
        <n-form-item label="任务名称" required>
          <n-input v-model:value="form.name" placeholder="例如：上课铃、眼保健操" clearable />
        </n-form-item>

        <n-form-item label="播放时间" required>
          <n-time-picker
            v-model:formatted-value="form.time"
            format="HH:mm"
            value-format="HH:mm"
            placeholder="选择时间"
            style="width: 180px"
          />
        </n-form-item>

        <n-form-item label="响铃文件">
          <n-flex :size="8" style="width: 100%" align="center">
            <n-select
              v-model:value="form.bell"
              :options="bellOptions"
              filterable
              clearable
              placeholder="从项目文件夹中选择铃声文件"
              style="flex: 1"
            />
            <n-button :loading="previewing" @click="handlePreview(form.bell, form.volume)">试听</n-button>
          </n-flex>
          <template #feedback>
            <n-text depth="3" style="font-size: 12px">
              铃声文件来自项目文件夹；留空则使用系统默认提示音
            </n-text>
          </template>
        </n-form-item>

        <n-form-item label="响铃音量">
          <n-flex :size="12" align="center" style="width: 100%">
            <n-slider
              v-model:value="form.volume"
              :min="0"
              :max="1"
              :step="0.01"
              :format-tooltip="(value: number) => `${Math.round(value * 100)}%`"
              style="flex: 1"
            />
            <n-text style="width: 44px; text-align: right">{{ Math.round(form.volume * 100) }}%</n-text>
          </n-flex>
          <template #feedback>
            <n-text depth="3" style="font-size: 12px">
              仅对该任务生效；也可在任务列表中直接点击音量调整
            </n-text>
          </template>
        </n-form-item>

        <n-form-item label="重复播放">
          <div style="width: 100%">
            <n-space :size="4" style="margin-bottom: 10px">
              <n-button size="tiny" quaternary @click="setWeekdays([1, 2, 3, 4, 5, 6, 7])">每天</n-button>
              <n-button size="tiny" quaternary @click="setWeekdays([1, 2, 3, 4, 5])">工作日</n-button>
              <n-button size="tiny" quaternary @click="setWeekdays([6, 7])">周末</n-button>
              <n-button size="tiny" quaternary @click="setWeekdays([])">仅一次</n-button>
            </n-space>
            <n-checkbox-group v-model:value="form.weekdays">
              <n-grid cols="7" :x-gap="6">
                <n-grid-item v-for="day in WEEKDAYS" :key="day.value">
                  <n-checkbox :value="day.value" :label="day.label" />
                </n-grid-item>
              </n-grid>
            </n-checkbox-group>
            <div style="margin-top: 8px">
              <n-text depth="3" style="font-size: 12px">
                {{ form.weekdays.length ? `将在${formatWeekdays(form.weekdays)}自动播放` : '不勾选任何星期则仅自动播放一次' }}
              </n-text>
            </div>
          </div>
        </n-form-item>

        <n-form-item label="启用任务">
          <n-switch v-model:value="form.enabled" />
        </n-form-item>
      </n-form>

      <template #footer>
        <n-flex justify="end" :size="10">
          <n-button @click="showModal = false">取消</n-button>
          <n-button type="primary" :loading="submitting" @click="handleSubmit">
            {{ editingId ? '保存修改' : '添加任务' }}
          </n-button>
        </n-flex>
      </template>
    </n-modal>
  </div>
</template>

<style scoped>
.page-heading {
  margin-bottom: 20px;
  align-items: flex-start;
}

.heading-sub {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
  font-size: 13px;
}

.folder-alert {
  margin-bottom: 16px;
}

.task-time {
  font-variant-numeric: tabular-nums;
  color: #18a058;
  font-size: 15px;
}

.task-name {
  font-weight: 500;
}

.bell-cell {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.weekday-tags {
  display: flex;
  gap: 3px;
}

.day-on {
  background-color: #e8f8ee;
  color: #18a058;
}

.day-off {
  opacity: 0.45;
}

.row-actions {
  display: flex;
  align-items: center;
  gap: 2px;
}
</style>
