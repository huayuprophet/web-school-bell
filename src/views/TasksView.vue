<script setup lang="ts">
import { computed, h, reactive, ref, watch } from 'vue'
import {
  NButton,
  NEmpty,
  NPopconfirm,
  NSwitch,
  NTag,
  NText,
  NTooltip,
  NTree,
  useDialog,
} from 'naive-ui'
import type {
  DataTableColumns,
  TransferRenderSourceList,
  TreeOption,
  TreeProps,
} from 'naive-ui'
import TaskVolumeControl from '@/components/TaskVolumeControl.vue'
import { useActionMessage } from '@/composables/useActionMessage'
import { useScheduleStore } from '@/stores/schedule'
import type { TaskInput } from '@/stores/schedule'
import { WEEKDAYS } from '@/types/bell'
import type { BellTask } from '@/types/bell'
import { formatWeekdays, normalizePath, normalizePlayDuration, normalizeVolume } from '@/utils/config'

interface BellTreeOption extends TreeOption {
  key: string
  label: string
  isLeaf?: boolean
  children?: BellTreeOption[]
  path?: string
  missing?: boolean
}

const scheduleStore = useScheduleStore()
const notify = useActionMessage()
const dialog = useDialog()

const showModal = ref(false)
const editingId = ref<string | null>(null)
const submitting = ref(false)

const form = reactive<TaskInput>({
  name: '',
  time: '08:00',
  bells: [],
  weekdays: [1, 2, 3, 4, 5],
  enabled: true,
  volume: 1,
  durationSeconds: null,
  loop: false,
})

const loopAvailable = computed(() => normalizePlayDuration(form.durationSeconds) !== undefined)

// 未设置有效播放时长时自动关闭循环播放，防止永久循环。
watch(loopAvailable, (available) => {
  if (!available) form.loop = false
})

const bellFileMap = computed(() => {
  const map = new Map<string, { path: string; name: string; missing: boolean }>()
  for (const entry of scheduleStore.audioFiles) {
    const path = normalizePath(entry.path)
    map.set(path, { path, name: entry.name, missing: false })
  }
  for (const bell of form.bells) {
    const path = normalizePath(bell)
    if (!map.has(path)) {
      map.set(path, { path, name: path, missing: true })
    }
  }
  return map
})

const sortedBellFiles = computed(() =>
  [...bellFileMap.value.values()].sort((a, b) => a.path.localeCompare(b.path, 'zh-CN')),
)

const bellTransferOptions = computed(() =>
  sortedBellFiles.value.map((item) => ({ label: item.path, value: item.path })),
)

let cachedBellTree: BellTreeOption[] = []
let cachedBellTreeKey = ''

const bellTreeOptions = computed<BellTreeOption[]>(() => {
  // 仅当文件列表或缺失铃声变化时重建树数据，避免勾选/排序时数据引用变化导致树展开状态被重置
  const key = sortedBellFiles.value
    .map((item) => `${item.path}\u0000${item.name}\u0000${item.missing ? 1 : 0}`)
    .join('\u0001')
  if (key === cachedBellTreeKey) return cachedBellTree
  cachedBellTreeKey = key
  const root: BellTreeOption[] = []
  const dirs = new Map<string, BellTreeOption>()
  for (const item of sortedBellFiles.value) {
    const segments = item.path.split('/')
    let siblings = root
    let dirPath = ''
    for (let i = 0; i < segments.length - 1; i++) {
      const segment = segments[i] ?? ''
      dirPath = dirPath ? `${dirPath}/${segment}` : segment
      let dir = dirs.get(dirPath)
      if (!dir) {
        dir = { key: `dir:${dirPath}`, label: segment, children: [] }
        dirs.set(dirPath, dir)
        siblings.push(dir)
      }
      siblings = dir.children ?? []
    }
    siblings.push({
      key: item.path,
      label: item.missing ? item.path : item.name,
      isLeaf: true,
      path: item.path,
      missing: item.missing,
    })
  }
  cachedBellTree = root
  return root
})

function filterBellTree(pattern: string, option: TreeOption): boolean {
  if (!pattern) return true
  const keyword = pattern.toLowerCase()
  const item = option as BellTreeOption
  const dirPath = item.key.startsWith('dir:') ? item.key.slice(4) : ''
  return (
    item.label.toLowerCase().includes(keyword) ||
    dirPath.toLowerCase().includes(keyword) ||
    (item.path ?? '').toLowerCase().includes(keyword)
  )
}

const renderBellTreeLabel: TreeProps['renderLabel'] = ({ option }) => {
  const item = option as BellTreeOption
  if (!item.missing) return item.label
  return h('span', { class: 'bell-tree-label' }, [
    item.label,
    h(NTag, { size: 'tiny', type: 'warning', bordered: false }, { default: () => '缺失' }),
  ])
}

function applyTreeCheckedKeys(
  keys: Array<string | number>,
  onCheck: (value: Array<string | number>) => void,
) {
  const selected = new Set(keys.map(String))
  const kept = form.bells.filter((bell) => selected.has(bell))
  const added = keys.map(String).filter((key) => !form.bells.includes(key))
  onCheck([...kept, ...added])
}

function handleTransferUpdate(value: Array<string | number> | null) {
  form.bells = (value ?? []).map(String)
}

const renderBellSourceList: TransferRenderSourceList = ({ onCheck, pattern }) =>
  h(NTree, {
    data: bellTreeOptions.value,
    checkable: true,
    cascade: true,
    checkStrategy: 'child',
    selectable: false,
    blockLine: true,
    defaultExpandAll: true,
    checkedKeys: form.bells,
    pattern,
    showIrrelevantNodes: false,
    filter: filterBellTree,
    renderLabel: renderBellTreeLabel,
    'onUpdate:checkedKeys': (keys: Array<string | number>) => applyTreeCheckedKeys(keys, onCheck),
  })

function moveBell(bells: string[], index: number, offset: number): string[] {
  const target = index + offset
  if (target < 0 || target >= bells.length) return bells
  const next = [...bells]
  const [item] = next.splice(index, 1)
  if (item !== undefined) next.splice(target, 0, item)
  return next
}

function removeBell(bells: string[], index: number): string[] {
  return bells.filter((_, i) => i !== index)
}

const renderBellTargetList: TransferRenderSourceList = ({ onCheck }) =>
  form.bells.length
    ? h('div', { class: 'transfer-target-list' }, [
        ...form.bells.map((bell, index) =>
          h('div', { key: bell, class: 'bell-order-row' }, [
            h('span', { class: 'bell-order-index' }, { default: () => `${index + 1}` }),
            h(
              NText,
              { depth: scheduleStore.resolveBell(bell) ? 1 : 3, class: 'bell-order-name' },
              { default: () => scheduleStore.describeBell(bell) },
            ),
            !scheduleStore.resolveBell(bell)
              ? h(
                  NTag,
                  { size: 'tiny', type: 'warning', bordered: false },
                  { default: () => '缺失' },
                )
              : null,
            h(NTooltip, { trigger: 'hover' }, {
              trigger: () =>
                h('div', { class: 'bell-order-actions' }, [
                  h(
                    NButton,
                    {
                      size: 'tiny',
                      quaternary: true,
                      disabled: index === 0,
                      title: '上移',
                      onClick: () => onCheck(moveBell(form.bells, index, -1)),
                    },
                    { default: () => '↑' },
                  ),
                  h(
                    NButton,
                    {
                      size: 'tiny',
                      quaternary: true,
                      disabled: index === form.bells.length - 1,
                      title: '下移',
                      onClick: () => onCheck(moveBell(form.bells, index, 1)),
                    },
                    { default: () => '↓' },
                  ),
                  h(
                    NButton,
                    {
                      size: 'tiny',
                      quaternary: true,
                      type: 'error',
                      title: '移除',
                      onClick: () => onCheck(removeBell(form.bells, index)),
                    },
                    { default: () => '×' },
                  ),
                ]),
              default: () => '调整顺序或移除铃声',
            }),
          ]),
        ),
        h(
          NText,
          { depth: 3, style: 'display: block; margin-top: 8px; font-size: 12px' },
          { default: () => '使用 ↑ / ↓ 调整播放顺序' },
        ),
      ])
    : h(NEmpty, { size: 'small', description: '从左侧目录树勾选铃声' })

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
    title: '铃声文件（按播放顺序）',
    key: 'bells',
    minWidth: 160,
    render: (row) => {
      const bells = scheduleStore.getTaskBells(row)
      if (bells.length === 0) {
        return h(NTag, { size: 'small', bordered: false }, { default: () => '默认提示音' })
      }
      return h(
        NTooltip,
        { trigger: 'hover' },
        {
          trigger: () =>
            h(
              'div',
              { class: 'bell-cell-list' },
              bells.map((bell, index) => {
                const entry = scheduleStore.resolveBell(bell)
                return h('span', { key: bell, class: 'bell-cell' }, [
                  bells.length > 1
                    ? h('span', { class: 'bell-order' }, { default: () => `${index + 1}.` })
                    : null,
                  h(NText, { depth: entry ? 1 : 3 }, { default: () => scheduleStore.describeBell(bell) }),
                  !entry
                    ? h(
                        NTag,
                        { size: 'tiny', type: 'warning', bordered: false },
                        { default: () => '缺失' },
                      )
                    : null,
                ])
              }),
            ),
          default: () => bells.join('\n'),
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
          { default: () => '仅手动播放' },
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
    title: '播放时长',
    key: 'durationSeconds',
    width: 100,
    render: (row) => {
      const duration = normalizePlayDuration(row.durationSeconds)
      if (duration === undefined) {
        return h(NText, { depth: 3, class: 'task-duration' }, { default: () => '完整播放' })
      }
      return h(
        NText,
        { depth: 1, class: 'task-duration' },
        { default: () => (row.loop ? `${duration} 秒（循环）` : `${duration} 秒`) },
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
          void notify(scheduleStore.setTaskEnabled(row.id, value), 'error')
        },
      }),
  },
  {
    title: '操作',
    key: 'actions',
    width: 165,
    render: (row) =>
      h('div', { class: 'row-actions' }, [
        h(
          NButton,
          { size: 'tiny', quaternary: true, type: 'primary', onClick: () => void notify(scheduleStore.executeTask(row)) },
          { default: () => '执行' },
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

function resetForm() {
  form.name = ''
  form.time = '08:00'
  form.bells = scheduleStore.audioFiles[0]?.path ? [scheduleStore.audioFiles[0].path] : []
  form.weekdays = [1, 2, 3, 4, 5]
  form.enabled = true
  form.volume = 1
  form.durationSeconds = null
  form.loop = false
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
  form.bells = scheduleStore.getTaskBells(task)
  form.weekdays = [...task.weekdays]
  form.enabled = task.enabled
  form.volume = normalizeVolume(task.volume)
  form.durationSeconds = task.durationSeconds ?? null
  form.loop = Boolean(task.loop) && normalizePlayDuration(task.durationSeconds) !== undefined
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
    notify(result, 'error')
    if (result.ok) showModal.value = false
  } finally {
    submitting.value = false
  }
}

async function handleDelete(task: BellTask) {
  await notify(scheduleStore.removeTask(task.id), 'error')
}

function handleSaveConfig() {
  void notify(scheduleStore.saveConfig(), 'error')
}

function handleSelectFolder() {
  void notify(scheduleStore.selectFolder())
}

function handleReload() {
  void notify(scheduleStore.reload())
}

function handleExport() {
  notify(scheduleStore.exportConfig(), 'error')
}

function handleClearAll() {
  dialog.warning({
    title: '清空任务',
    content: '确定要清空所有播放任务并保存配置吗？',
    positiveText: '确定清空',
    negativeText: '取消',
    onPositiveClick: () => void notify(scheduleStore.clearTasks(), 'error'),
  })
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
          <n-tag :bordered="false" size="small">共 {{ scheduleStore.sortedTasks.length }} 项</n-tag>
        </n-flex>
      </template>
      <template #header-extra>
        <n-space :size="8">
          <n-text depth="3" style="font-size: 12px">
            {{ formatWeekdays([1, 2, 3, 4, 5, 6, 7]) }}可逐日勾选；全不选表示不自动播放，仅手动执行
          </n-text>
          <n-popconfirm
            v-if="scheduleStore.sortedTasks.length"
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
        :data="scheduleStore.sortedTasks"
        :bordered="false"
        :single-line="false"
        :row-key="(row: BellTask) => row.id"
        :pagination="{ pageSize: 20, showSizePicker: true, pageSizes: [10, 20, 50] }"
        :scroll-x="1060"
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
      style="width: 760px; max-width: 95vw"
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
          <n-transfer
            class="bell-transfer"
            :value="form.bells"
            :options="bellTransferOptions"
            source-title="项目铃声目录"
            target-title="已选铃声"
            source-filterable
            source-filter-placeholder="搜索铃声文件"
            :render-source-list="renderBellSourceList"
            :render-target-list="renderBellTargetList"
            @update:value="handleTransferUpdate"
          />
          <template #feedback>
            <n-text depth="3" style="font-size: 12px">
              在左侧目录树勾选铃声（可勾选文件夹批量添加），右侧用 ↑ / ↓ 调整播放顺序；不选则使用系统默认提示音
            </n-text>
          </template>
        </n-form-item>

        <n-form-item label="播放时长（秒）">
          <n-flex vertical :size="8" style="width: 100%">
            <n-flex align="center" :size="16">
              <n-input-number
                v-model:value="form.durationSeconds"
                :min="0"
                :max="86400"
                :step="1"
                placeholder="0 或留空（播完所有铃声）"
                clearable
                style="width: 240px"
              />
              <n-tooltip :disabled="loopAvailable" trigger="hover">
                <template #trigger>
                  <n-flex align="center" :size="8">
                    <n-switch v-model:value="form.loop" :disabled="!loopAvailable" />
                    <n-text :depth="loopAvailable ? 1 : 3">循环播放</n-text>
                  </n-flex>
                </template>
                需先将播放时长设为大于 0 的秒数，循环播放到时长结束，避免无限循环
              </n-tooltip>
            </n-flex>
            <n-text depth="3" style="font-size: 12px">
              多铃声按顺序累计计时，例如设为 10 秒则播到第 10 秒结束；设为 0 或留空表示播完所有铃声。
              循环播放需配合大于 0 的播放时长：开启后铃声会重复播放直至达到播放时长；未开启时播放时长与铃声哪个先到即停止。
            </n-text>
          </n-flex>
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
              <n-button size="tiny" quaternary @click="setWeekdays([])">仅手动</n-button>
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
                {{ form.weekdays.length ? `将在${formatWeekdays(form.weekdays)}自动播放` : '不勾选任何星期则不自动播放，仅可通过「执行」手动播放' }}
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

.task-duration {
  font-variant-numeric: tabular-nums;
}

.bell-cell {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.bell-cell-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.bell-order {
  color: #18a058;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.bell-transfer {
  width: 100%;
  height: 320px;
}

.bell-transfer :deep(.bell-tree-label) {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.bell-transfer :deep(.transfer-target-list) {
  padding: 4px 10px;
}

.bell-transfer :deep(.bell-order-row) {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 0;
}

.bell-transfer :deep(.bell-order-row + .bell-order-row) {
  border-top: 1px solid #edf0f4;
}

.bell-transfer :deep(.bell-order-index) {
  flex: none;
  width: 20px;
  height: 20px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: #e8f8ee;
  color: #18a058;
  font-size: 12px;
  font-weight: 600;
}

.bell-transfer :deep(.bell-order-name) {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
}

.bell-transfer :deep(.bell-order-actions) {
  display: flex;
  flex: none;
  gap: 2px;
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
