<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import AppIcon from '../../components/AppIcon.vue';
import EmptyState from '../../components/EmptyState.vue';
import StateBadge from '../../components/StateBadge.vue';
import {
  deleteRun,
  isApiError,
  type RunStatus,
  type RunSummary,
} from '../../api';
import { useTestRunsStore } from './store';
import {
  formatDate,
  formatError,
  statusLabels,
  terminalStatuses,
  verdictLabels,
} from './presentation';
import CredentialManager from '../catalog/CredentialManager.vue';
import { useCatalogStore } from '../catalog/store';

const store = useTestRunsStore();
const route = useRoute();
const catalog = useCatalogStore();
const project = computed(() =>
  catalog.applications.find((item) => item.id === route.query.project),
);
const search = ref('');
const statusFilter = ref<RunStatus | ''>('');
const deleting = ref('');
const deletionError = ref('');
const deletionNotice = ref('');
const totalPages = computed(() =>
  Math.max(1, Math.ceil(store.total / store.pageSize)),
);
const visibleItems = computed(() => {
  const query = search.value.trim().toLocaleLowerCase('zh-CN');
  return store.items.filter((run) => {
    const matchesStatus =
      !statusFilter.value || run.status === statusFilter.value;
    const matchesSearch =
      !query ||
      (run.title ?? run.goal).toLocaleLowerCase('zh-CN').includes(query) ||
      run.goal.toLocaleLowerCase('zh-CN').includes(query) ||
      run.target_url.toLocaleLowerCase('zh-CN').includes(query) ||
      run.run_id.toLocaleLowerCase('zh-CN').includes(query);
    return matchesStatus && matchesSearch;
  });
});
const currentPageCompleted = computed(
  () => store.items.filter((run) => run.status === 'succeeded').length,
);
const currentPageActive = computed(
  () =>
    store.items.filter((run) => ['queued', 'running'].includes(run.status))
      .length,
);
const currentPageIssues = computed(
  () =>
    store.items.filter((run) => ['errored', 'cancelled'].includes(run.status))
      .length,
);

function load(page: number) {
  return store.load(page, project.value?.id);
}

function runLocation(run: RunSummary) {
  return {
    name: 'run-detail',
    params: { runId: run.run_id },
    query: catalog.applications.some((item) => item.id === run.application_id)
      ? { project: run.application_id }
      : {},
  };
}

watch(
  () => project.value?.id,
  () => load(1),
  { immediate: true },
);

async function remove(run: RunSummary): Promise<void> {
  if (
    deleting.value ||
    !window.confirm(
      `确定删除此测试任务及其运行记录和证据？删除后无法恢复。\n\n${run.goal}`,
    )
  )
    return;
  deletionError.value = '';
  deletionNotice.value = '';
  deleting.value = run.run_id;
  try {
    try {
      await deleteRun(run.run_id);
    } catch (error) {
      if (!isApiError(error) || error.code !== 'RUN_NOT_FOUND') throw error;
    }
    store.items = store.items.filter((item) => item.run_id !== run.run_id);
    await load(store.page);
    if (!store.error && !store.items.length && store.page > totalPages.value)
      await load(totalPages.value);
    deletionNotice.value = '测试任务已删除。';
  } catch (error) {
    deletionError.value = formatError(error);
  } finally {
    deleting.value = '';
  }
}
</script>

<template>
  <section class="page">
    <div class="page-heading">
      <div>
        <h1>运行与报告</h1>
        <p class="lead">
          查看所有测试任务的生命周期状态和业务判定，按 Run ID 追踪执行结果。
        </p>
      </div>
      <div v-if="project" class="toolbar-actions">
        <RouterLink
          class="button button-secondary"
          :to="{ name: 'scenario-workspace', query: { project: project.id } }"
          >场景库</RouterLink
        >
        <CredentialManager :key="project.id" :site="project" />
      </div>
    </div>

    <div class="metric-strip" aria-label="当前页运行概览">
      <div class="metric-cell">
        <span class="metric-label">
          <span class="metric-dot" aria-hidden="true"></span>
          全部任务
        </span>
        <strong class="metric-value">{{ store.total }}</strong>
      </div>
      <div class="metric-cell">
        <span class="metric-label">
          <span class="metric-dot metric-dot-active" aria-hidden="true"></span>
          排队或运行中
        </span>
        <strong class="metric-value">{{ currentPageActive }}</strong>
      </div>
      <div class="metric-cell">
        <span class="metric-label">
          <span class="metric-dot metric-dot-success" aria-hidden="true"></span>
          正常完成
        </span>
        <strong class="metric-value">{{ currentPageCompleted }}</strong>
      </div>
      <div class="metric-cell">
        <span class="metric-label">
          <span class="metric-dot metric-dot-danger" aria-hidden="true"></span>
          错误或取消
        </span>
        <strong class="metric-value">{{ currentPageIssues }}</strong>
      </div>
    </div>

    <div v-if="deletionError" class="alert alert-error" role="alert">
      <span>{{ deletionError }}</span>
    </div>
    <div v-if="deletionNotice" class="alert alert-success" role="status">
      <span>{{ deletionNotice }}</span>
    </div>
    <div v-if="store.error" class="alert alert-error" role="alert">
      <div>
        <strong>{{ store.error }}</strong>
        <small>任务列表未能更新，请稍后重试。</small>
      </div>
      <button
        class="button button-quiet"
        type="button"
        @click="load(store.page)"
      >
        重试
      </button>
    </div>

    <div class="panel table-panel" :aria-busy="store.loading">
      <div class="panel-toolbar">
        <div>
          <h2>{{ project ? `${project.name} 的运行历史` : '运行历史' }}</h2>
          <p>状态表示执行生命周期，判定表示测试结果，二者相互独立。</p>
          <RouterLink
            v-if="project"
            class="text-button text-button-accent toolbar-filter-reset"
            :to="{ name: 'run-list' }"
          >
            查看所有测试站点的记录
          </RouterLink>
        </div>
        <div class="toolbar-actions">
          <label class="search-field">
            <span class="search-field-icon" aria-hidden="true">
              <AppIcon name="search" :size="14" />
            </span>
            <span class="sr-only">搜索任务</span>
            <input
              v-model="search"
              type="search"
              placeholder="搜索目标、地址或 Run ID"
            />
          </label>
          <label>
            <span class="sr-only">筛选运行状态</span>
            <select v-model="statusFilter">
              <option value="">全部状态</option>
              <option
                v-for="(label, value) in statusLabels"
                :key="value"
                :value="value"
              >
                {{ label }}
              </option>
            </select>
          </label>
          <button
            class="button icon-button"
            type="button"
            title="刷新记录"
            aria-label="刷新记录"
            :disabled="store.loading"
            @click="load(store.page)"
          >
            <AppIcon name="refresh" :size="15" />
          </button>
        </div>
      </div>

      <div v-if="store.loading" class="loading-state">
        <span class="spinner spinner-dark" aria-hidden="true"></span>
        <span>正在加载任务…</span>
      </div>
      <EmptyState
        v-else-if="!store.error && !store.items.length"
        title="还没有测试任务"
        description="点击左侧站点旁的加号，新建测试。"
        icon="inbox"
      />
      <EmptyState
        v-else-if="!store.error && !visibleItems.length"
        title="没有匹配的任务"
        description="请调整搜索内容或状态筛选。"
        icon="search"
      >
        <button
          class="button button-secondary"
          type="button"
          @click="
            search = '';
            statusFilter = '';
          "
        >
          清除筛选
        </button>
      </EmptyState>
      <div v-else-if="visibleItems.length" class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>测试任务</th>
              <th>运行状态</th>
              <th>测试判定</th>
              <th>创建时间</th>
              <th><span class="sr-only">操作</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="run in visibleItems" :key="run.run_id">
              <td class="run-title-cell">
                <RouterLink :to="runLocation(run)">{{
                  run.title ?? run.goal
                }}</RouterLink>
                <div class="run-meta-line">
                  <span>{{ run.target_url }}</span>
                  <small>{{ run.run_id }}</small>
                </div>
              </td>
              <td>
                <StateBadge
                  :tone="run.status"
                  :label="statusLabels[run.status]"
                />
              </td>
              <td>
                <StateBadge
                  v-if="run.verdict"
                  :tone="run.verdict"
                  :label="verdictLabels[run.verdict]"
                />
                <span v-else class="pending-value">— 未产生</span>
              </td>
              <td class="date-cell">{{ formatDate(run.created_at) }}</td>
              <td class="row-action">
                <div class="row-action-inner">
                  <button
                    v-if="terminalStatuses.has(run.status)"
                    class="text-button text-failed"
                    type="button"
                    :disabled="Boolean(deleting)"
                    @click="remove(run)"
                  >
                    {{ deleting === run.run_id ? '正在删除…' : '删除' }}
                  </button>
                  <RouterLink
                    class="row-open-link"
                    :to="runLocation(run)"
                    aria-label="查看任务详情"
                    title="查看任务详情"
                  >
                    <AppIcon name="arrow-right" :size="14" />
                  </RouterLink>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <nav v-if="store.total" class="pagination" aria-label="任务分页">
      <span>
        第 {{ store.page }} / {{ totalPages }} 页，共 {{ store.total }} 条
      </span>
      <div class="pagination-controls">
        <button
          class="button button-secondary"
          type="button"
          :disabled="store.page <= 1"
          @click="load(store.page - 1)"
        >
          上一页
        </button>
        <button
          class="button button-secondary"
          type="button"
          :disabled="store.page >= totalPages"
          @click="load(store.page + 1)"
        >
          下一页
        </button>
      </div>
    </nav>
  </section>
</template>
