<script setup lang="ts">
import { ref, watch } from 'vue'
import { useActionMessage } from '@/composables/useActionMessage'
import { useScheduleStore } from '@/stores/schedule'
import type { BellTask } from '@/types/bell'
import { normalizeVolume } from '@/utils/config'

const props = defineProps<{
  task: BellTask
}>()

const scheduleStore = useScheduleStore()
const notify = useActionMessage()

const localVolume = ref(normalizeVolume(props.task.volume))
const dragging = ref(false)
let saveTimer: ReturnType<typeof setTimeout> | null = null

watch(
  () => props.task.volume,
  (value) => {
    if (!dragging.value) localVolume.value = normalizeVolume(value)
  },
)

function cancelPendingSave() {
  if (saveTimer !== null) {
    clearTimeout(saveTimer)
    saveTimer = null
  }
}

async function persist(value: number) {
  if (normalizeVolume(value) === normalizeVolume(props.task.volume)) return
  const result = await scheduleStore.setTaskVolume(props.task.id, value)
  if (!result.ok) notify(result, 'error')
}

function handleUpdate(value: number) {
  localVolume.value = value
  if (dragging.value) return
  cancelPendingSave()
  saveTimer = setTimeout(() => {
    saveTimer = null
    void persist(localVolume.value)
  }, 200)
}

function handleDragStart() {
  dragging.value = true
  cancelPendingSave()
}

function handleDragEnd() {
  dragging.value = false
  cancelPendingSave()
  void persist(localVolume.value)
}

onBeforeUnmount(cancelPendingSave)
</script>

<template>
  <n-popover trigger="click" placement="bottom">
    <template #trigger>
      <n-button size="tiny" quaternary class="volume-trigger">
        {{ Math.round(localVolume * 100) }}%
      </n-button>
    </template>
    <div class="volume-popover">
      <n-text depth="3" style="font-size: 12px">该任务音量</n-text>
      <n-slider
        :value="localVolume"
        :min="0"
        :max="1"
        :step="0.01"
        style="width: 140px"
        :format-tooltip="(value: number) => `${Math.round(value * 100)}%`"
        @update:value="handleUpdate"
        @dragstart="handleDragStart"
        @dragend="handleDragEnd"
      />
    </div>
  </n-popover>
</template>

<style scoped>
.volume-trigger {
  font-variant-numeric: tabular-nums;
}

.volume-popover {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}
</style>
