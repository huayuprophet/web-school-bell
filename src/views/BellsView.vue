<script setup lang="ts">
import { computed, h, ref } from 'vue'
import { NButton, NTag } from 'naive-ui'
import type { DataTableColumns } from 'naive-ui'
import { useActionMessage } from '@/composables/useActionMessage'
import { useAudioStore } from '@/stores/audio'
import { useScheduleStore } from '@/stores/schedule'
import type { AudioFileEntry } from '@/types/bell'

const audioStore = useAudioStore()
const scheduleStore = useScheduleStore()
const notify = useActionMessage()
const fileInput = ref<HTMLInputElement | null>(null)
const uploading = ref(false)
const previewingPath = ref('')

const columns: DataTableColumns<AudioFileEntry> = [
  {
    title: '铃声文件（相对项目文件夹路径）',
    key: 'path',
    render: (row) => h('span', { class: 'file-path' }, row.path),
  },
  {
    title: '大小',
    key: 'size',
    width: 110,
    render: (row) => h('span', { class: 'file-size' }, formatSize(row.size)),
  },
  {
    title: '关联任务',
    key: 'usage',
    width: 110,
    render: (row) => {
      const count = scheduleStore.getTaskUsageCount(row.path)
      return h(
        NTag,
        { size: 'small', bordered: false, type: count ? 'success' : 'default' },
        { default: () => `${count} 项` },
      )
    },
  },
  {
    title: '操作',
    key: 'actions',
    width: 110,
    render: (row) => {
      const active = previewingPath.value === row.path
      return h(
        NButton,
        {
          size: 'tiny',
          quaternary: true,
          type: active ? 'error' : 'default',
          onClick: () => void handlePreview(row),
        },
        { default: () => (active ? '取消试听' : '试听') },
      )
    },
  },
]

const sortedFiles = computed(() => scheduleStore.audioFiles)

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

async function handlePreview(entry: AudioFileEntry) {
  if (previewingPath.value === entry.path) {
    await audioStore.stop()
    previewingPath.value = ''
    return
  }
  const result = await notify(scheduleStore.previewBell(entry.path))
  previewingPath.value = result.ok ? entry.path : ''
}

async function handleFilesSelected(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (!files.length) return
  uploading.value = true
  try {
    for (const file of files) {
      await notify(scheduleStore.uploadAudioFile(file), 'error')
    }
  } finally {
    uploading.value = false
  }
}

function handleSelectFolder() {
  void notify(scheduleStore.selectFolder())
}
</script>

<template>
  <div class="bells-page">
    <n-flex align="center" justify="space-between" :size="12" class="page-heading">
      <div>
        <n-h2 style="margin: 0">铃声管理</n-h2>
        <n-text depth="3" class="heading-sub">
          从项目文件夹「{{ scheduleStore.folderName || '未选择' }}」中自动扫描音频文件
        </n-text>
      </div>
      <n-space :size="8">
        <n-button v-if="!scheduleStore.isReady" type="primary" @click="handleSelectFolder">
          选择项目文件夹
        </n-button>
        <template v-else>
          <input
            ref="fileInput"
            type="file"
            accept="audio/*"
            multiple
            style="display: none"
            @change="handleFilesSelected"
          />
          <n-button
            type="primary"
            :disabled="scheduleStore.isReadOnly"
            :loading="uploading"
            @click="fileInput?.click()"
          >
            上传铃声到项目文件夹
          </n-button>
        </template>
      </n-space>
    </n-flex>

    <n-alert v-if="scheduleStore.isReadOnly && scheduleStore.isReady" type="info" class="page-alert">
      当前为只读模式（浏览器不支持可写目录访问或未授予写入权限），只能读取项目文件夹内的铃声文件。使用 Chrome / Edge 并选择「可读写」可上传新铃声。
    </n-alert>
    <n-alert v-else-if="!scheduleStore.isReady" type="info" class="page-alert">
      请先选择包含铃声文件和配置文件（config.json）的项目文件夹。
    </n-alert>

    <n-card :bordered="false">
      <template #header>
        <n-flex align="center" :size="10">
          <span>音频文件</span>
          <n-tag :bordered="false" size="small">共 {{ sortedFiles.length }} 个</n-tag>
        </n-flex>
      </template>
      <template #header-extra>
        <n-text depth="3" style="font-size: 12px">
          支持 mp3 / wav / ogg / m4a / aac / flac / webm / opus
        </n-text>
      </template>
      <n-data-table
        :columns="columns"
        :data="sortedFiles"
        :pagination="{ pageSize: 20, showSizePicker: true, pageSizes: [10, 20, 50] }"
        :bordered="false"
        :scroll-x="640"
      >
        <template #empty>
          <n-empty description="项目文件夹中暂无音频文件" />
        </template>
      </n-data-table>
    </n-card>
  </div>
</template>

<style scoped>
.page-heading {
  margin-bottom: 20px;
  align-items: flex-start;
}

.heading-sub {
  display: inline-block;
  margin-top: 6px;
  font-size: 13px;
}

.page-alert {
  margin-bottom: 16px;
}

.file-path {
  font-variant-numeric: tabular-nums;
  word-break: break-all;
}

.file-size {
  color: #666;
  font-size: 13px;
}
</style>
