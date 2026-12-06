<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue';
import { useRoute } from 'vue-router';
import { listRuns, type RunSummary } from './api';
import AppIcon from './components/AppIcon.vue';
import { useCatalogStore } from './features/catalog/store';
import { terminalEventTypes } from './features/test-runs/events';
import { statusLabels, verdictLabels } from './features/test-runs/presentation';

const route = useRoute();
const catalog = useCatalogStore();
const narrowWindow = window.matchMedia('(max-width: 680px)');
const sidebarOpen = ref(!narrowWindow.matches);
const content = useTemplateRef('content');
const recentRuns = ref<RunSummary[]>([]);
const historyState = ref<'loading' | 'ready' | 'error'>('loading');
const refreshHistory = ref(0);
const currentProject = computed(() =>
  catalog.applications.find((item) => item.id === route.query.project),
);
const projectQuery = computed(() =>
  currentProject.value ? { project: currentProject.value.id } : {},
);
watch(
  () => route.path,
  () => content.value?.scrollTo(0, 0),
  { flush: 'post' },
);
watch(
  () => route.fullPath,
  () => {
    if (narrowWindow.matches) sidebarOpen.value = false;
  },
);

watch(
  [() => route.fullPath, currentProject, refreshHistory],
  async ([, project], _, onCleanup) => {
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    historyState.value = 'loading';
    try {
      const result = await listRuns({
        pageSize: 10,
        applicationId: project?.id,
        signal: controller.signal,
      });
      recentRuns.value = result.items;
      historyState.value = 'ready';
    } catch {
      if (!controller.signal.aborted) historyState.value = 'error';
    }
  },
  { immediate: true },
);
const unsubscribe = window.waata.onEvent((event) => {
  if (event.type === 'run.started' || terminalEventTypes.has(event.type))
    refreshHistory.value += 1;
});
onBeforeUnmount(unsubscribe);

function runLocation(run: RunSummary) {
  const project = catalog.applications.find(
    (item) => item.id === run.application_id,
  );
  return {
    name: 'run-detail',
    params: { runId: run.run_id },
    query: project ? { project: project.id } : {},
  };
}

function runStatusLabel(run: RunSummary): string {
  return run.verdict
    ? `${statusLabels[run.status]}，${verdictLabels[run.verdict]}`
    : statusLabels[run.status];
}
</script>

<template>
  <div class="app-shell" :class="{ 'sidebar-collapsed': !sidebarOpen }">
    <header class="window-bar">
      <div class="window-bar-content">
        <div class="window-bar-rail">
          <button
            class="sidebar-toggle"
            type="button"
            aria-controls="workspace-sidebar"
            :aria-expanded="sidebarOpen"
            :aria-label="sidebarOpen ? '收起侧栏' : '展开侧栏'"
            :title="sidebarOpen ? '收起侧栏' : '展开侧栏'"
            @click="sidebarOpen = !sidebarOpen"
          >
            <AppIcon name="sidebar" :size="15" />
          </button>
          <span class="brand-lockup" aria-hidden="true">waata</span>
        </div>

        <div class="window-bar-context">
          <span class="context-title">{{ route.meta.title }}</span>
          <template v-if="currentProject">
            <span class="section-separator" aria-hidden="true">/</span>
            <span class="topbar-project">{{ currentProject.name }}</span>
          </template>
        </div>
      </div>
    </header>

    <div class="workspace">
      <aside v-show="sidebarOpen" id="workspace-sidebar" class="sidebar">
        <RouterLink
          class="sidebar-create"
          :to="{ name: 'run-create', query: projectQuery }"
        >
          <span class="sidebar-icon" aria-hidden="true">
            <AppIcon name="compose" :size="15" />
          </span>
          <span>新建测试</span>
        </RouterLink>

        <div class="sidebar-scroll">
          <nav class="sidebar-group" aria-labelledby="sidebar-projects-title">
            <div class="sidebar-group-heading">
              <h2 id="sidebar-projects-title">项目</h2>
              <RouterLink
                class="sidebar-add"
                :to="{ name: 'scenario-workspace', query: { newProject: '1' } }"
                aria-label="添加项目"
                title="添加项目"
              >
                <AppIcon name="plus" :size="13" />
              </RouterLink>
            </div>

            <p v-if="!catalog.applications.length" class="sidebar-hint">
              添加被测应用，复用目标地址和测试配置。
            </p>
            <RouterLink
              v-for="project in catalog.applications"
              :key="project.id"
              v-slot="{ href, navigate }"
              :to="{ name: 'run-create', query: { project: project.id } }"
              custom
            >
              <a
                class="sidebar-item"
                :class="{
                  'sidebar-item-active': currentProject?.id === project.id,
                }"
                :href="href"
                :title="project.name"
                :aria-current="
                  currentProject?.id === project.id ? 'true' : undefined
                "
                @click="navigate"
              >
                <span class="sidebar-icon" aria-hidden="true">
                  <AppIcon name="folder" :size="14" />
                </span>
                <span class="sidebar-item-label">{{ project.name }}</span>
              </a>
            </RouterLink>
          </nav>

          <nav class="sidebar-group" aria-labelledby="sidebar-history-title">
            <div class="sidebar-group-heading">
              <h2 id="sidebar-history-title">最近的测试</h2>
              <RouterLink
                class="sidebar-more"
                :to="{ name: 'run-list', query: projectQuery }"
              >
                查看全部
              </RouterLink>
            </div>
            <p
              v-if="historyState === 'loading'"
              class="sidebar-hint"
              role="status"
            >
              正在读取记录…
            </p>
            <p v-else-if="historyState === 'error'" class="sidebar-hint">
              无法读取记录
              <button
                class="text-button"
                type="button"
                @click="refreshHistory += 1"
              >
                重试
              </button>
            </p>
            <p v-else-if="!recentRuns.length" class="sidebar-hint">
              暂无测试记录
            </p>
            <template v-else>
              <RouterLink
                v-for="run in recentRuns"
                :key="run.run_id"
                class="sidebar-item sidebar-run"
                :to="runLocation(run)"
                :title="run.goal"
              >
                <span
                  class="run-indicator"
                  :data-status="run.status"
                  :data-verdict="run.verdict ?? undefined"
                  aria-hidden="true"
                ></span>
                <span class="sidebar-item-label">{{ run.goal }}</span>
                <span class="sr-only">（{{ runStatusLabel(run) }}）</span>
              </RouterLink>
            </template>
          </nav>
        </div>

        <nav class="sidebar-footer" aria-label="工作台工具">
          <RouterLink
            class="sidebar-item"
            :to="{ name: 'scenario-workspace', query: projectQuery }"
          >
            <span class="sidebar-icon" aria-hidden="true">
              <AppIcon name="layers" :size="15" />
            </span>
            <span>项目与场景库</span>
          </RouterLink>
          <RouterLink
            class="sidebar-item"
            :to="{ name: 'settings', query: projectQuery }"
          >
            <span class="sidebar-icon" aria-hidden="true">
              <AppIcon name="sliders" :size="15" />
            </span>
            <span>环境与设置</span>
          </RouterLink>
        </nav>
      </aside>

      <main class="main-content">
        <div ref="content" class="workspace-content">
          <RouterView />
        </div>
      </main>
    </div>
  </div>
</template>
