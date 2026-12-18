<script setup lang="ts">
import {
  computed,
  ref,
  onMounted,
  onBeforeUnmount,
  watch,
  nextTick,
} from 'vue';
import type { RunLog, LogLevel } from '../../../shared/contracts';
import { unwrap } from '../../api';

const props = defineProps<{ runId: string; level?: LogLevel }>();
const entries = ref<RunLog[]>([]);
const source = ref('');
const severity = ref('');
const search = ref('');
const error = ref('');
const copyStatus = ref('');
const list = ref<HTMLElement>();
const sources = {
  scheduler: '调度',
  browser: '浏览器',
  model: '模型',
  review: '审查',
  report: '报告',
};
const filtered = computed(() => {
  const term = search.value.trim().toLowerCase();
  return entries.value.filter(
    (row) =>
      (!severity.value || severity.value === row.level) &&
      (!source.value || source.value === row.source) &&
      (!term || JSON.stringify(row).toLowerCase().includes(term)),
  );
});
let unsubscribe: (() => void) | undefined;
onMounted(async () => {
  // Subscribe before loading history and merge any entries delivered during replay.
  unsubscribe = window.waata.onLog((row) => {
    if (
      row.run_id === props.runId &&
      row.sequence > (entries.value.at(-1)?.sequence ?? 0)
    )
      entries.value.push(row);
  });
  try {
    const saved = await unwrap(window.waata.logs(props.runId, 0));
    const last = saved.at(-1)?.sequence ?? 0;
    entries.value = [
      ...saved,
      ...entries.value.filter((row) => row.sequence > last),
    ];
  } catch {
    error.value = '无法读取历史日志';
  }
});
onBeforeUnmount(() => unsubscribe?.());
let following = true;
function onScroll() {
  const el = list.value;
  if (el) following = el.scrollHeight - el.clientHeight - el.scrollTop < 8;
}
function scrollEnd() {
  if (following && list.value) list.value.scrollTop = list.value.scrollHeight;
}
watch(filtered, async () => {
  copyStatus.value = '';
  await nextTick();
  scrollEnd();
});
async function copy() {
  try {
    await window.navigator.clipboard.writeText(
      filtered.value.map((row) => JSON.stringify(row)).join('\n'),
    );
    copyStatus.value = '已复制';
  } catch {
    copyStatus.value = '复制失败';
  }
}
function time(timestamp: string) {
  const date = new Date(timestamp);
  return date.toTimeString().slice(0, 8) + '.' + timestamp.slice(20, 23);
}
</script>
<template>
  <details class="execution-trace run-logs" @toggle="scrollEnd">
    <summary>
      <span class="trace-label">系统日志</span
      ><span class="trace-count"
        >{{ level ?? '历史会话' }} · {{ entries.length }} 条</span
      >
    </summary>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="!entries.length">
      {{ level === 'OFF' ? '本次运行已关闭日志采集' : '本次运行暂无系统日志' }}
    </p>
    <template v-else>
      <div class="filters">
        <select v-model="severity" aria-label="筛选日志级别">
          <option value="">全部级别</option>
          <option
            v-for="value in ['DEBUG', 'INFO', 'WARN', 'ERROR']"
            :key="value"
          >
            {{ value }}
          </option>
        </select>
        <select v-model="source" aria-label="筛选日志来源">
          <option value="">全部来源</option>
          <option v-for="(label, key) in sources" :key="key" :value="key">
            {{ label }}
          </option>
        </select>
        <input
          v-model="search"
          aria-label="搜索日志"
          placeholder="搜索日志"
          type="search"
        />
        <button
          type="button"
          class="text-button"
          :disabled="!filtered.length"
          @click="copy"
        >
          {{ copyStatus || '复制' }} ({{ filtered.length }})
        </button>
      </div>
      <div ref="list" class="log-list" @scroll="onScroll">
        <p v-if="!filtered.length">没有匹配的日志</p>
        <details v-for="entry in filtered" :key="entry.sequence">
          <summary>
            <time>{{ time(entry.timestamp) }}</time
            ><strong :class="entry.level">{{ entry.level }}</strong
            ><span>{{ sources[entry.source] }}</span
            ><span>{{ entry.message }}</span>
          </summary>
          <pre>{{ JSON.stringify(entry, null, 2) }}</pre>
        </details>
      </div>
    </template>
  </details>
</template>
<style scoped>
.run-logs {
  margin-top: 10px;
  font-size: 12px;
  color: var(--ink-secondary);
}
.filters {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 12px;
}
.filters :is(input, select) {
  min-width: 0;
  width: auto;
  max-width: 100%;
  font-size: 12px;
  padding: 5px 8px;
  border: 1px solid var(--border);
  background: var(--bg-canvas);
  border-radius: 6px;
  color: inherit;
}
.filters input {
  flex: 1 1 125px;
}
.log-list {
  max-height: 320px;
  overflow: auto;
  background: var(--bg-canvas);
  container-type: inline-size;
}
.log-list summary {
  display: grid;
  grid-template-columns: 95px 48px 48px minmax(0, 1fr);
  gap: 6px;
  padding: 7px 12px;
  cursor: pointer;
  border-top: 1px solid var(--border-subtle);
}
.log-list summary:hover,
.log-list details[open] {
  background: var(--bg-subtle);
}
time,
strong,
pre {
  font-family: var(--font-mono);
}
time,
.DEBUG {
  color: var(--ink-muted);
}
.WARN {
  color: var(--warning);
}
.ERROR {
  color: var(--danger);
}
pre,
p {
  margin: 0;
  padding: 10px 12px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
@container (max-width:420px) {
  .log-list summary {
    grid-template-columns: 95px 48px 1fr;
  }
  .log-list summary span:last-child {
    grid-column: 1/-1;
  }
}
</style>
