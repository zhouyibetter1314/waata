import { createRouter, createWebHashHistory } from 'vue-router';
import ScenarioWorkspaceView from '../features/catalog/ScenarioWorkspaceView.vue';
import SettingsView from '../features/settings/SettingsView.vue';
import CreateRunView from '../features/test-runs/CreateRunView.vue';
import RunDetailView from '../features/test-runs/RunDetailView.vue';
import RunListView from '../features/test-runs/RunListView.vue';

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', redirect: '/runs/new' },
    {
      path: '/scenarios',
      name: 'scenario-workspace',
      component: ScenarioWorkspaceView,
      meta: { title: '测试站点与场景库' },
    },
    {
      path: '/runs',
      name: 'run-list',
      component: RunListView,
      meta: { title: '运行与报告' },
    },
    {
      path: '/runs/new',
      name: 'run-create',
      component: CreateRunView,
      meta: { title: '新建测试会话' },
    },
    {
      path: '/runs/:runId',
      name: 'run-detail',
      component: RunDetailView,
      meta: { title: '测试对话' },
    },
    { path: '/reviews', redirect: '/runs' },
    {
      path: '/settings',
      name: 'settings',
      component: SettingsView,
      meta: { title: '设置' },
    },
  ],
});
