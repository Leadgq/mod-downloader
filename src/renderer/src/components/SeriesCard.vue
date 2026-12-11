<template>
  <article class="series-card">
    <div class="series-heading">
      <div>
        <h2>{{ group.name }}</h2>
        <p>{{ group.taskIds.length }} 段视频 · {{ group.dir }}</p>
      </div>
      <span v-if="group.status === 'merging'">正在合并…</span>
      <span v-else-if="group.status === 'complete'">已生成合集</span>
    </div>
    <ol class="series-members">
      <li v-for="(task, index) in members" :key="task.id">
        <span class="order">{{ index + 1 }}</span>
        <span class="name" :title="displayName(task)">{{ displayName(task) }}</span>
        <span class="member-status" :class="task.status">{{ statusLabels[task.status] }}</span>
        <el-button
          size="small"
          text
          :disabled="index === 0 || group.status === 'merging' || pending"
          :aria-label="`将 ${displayName(task)} 上移`"
          @click="move(index, -1)"
          >上移</el-button
        >
        <el-button
          size="small"
          text
          :disabled="index === members.length - 1 || group.status === 'merging' || pending"
          :aria-label="`将 ${displayName(task)} 下移`"
          @click="move(index, 1)"
          >下移</el-button
        >
      </li>
    </ol>
    <el-checkbox v-if="hasPartial" v-model="includePartial" :disabled="group.status === 'merging'">
      包含不完整视频（合并后可能有无法播放的片段）
    </el-checkbox>
    <p v-if="group.errorMessage" class="series-error">{{ group.errorMessage }}</p>
    <div class="series-actions">
      <el-button v-if="group.outputPath" size="small" @click="emit('open-output', group)">{{
        group.status === 'complete' ? '打开合集' : '打开上次合集'
      }}</el-button>
      <el-button
        v-if="group.status === 'merging'"
        size="small"
        :disabled="pending"
        @click="emit('cancel', group)"
        >取消合并</el-button
      >
      <el-button
        v-else
        type="primary"
        size="small"
        :disabled="!ready || (hasPartial && !includePartial) || pending"
        @click="emit('merge', group, { includePartial })"
        >合并系列</el-button
      >
    </div>
  </article>
</template>

<script setup>
import { computed, ref } from 'vue'
import { displayName, statusLabels } from '../utils/downloadFormat'

const props = defineProps({
  group: { type: Object, required: true },
  tasks: { type: Array, required: true },
  pending: Boolean
})
const emit = defineEmits(['reorder', 'merge', 'cancel', 'open-output'])
const includePartial = ref(false)
const members = computed(() =>
  props.group.taskIds.map((id) => props.tasks.find((task) => task.id === id)).filter(Boolean)
)
const hasPartial = computed(() => members.value.some((task) => task.status === 'partial'))
const ready = computed(
  () =>
    members.value.length >= 2 &&
    members.value.length === props.group.taskIds.length &&
    members.value.every((task) => ['complete', 'partial'].includes(task.status))
)
function move(index, direction) {
  const ids = [...props.group.taskIds]
  const target = index + direction
  const previous = ids[target]
  ids[target] = ids[index]
  ids[index] = previous
  emit('reorder', props.group, ids)
}
</script>

<style scoped>
.series-card {
  padding: 18px 20px;
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--surface);
}
.series-heading,
.series-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.series-heading h2 {
  margin: 0 0 5px;
  font-size: 16px;
}
.series-heading p,
.series-heading span {
  margin: 0;
  color: var(--muted);
  font-size: 12px;
  overflow-wrap: anywhere;
}
.series-members {
  list-style: none;
  padding: 0;
  margin: 16px 0;
}
.series-members li {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 36px;
  border-top: 1px solid var(--border);
  font-size: 12px;
}
.order {
  width: 20px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.member-status {
  color: var(--muted);
  white-space: nowrap;
}
.member-status.partial,
.series-error {
  color: var(--danger);
}
.series-error {
  font-size: 12px;
  overflow-wrap: anywhere;
}
.series-actions {
  justify-content: flex-end;
  margin-top: 14px;
}
</style>
