<script setup lang="ts">
import { useRoute, useRouter } from 'vue-router'
import type { MenuOption } from 'naive-ui'
import { useAudioPermission } from '@/composables/useAudioPermission'
import { useNoticeStore } from '@/stores/notices'

const route = useRoute()
const router = useRouter()

const collapsed = ref(false)

const { status, unlock, playBell } = useAudioPermission()
const noticeStore = useNoticeStore()
const enabling = ref(false)

watch(status, (value) => noticeStore.syncAudioStatus(value), { immediate: true })

const soundLabel = computed(() => {
  if (status.value === 'unsupported') {
    return '浏览器不支持音频'
  }
  return status.value === 'unlocked' ? '声音已启用' : '声音未启用'
})

const soundTagType = computed(() => {
  if (status.value === 'unlocked') {
    return 'success'
  }
  return status.value === 'unsupported' ? 'default' : 'warning'
})

async function handleEnableSound() {
  enabling.value = true
  try {
    if (await unlock()) {
      await playBell()
    }
  } finally {
    enabling.value = false
  }
}

async function handleTestSound() {
  await playBell()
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
  <n-layout class="app-layout">
    <n-layout-header bordered class="app-header">
      <n-flex align="center" :size="12">
        <n-avatar
          :size="28"
          :style="{
            borderRadius: '8px',
            background: 'linear-gradient(135deg, #18a058, #36ad6a)',
          }"
        />
        <n-text class="brand-title">学校铃声系统</n-text>
      </n-flex>

      <n-space align="center" :size="16">
        <n-tag :type="soundTagType" :bordered="false">{{ soundLabel }}</n-tag>
        <n-button
          v-if="status === 'locked'"
          type="primary"
          size="small"
          :loading="enabling"
          @click="handleEnableSound"
        >
          启用声音
        </n-button>
        <n-button
          v-else-if="status === 'unlocked'"
          quaternary
          size="small"
          @click="handleTestSound"
        >
          试听铃声
        </n-button>
        <n-avatar round size="small">管</n-avatar>
      </n-space>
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
  align-items: center;
  justify-content: space-between;
  height: 64px;
  padding: 0 24px;
}

.brand-title {
  font-size: 18px;
  font-weight: 600;
  color: #333;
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
</style>
