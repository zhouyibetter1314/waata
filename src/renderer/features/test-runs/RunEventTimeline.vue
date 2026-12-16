<script setup lang="ts">
import type { TargetMarker } from '../../../shared/runtime';
import { computed } from 'vue';
import { type PublishedEvent } from '../../api';
import {
  evidenceIds,
  eventSummary,
  eventTone,
  screenshotIds,
  summarizeTimeline,
  timelineTitle,
} from './events';
import { formatDate } from './presentation';
const props = defineProps<{
  events: PublishedEvent[];
  connectionMessage: string;
  finished: boolean;
}>();
const emit = defineEmits<{
  evidence: [title: string, ids: string[], marker?: TargetMarker];
}>();
const entries = computed(() => {
  const completed = new Map<unknown, PublishedEvent>();
  const called = new Set<unknown>();
  for (const event of props.events) {
    const id = event.payload.tool_call_id;
    if (typeof id !== 'string') continue;
    if (event.type === 'tool.called') called.add(id);
    if (event.type === 'tool.completed') completed.set(id, event);
  }
  const followUps = new Map(
    summarizeTimeline(props.events).map(({ event, followUp }) => [
      event.sequence,
      followUp,
    ]),
  );
  return props.events.flatMap((event) => {
    const id = event.payload.tool_call_id;
    if (
      event.type.startsWith('model.') &&
      !['model.retry', 'model.recovered'].includes(event.type)
    )
      return [];
    if (event.type === 'tool.completed' && called.has(id)) return [];
    const result = event.type === 'tool.called' ? completed.get(id) : undefined;
    const display = result ?? event;
    const detail = eventSummary(display);
    const feedback = display.payload.result as
      | {
          marker?: TargetMarker;
          target?: { context?: string };
          changes?: {
            changed: boolean;
            visual_changed?: boolean;
            new_url?: string;
            appeared: string[];
            disappeared: string[];
            scrolled?: boolean;
          };
        }
      | undefined;
    const expected = (
      display.payload.detail as { expected_effect?: string } | undefined
    )?.expected_effect;
    const changes = feedback?.changes;
    const useSummary = [
      'tool.called',
      'agent.step.started',
      'case.started',
    ].includes(display.type);
    return [
      {
        event,
        expected,
        changes,
        marker: feedback?.marker,
        context: feedback?.target?.context,
        result,
        display,
        title: useSummary ? detail : timelineTitle(display),
        detail,
        followUp: followUps.get(display.sequence),
        evidence: [
          ...new Set([...evidenceIds(event), ...evidenceIds(display)]),
        ],
        completed: display.type === 'tool.completed',
        pending: display.type === 'tool.called',
        failed: display.payload.success === false,
      },
    ];
  });
});
</script>

<template>
  <details class="execution-trace">
    <summary>
      <span class="trace-label">执行过程</span>
      <span v-if="entries.length" class="trace-count"
        >{{ entries.length }} 条</span
      >
    </summary>
    <p class="trace-connection" role="status">
      {{ connectionMessage || (finished ? '暂无执行事件' : '等待运行事件…') }}
    </p>
    <ol v-if="entries.length" class="trace-list">
      <li v-for="entry in entries" :key="entry.event.sequence">
        <details class="trace-entry">
          <summary>
            <span class="trace-entry-title">{{ entry.title }}</span>
            <small
              v-if="entry.completed"
              :class="`trace-${eventTone(entry.display)}`"
            >
              {{ entry.failed ? '失败' : '完成' }}
              <template
                v-if="typeof entry.display.payload.duration_ms === 'number'"
              >
                · {{ entry.display.payload.duration_ms }} ms
              </template>
            </small>
            <small v-else-if="entry.pending">
              {{ finished ? '未完成' : '调用中' }}
            </small>
          </summary>
          <div class="trace-entry-content">
            <time>{{ formatDate(entry.event.timestamp) }}</time>
            <p>{{ entry.detail }}</p>
            <p v-if="entry.context">所在区域 · {{ entry.context }}</p>
            <p v-if="entry.expected">预期变化 · {{ entry.expected }}</p>
            <template v-if="entry.changes">
              <p v-if="entry.changes.new_url">
                已跳转至 {{ entry.changes.new_url }}
              </p>
              <p v-if="entry.changes.visual_changed">页面截图已变化</p>
              <p v-if="entry.changes.scrolled">页面已滚动</p>
              <p v-if="entry.changes.appeared.length">
                新增 · {{ entry.changes.appeared.join('、') }}
              </p>
              <p v-if="entry.changes.disappeared.length">
                消失 · {{ entry.changes.disappeared.join('、') }}
              </p>
              <p v-if="!entry.changes.changed">
                未观察到页面文字、控件状态或位置变化
              </p>
            </template>
            <button
              v-if="entry.marker"
              type="button"
              class="text-button trace-evidence-btn"
              @click="
                emit(
                  'evidence',
                  entry.marker.label,
                  [entry.marker.screenshot_id],
                  entry.marker,
                )
              "
            >
              查看目标位置
            </button>
            <p v-if="entry.followUp" class="trace-followup">
              {{ entry.followUp }}
            </p>
            <button
              v-if="entry.evidence.length"
              type="button"
              class="text-button trace-evidence-btn"
              @click="emit('evidence', entry.title, entry.evidence)"
            >
              {{
                screenshotIds(entry.display).length === 1 &&
                entry.evidence.length === 1
                  ? '查看本步截图'
                  : `查看证据（${entry.evidence.length}）`
              }}
            </button>
            <button
              v-if="
                typeof entry.display.payload.before_observation_id === 'string'
              "
              type="button"
              class="text-button trace-evidence-btn"
              @click="
                emit('evidence', '动作前页面观察', [
                  entry.display.payload.before_observation_id,
                ])
              "
            >
              查看动作前页面
            </button>
            <button
              v-if="
                typeof entry.display.payload.after_observation_id === 'string'
              "
              type="button"
              class="text-button trace-evidence-btn"
              @click="
                emit('evidence', '动作后页面观察', [
                  entry.display.payload.after_observation_id,
                ])
              "
            >
              查看动作后页面
            </button>
            <details class="trace-data">
              <summary>查看事件数据</summary>
              <div>
                <small v-if="entry.event.case_id">
                  {{ entry.event.case_id
                  }}<template v-if="entry.event.step_id">
                    / {{ entry.event.step_id }}</template
                  >
                </small>
                <pre>{{ JSON.stringify(entry.event.payload, null, 2) }}</pre>
                <pre v-if="entry.result">{{
                  JSON.stringify(entry.result.payload, null, 2)
                }}</pre>
              </div>
            </details>
          </div>
        </details>
      </li>
    </ol>
  </details>
</template>
