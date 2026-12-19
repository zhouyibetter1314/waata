<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import {
  cancelRun,
  getRun,
  isApiError,
  type PublishedEvent,
  type RunDetail,
} from '../../api';
import AppIcon from '../../components/AppIcon.vue';
import ProgressBar from '../../components/ProgressBar.vue';
import StateBadge from '../../components/StateBadge.vue';
import { terminalEventTypes } from './events';
import {
  formatDate,
  statusLabels,
  terminalStatuses,
  verdictLabels,
} from './presentation';
import RunLogs from './RunLogs.vue';
import RunEventTimeline from './RunEventTimeline.vue';
import RunEvidenceDialog from './RunEvidenceDialog.vue';
import RunChatPanel from './RunChatPanel.vue';
import RunReportPanel from './RunReportPanel.vue';
import { useCatalogStore } from '../catalog/store';
import { useRunEvents } from './useRunEvents';

const route = useRoute();
const catalog = useCatalogStore();
const evidenceDialog = ref<InstanceType<typeof RunEvidenceDialog> | null>(null);
const run = ref<RunDetail | null>(null);
const loading = ref(false);
const error = ref('');
const requestId = ref('');
const cancelBusy = ref(false);
const cancelMessage = ref('');
const cancelError = ref('');
let controller: AbortController | null = null;
let cancelController: AbortController | null = null;
let requestSequence = 0;
const verifiedCases = new Set<string>();

const runId = computed(() => String(route.params.runId ?? ''));
const progressPercent = computed(() => {
  const progress = run.value?.progress;
  if (!progress?.total_cases) return 0;
  return Math.min(
    100,
    Math.round((progress.completed_cases / progress.total_cases) * 100),
  );
});
const isTerminal = computed(() =>
  run.value ? terminalStatuses.has(run.value.status) : false,
);
const project = computed(() =>
  catalog.applications.find((item) => item.id === run.value?.application_id),
);
const resultCopy = computed(() => {
  const detail = run.value;
  if (!detail) return '';
  if (detail.error) return detail.error.message;
  if (detail.status === 'running' && detail.cancellation_requested)
    return '正在关闭浏览器并取消测试。';
  if (detail.status === 'succeeded')
    return `已完成 ${detail.progress.completed_cases} 个测试用例。`;
  return '';
});
const eventsEnabled = computed(() => run.value?.run_id === runId.value);
const elapsed = computed(() => {
  const { started_at, finished_at } = run.value ?? {};
  if (!started_at || !finished_at) return '—';
  const seconds = (Date.parse(finished_at) - Date.parse(started_at)) / 1000;
  return Number.isFinite(seconds) && seconds >= 0
    ? `${seconds.toFixed(2)} 秒`
    : '—';
});
async function load(id: string, clear = true): Promise<void> {
  controller?.abort();
  controller = new AbortController();
  const current = ++requestSequence;
  loading.value = true;
  error.value = '';
  requestId.value = '';
  if (clear) run.value = null;
  try {
    const detail = await getRun(id, controller.signal);
    if (current === requestSequence) run.value = detail;
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === 'AbortError') return;
    if (current !== requestSequence) return;
    error.value = cause instanceof Error ? cause.message : '读取任务详情失败';
    if (isApiError(cause)) requestId.value = cause.requestId ?? '';
  } finally {
    if (current === requestSequence) loading.value = false;
  }
}

const { events, connectionMessage } = useRunEvents(
  runId,
  eventsEnabled,
  applyRunEvent,
);

function resetCancellation(): void {
  cancelController?.abort();
  cancelController = null;
  cancelBusy.value = false;
  cancelMessage.value = '';
  cancelError.value = '';
}

function applyRunEvent(event: PublishedEvent): void {
  const detail = run.value;
  if (detail?.run_id !== event.run_id || runId.value !== event.run_id) return;
  if (event.type === 'run.renamed' && typeof event.payload.title === 'string') {
    detail.title = event.payload.title;
    return;
  }
  if (terminalEventTypes.has(event.type)) {
    resetCancellation();
    void load(event.run_id, false);
    return;
  }
  if (event.type === 'run.started') {
    if (detail.status === 'queued') detail.status = 'running';
    detail.started_at ??= event.timestamp;
  }
  const total = event.payload.total_cases;
  if (
    ['plan.created', 'case.started'].includes(event.type) &&
    detail.progress.total_cases === null &&
    typeof total === 'number' &&
    Number.isSafeInteger(total) &&
    total >= 0
  ) {
    detail.progress.total_cases = total;
  }
  if (
    ['case.verified', 'case.completed'].includes(event.type) &&
    event.case_id
  ) {
    verifiedCases.add(event.case_id);
    detail.progress.completed_cases = Math.max(
      detail.progress.completed_cases,
      verifiedCases.size,
    );
  }
}

async function requestCancel(): Promise<void> {
  const id = runId.value;
  if (run.value?.run_id !== id || cancelBusy.value || isTerminal.value) return;
  const pending = new AbortController();
  cancelController = pending;
  const isCurrent = () => cancelController === pending && runId.value === id;
  cancelBusy.value = true;
  cancelMessage.value = '';
  cancelError.value = '';
  try {
    const result = await cancelRun(id, pending.signal);
    if (!isCurrent() || run.value?.run_id !== id || isTerminal.value) return;
    run.value.status = result.status;
    run.value.cancellation_requested = result.cancellation_requested;
    cancelMessage.value =
      result.status === 'cancelled'
        ? '任务已取消'
        : '取消已请求，正在等待浏览器关闭';
    if (result.status === 'cancelled') await load(id, false);
  } catch (cause) {
    if (!isCurrent() || run.value?.run_id !== id || isTerminal.value) return;
    if (isApiError(cause) && cause.code === 'RUN_NOT_CANCELLABLE') {
      cancelMessage.value = '任务状态已经变化，详情已重新同步';
      await load(id, false);
    } else {
      cancelError.value =
        cause instanceof Error ? cause.message : '取消任务失败';
    }
  } finally {
    if (isCurrent()) {
      cancelController = null;
      cancelBusy.value = false;
    }
  }
}

watch(
  runId,
  (id) => {
    resetCancellation();
    verifiedCases.clear();
    return load(id);
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  controller?.abort();
  resetCancellation();
});
</script>

<template>
  <section class="conversation-page">
    <div v-if="loading && !run" class="panel loading-state">
      <span class="spinner spinner-dark" aria-hidden="true"></span
      >正在读取测试对话…
    </div>
    <div v-else-if="error && !run" class="panel error-state" role="alert">
      <div>
        <h1>无法读取测试对话</h1>
        <p>{{ error }}</p>
        <small v-if="requestId">请求 ID：{{ requestId }}</small>
      </div>
      <button
        class="button button-secondary"
        type="button"
        @click="load(runId)"
      >
        重试
      </button>
    </div>

    <template v-else-if="run">
      <div class="conversation-tools">
        <RouterLink
          class="text-button"
          :to="{
            name: 'run-list',
            query: project ? { project: project.id } : {},
          }"
        >
          <AppIcon name="arrow-left" :size="14" />
          <span>运行记录</span>
        </RouterLink>
      </div>

      <article class="user-message" aria-label="你的测试请求">
        <div class="user-message-meta">
          <span class="message-label">你</span>
          <time class="message-time">{{ formatDate(run.created_at) }}</time>
        </div>
        <h1>{{ run.title ?? run.goal }}</h1>
        <p v-if="run.credential_refs?.length || run.credential_ref">
          登录凭据 · {{ run.credential_refs?.join('、') ?? run.credential_ref }}
        </p>
        <p v-if="run.title" class="expected-copy">
          <strong>测试目标</strong>{{ run.goal }}
        </p>
        <p v-if="run.mode !== 'explore'" class="expected-copy">
          <strong>预期结果</strong>{{ run.expected_behavior }}
        </p>
        <details class="request-details">
          <summary>测试详情</summary>
          <dl class="detail-list">
            <dt>目标地址</dt>
            <dd>
              <code>{{ run.target_url }}</code>
            </dd>
            <dt v-if="project">测试站点</dt>
            <dd v-if="project">{{ project.name }}</dd>
            <dt>测试模式</dt>
            <dd>{{ run.mode === 'explore' ? '探索' : '验证' }}</dd>
            <dt v-if="run.model_name">运行模型</dt>
            <dd v-if="run.model_name">
              {{ run.model_name }} / {{ run.thinking }}
            </dd>
            <dt>Run ID</dt>
            <dd>
              <code>{{ run.run_id }}</code>
            </dd>
            <dt>创建时间</dt>
            <dd>{{ formatDate(run.created_at) }}</dd>
            <dt v-if="run.started_at">开始时间</dt>
            <dd v-if="run.started_at">{{ formatDate(run.started_at) }}</dd>
            <dt v-if="run.finished_at">结束时间</dt>
            <dd v-if="run.finished_at">{{ formatDate(run.finished_at) }}</dd>
            <dt v-if="run.finished_at && run.started_at">运行耗时</dt>
            <dd v-if="run.finished_at && run.started_at">{{ elapsed }}</dd>
          </dl>
        </details>
      </article>

      <article class="agent-message" aria-labelledby="agent-message-title">
        <header class="agent-message-header">
          <span class="agent-mark" aria-hidden="true">
            <AppIcon name="emblem" :size="15" />
          </span>
          <h2 id="agent-message-title">测试 Agent</h2>
          <button
            v-if="!isTerminal"
            class="text-button cancel-run"
            type="button"
            :disabled="cancelBusy || run.cancellation_requested"
            @click="requestCancel"
          >
            {{
              cancelBusy
                ? '正在取消…'
                : run.cancellation_requested
                  ? '取消已请求'
                  : '取消运行'
            }}
          </button>
        </header>

        <RunEventTimeline
          :key="run.run_id"
          :finished="isTerminal"
          :events="events"
          :connection-message="connectionMessage"
          @evidence="
            (title, ids, marker) => evidenceDialog?.open(title, ids, marker)
          "
        />

        <RunLogs
          :key="`logs-${run.run_id}`"
          :run-id="run.run_id"
          :level="run.logLevel"
        />
        <div class="conversation-result">
          <div class="conversation-states" aria-live="polite">
            <StateBadge :tone="run.status" :label="statusLabels[run.status]" />
            <StateBadge
              v-if="run.verdict"
              :tone="run.verdict"
              :label="`业务判定 · ${verdictLabels[run.verdict]}`"
            />
            <span
              v-else-if="isTerminal && run.mode !== 'explore'"
              class="badge badge-neutral"
              >未产生业务判定</span
            >
          </div>
          <p v-if="run.result_summary" class="chat-result-summary">
            {{ run.result_summary }}
          </p>
          <p v-if="resultCopy">{{ resultCopy }}</p>
          <small v-if="run.error" class="result-error-code"
            >错误码 <code>{{ run.error.code }}</code></small
          >
          <div
            v-if="!isTerminal && run.progress.total_cases"
            class="conversation-progress"
          >
            <ProgressBar :value="progressPercent" />
            <small
              >已完成 {{ run.progress.completed_cases }} /
              {{ run.progress.total_cases }} 个用例</small
            >
          </div>
          <p
            v-if="cancelMessage && !isTerminal"
            class="field-hint"
            role="status"
          >
            {{ cancelMessage }}
          </p>
          <p v-if="cancelError" class="alert alert-error" role="alert">
            {{ cancelError }}
          </p>
          <div v-if="error" class="alert alert-error" role="alert">
            <span>{{ error }}</span>
            <button
              class="text-button"
              type="button"
              @click="load(runId, false)"
            >
              重试
            </button>
          </div>
          <ul
            v-if="run.summary && (run.progress.total_cases ?? 0) > 1"
            class="conversation-counts"
          >
            <li v-for="(label, verdict) in verdictLabels" :key="verdict">
              {{ label }} <strong>{{ run.summary[verdict] }}</strong>
            </li>
          </ul>
          <RunReportPanel
            :key="run.run_id"
            :run-id="run.run_id"
            :available="Boolean(run.summary)"
            :events="events"
            @evidence="(title, ids) => evidenceDialog?.open(title, ids)"
          />
        </div>
      </article>
      <RunChatPanel
        v-if="isTerminal"
        :key="`chat-${run.run_id}`"
        :run="run"
        @evidence="(title, ids) => evidenceDialog?.open(title, ids)"
      />
      <RunEvidenceDialog :key="run.run_id" ref="evidenceDialog" />
    </template>
  </section>
</template>
