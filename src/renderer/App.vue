<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { listRuns, deleteRun, unwrap, type RunSummary } from './api';
import SidebarItemMenu, {
  type SidebarTarget,
} from './components/SidebarItemMenu.vue';
import AppIcon from './components/AppIcon.vue';
import { useTestRunsStore } from './features/test-runs/store';
import { useSessionDraftsStore } from './features/test-runs/drafts';
import { useCatalogStore } from './features/catalog/store';
import { terminalEventTypes } from './features/test-runs/events';
import { statusLabels, verdictLabels } from './features/test-runs/presentation';

const route = useRoute();
const router = useRouter();
const drafts = useSessionDraftsStore();
const catalog = useCatalogStore();
const narrowWindow = window.matchMedia('(max-width: 680px)');
const sidebarOpen = ref(!narrowWindow.matches);
const itemMenu = useTemplateRef('itemMenu');
const workspaceRevision = ref(0);
const content = useTemplateRef('content');
const siteRuns = ref<Record<string, RunSummary[]>>({});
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
  [
    () => route.fullPath,
    () => catalog.applications.map((site) => site.id).join(','),
    refreshHistory,
  ],
  async (_, __, onCleanup) => {
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    historyState.value = 'loading';
    try {
      const entries = await Promise.all(
        catalog.applications.map(async (site) => {
          const result = await listRuns({
            pageSize: 10,
            applicationId: site.id,
            signal: controller.signal,
          });
          return [site.id, result.items] as const;
        }),
      );
      if (controller.signal.aborted) return;
      siteRuns.value = Object.fromEntries(entries);
      historyState.value = 'ready';
    } catch {
      if (!controller.signal.aborted) historyState.value = 'error';
    }
  },
  { immediate: true },
);

function createSession(applicationId: string) {
  const id = drafts.create(applicationId, catalog.maxSteps);
  void router.push({
    name: 'run-create',
    query: { project: applicationId, draft: id },
  });
}
const unsubscribe = window.waata.onEvent((event) => {
  if (
    ['run.started', 'run.renamed'].includes(event.type) ||
    terminalEventTypes.has(event.type)
  )
    refreshHistory.value += 1;
});
onBeforeUnmount(unsubscribe);

async function renameItem(target: SidebarTarget, name: string) {
  if (target.kind === 'site') {
    const site = catalog.applications.find((item) => item.id === target.id);
    if (!site) throw new Error('找不到测试站点');
    if (!(await catalog.saveApplication({ ...site, name })))
      throw new Error(catalog.storageError);
  } else if (target.kind === 'draft') {
    const draft = drafts.drafts.find((item) => item.id === target.id);
    if (!draft) throw new Error('找不到测试');
    draft.title = name;
  } else {
    await unwrap(window.waata.renameRun(target.id, name));
    refreshHistory.value++;
    const item = useTestRunsStore().items.find(
      (run) => run.run_id === target.id,
    );
    if (item) item.title = name;
  }
}

async function removeItem(target: SidebarTarget) {
  if (target.kind === 'site') {
    const currentRun = route.params.runId
      ? await window.waata.getRun(String(route.params.runId))
      : null;
    const viewingSite =
      route.query.project === target.id ||
      (currentRun?.ok && currentRun.value.application_id === target.id);
    if (!(await catalog.removeApplication(target.id)))
      throw new Error(catalog.storageError);
    if (viewingSite) await router.push({ name: 'run-create' });
  } else {
    if (target.kind === 'draft') drafts.remove(target.id);
    else await deleteRun(target.id);
    if (route.query.draft === target.id || route.params.runId === target.id)
      await router.push({
        name: 'run-list',
        query: { project: target.siteId },
      });
  }
  refreshHistory.value++;
  if (route.name === 'run-list') workspaceRevision.value++;
}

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

    <SidebarItemMenu ref="itemMenu" :rename="renameItem" :remove="removeItem" />
    <div class="workspace">
      <aside v-show="sidebarOpen" id="workspace-sidebar" class="sidebar">
        <div class="sidebar-scroll">
          <nav class="sidebar-group" aria-labelledby="sidebar-projects-title">
            <div class="sidebar-group-heading">
              <h2 id="sidebar-projects-title">测试站点</h2>
              <RouterLink
                class="sidebar-add"
                :to="{ name: 'scenario-workspace', query: { newProject: '1' } }"
                aria-label="添加测试站点"
                title="添加测试站点"
              >
                <AppIcon name="plus" :size="13" />
              </RouterLink>
            </div>

            <p v-if="!catalog.applications.length" class="sidebar-hint">
              添加被测应用，复用目标地址和测试配置。
            </p>
            <div
              v-for="project in catalog.applications"
              :key="project.id"
              class="sidebar-site"
            >
              <div
                class="sidebar-site-row"
                :class="{
                  'sidebar-item-active': currentProject?.id === project.id,
                }"
              >
                <RouterLink
                  class="sidebar-item"
                  :to="{ name: 'run-list', query: { project: project.id } }"
                  :title="project.name"
                  @contextmenu.prevent.stop="
                    itemMenu?.open($event, {
                      kind: 'site',
                      id: project.id,
                      siteId: project.id,
                      name: project.name,
                    })
                  "
                  @keydown.shift.f10.prevent.stop="
                    itemMenu?.open($event, {
                      kind: 'site',
                      id: project.id,
                      siteId: project.id,
                      name: project.name,
                    })
                  "
                >
                  <span class="sidebar-icon" aria-hidden="true"
                    ><AppIcon name="folder" :size="14"
                  /></span>
                  <span class="sidebar-item-label">{{ project.name }}</span>
                </RouterLink>
                <button
                  class="sidebar-add"
                  type="button"
                  :aria-label="`为 ${project.name} 新建测试`"
                  title="新建测试"
                  @click="createSession(project.id)"
                >
                  <AppIcon name="plus" :size="14" />
                </button>
              </div>
              <nav
                class="sidebar-site-sessions"
                :aria-label="`${project.name} 的测试`"
              >
                <RouterLink
                  v-for="draft in drafts.drafts.filter(
                    (item) => item.application_id === project.id,
                  )"
                  :key="draft.id"
                  class="sidebar-item sidebar-run"
                  active-class=""
                  exact-active-class=""
                  :class="{
                    'sidebar-item-active': route.query.draft === draft.id,
                  }"
                  :aria-current="
                    route.query.draft === draft.id ? 'page' : undefined
                  "
                  :to="{
                    name: 'run-create',
                    query: { project: project.id, draft: draft.id },
                  }"
                  @contextmenu.prevent.stop="
                    itemMenu?.open($event, {
                      kind: 'draft',
                      id: draft.id,
                      siteId: project.id,
                      name: draft.title ?? (draft.goal || '新建测试'),
                    })
                  "
                  @keydown.shift.f10.prevent.stop="
                    itemMenu?.open($event, {
                      kind: 'draft',
                      id: draft.id,
                      siteId: project.id,
                      name: draft.title ?? (draft.goal || '新建测试'),
                    })
                  "
                >
                  <AppIcon name="compose" :size="13" /><span
                    class="sidebar-item-label"
                    >{{ draft.title ?? (draft.goal || '新建测试') }}</span
                  ><span class="sidebar-draft-label">草稿</span>
                </RouterLink>
                <RouterLink
                  v-for="run in siteRuns[project.id] ?? []"
                  :key="run.run_id"
                  class="sidebar-item sidebar-run"
                  :to="runLocation(run)"
                  :title="run.title ?? run.goal"
                  @contextmenu.prevent.stop="
                    itemMenu?.open($event, {
                      kind: 'run',
                      id: run.run_id,
                      siteId: project.id,
                      name: run.title ?? run.goal,
                      active: ['queued', 'running'].includes(run.status),
                    })
                  "
                  @keydown.shift.f10.prevent.stop="
                    itemMenu?.open($event, {
                      kind: 'run',
                      id: run.run_id,
                      siteId: project.id,
                      name: run.title ?? run.goal,
                      active: ['queued', 'running'].includes(run.status),
                    })
                  "
                >
                  <span
                    class="run-indicator"
                    :data-status="run.status"
                    :data-verdict="run.verdict ?? undefined"
                    aria-hidden="true"
                  ></span>
                  <span class="sidebar-item-label">{{
                    run.title ?? run.goal
                  }}</span
                  ><span class="sr-only">（{{ runStatusLabel(run) }}）</span>
                </RouterLink>
              </nav>
            </div>
            <p v-if="historyState === 'error'" class="sidebar-hint">
              无法读取测试
              <button
                class="text-button"
                type="button"
                @click="refreshHistory += 1"
              >
                重试
              </button>
            </p>
          </nav>
        </div>

        <nav class="sidebar-footer" aria-label="工作台工具">
          <RouterLink class="sidebar-item" :to="{ name: 'run-list' }"
            ><span class="sidebar-icon"
              ><AppIcon name="layers" :size="15" /></span
            ><span>全部测试</span></RouterLink
          >
          <RouterLink
            class="sidebar-item"
            :to="{ name: 'scenario-workspace', query: projectQuery }"
          >
            <span class="sidebar-icon" aria-hidden="true">
              <AppIcon name="layers" :size="15" />
            </span>
            <span>测试站点与场景库</span>
          </RouterLink>
          <RouterLink
            class="sidebar-item"
            :to="{ name: 'settings', query: projectQuery }"
          >
            <span class="sidebar-icon" aria-hidden="true">
              <AppIcon name="sliders" :size="15" />
            </span>
            <span>设置</span>
          </RouterLink>
        </nav>
      </aside>

      <main class="main-content">
        <div ref="content" class="workspace-content">
          <RouterView
            :key="`${String(route.query.draft ?? route.params.runId ?? route.name)}-${workspaceRevision}`"
          />
        </div>
      </main>
    </div>
  </div>
</template>
