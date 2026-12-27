<script setup lang="ts">
import { useRoute, useRouter } from 'vue-router'
import type { MenuOption } from 'naive-ui'
import { useAudioStore } from '@/stores/audio'
import { useNoticeStore } from '@/stores/notices'
import { useScheduleStore } from '@/stores/schedule'

const route = useRoute()
const router = useRouter()

const collapsed = ref(false)

const audioStore = useAudioStore()
const noticeStore = useNoticeStore()
const scheduleStore = useScheduleStore()
const enabling = ref(false)

onMounted(() => {
  void scheduleStore.initialize()
})

watch(() => audioStore.status, (value) => noticeStore.syncAudioStatus(value), { immediate: true })
watch(() => scheduleStore.isReady, (value) => noticeStore.syncFolderStatus(value), { immediate: true })

const soundLabel = computed(() => {
  if (audioStore.status === 'unsupported') {
    return '浏览器不支持音频'
  }
  return audioStore.status === 'unlocked' ? '声音已启用' : '声音未启用'
})

const soundTagType = computed(() => {
  if (audioStore.status === 'unlocked') {
    return 'success'
  }
  return audioStore.status === 'unsupported' ? 'default' : 'warning'
})

async function handleEnableSound() {
  enabling.value = true
  try {
    if (await audioStore.unlock()) {
      await audioStore.playBell()
    }
  } finally {
    enabling.value = false
  }
}

async function handleTestSound() {
  const firstTaskBell = scheduleStore.tasks.find((task) => task.bell)?.bell
  const bell = firstTaskBell || scheduleStore.audioFiles[0]?.path || ''
  await scheduleStore.previewBell(bell)
}

async function handleSelectFolder() {
  const result = await scheduleStore.selectFolder()
  noticeStore.pushNotice({
    type: result.ok ? 'success' : 'warning',
    title: result.ok ? '项目文件夹已加载' : '选择项目文件夹',
    message: result.message,
  })
}

const activeKey = computed(() => route.path)

function handleMenuSelect(key: string) {
  void router.push(key)
}

const menuOptions: MenuOption[] = [
  {
    label: '首页',
    key: '/',
  },
  {
    label: '播放任务',
    key: '/tasks',
  },
  {
    label: '铃声管理',
    key: '/bells',
  },
  {
    label: '系统设置',
    key: '/settings',
  },
]
</script>

<template>
  <n-message-provider>
    <n-dialog-provider>
      <n-notification-provider>
        <n-loading-bar-provider>
          <n-layout class="app-layout">
            <n-layout-header bordered class="app-header">
              <div class="header-top">
                <n-flex align="center" :size="12" class="brand-area">
                  <n-avatar
                    :size="28"
                    :style="{
                      borderRadius: '8px',
                      background: 'linear-gradient(135deg, #18a058, #36ad6a)',
                    }"
                  />
                  <n-text class="brand-title">学校铃声系统</n-text>
                </n-flex>

                <n-space align="center" :size="12" class="header-actions">
                <n-tag v-if="scheduleStore.isReady" type="info" :bordered="false">
                  {{ scheduleStore.folderName }}（{{ scheduleStore.isReadOnly ? '只读' : '可读写' }}）
                </n-tag>
                <n-button size="small" quaternary @click="handleSelectFolder">
                  {{ scheduleStore.isReady ? '切换文件夹' : '选择文件夹' }}
                </n-button>
                <n-tag :type="soundTagType" :bordered="false">{{ soundLabel }}</n-tag>
                <n-button
                  v-if="audioStore.status === 'locked'"
                  type="primary"
                  size="small"
                  :loading="enabling"
                  @click="handleEnableSound"
                >
                  启用声音
                </n-button>
                <n-button
                  v-else-if="audioStore.status === 'unlocked'"
                  quaternary
                  size="small"
                  @click="handleTestSound"
                >
                  试听铃声
                </n-button>
                <n-popover trigger="hover" placement="bottom">
                  <template #trigger>
                    <n-button quaternary size="small">音量 {{ Math.round(audioStore.volume * 100) }}%</n-button>
                  </template>
                  <div class="volume-popover">
                    <n-text depth="3" style="font-size: 12px">响铃音量</n-text>
                    <n-slider
                      :value="audioStore.volume"
                      :min="0"
                      :max="1"
                      :step="0.05"
                      style="width: 160px"
                      @update:value="audioStore.setVolume"
                    />
                  </div>
                </n-popover>
                <n-avatar round size="small">管</n-avatar>
                </n-space>
              </div>

              <div class="running-task-wrap">
                <running-task-bar />
              </div>
            </n-layout-header>

            <app-notices class="layout-notices" />

            <n-layout has-sider class="app-body">
              <n-layout-sider
                bordered
                collapse-mode="width"
                :width="220"
                :collapsed-width="64"
                :collapsed="collapsed"
                show-trigger
                @collapse="collapsed = true"
                @expand="collapsed = false"
              >
                <n-menu
                  :value="activeKey"
                  :collapsed="collapsed"
                  :collapsed-width="64"
                  :collapsed-icon-size="20"
                  :options="menuOptions"
                  @update:value="handleMenuSelect"
                />
              </n-layout-sider>

              <n-layout-content class="app-main" content-style="overflow: hidden;">
                <n-scrollbar content-style="padding: 24px;">
                  <router-view />
                </n-scrollbar>
              </n-layout-content>
            </n-layout>
          </n-layout>
        </n-loading-bar-provider>
      </n-notification-provider>
    </n-dialog-provider>
  </n-message-provider>
</template>

<style>
body {
  margin: 0;
  font-family:
    'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif;
}
</style>

<style scoped>
.app-layout {
  height: 100vh;
  height: 100dvh;
}

.app-layout > :deep(.n-layout-scroll-container) {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}

.app-header {
  display: flex;
  flex: none;
  flex-direction: column;
  justify-content: center;
  gap: 8px;
  height: auto;
  padding: 10px 24px;
}

.header-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-height: 40px;
}

.brand-area {
  flex: none;
}

.running-task-wrap {
  width: 100%;
  min-width: 0;
}

.header-actions {
  flex: none;
}

.brand-title {
  font-size: 18px;
  font-weight: 600;
  color: #333;
  white-space: nowrap;
}

.layout-notices {
  flex: none;
  padding: 12px 24px 0;
}

.app-body {
  flex: 1;
  min-height: 0;
}

.app-main {
  height: 100%;
  min-width: 0;
  background: #f5f7fa;
}

.volume-popover {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}
</style>
