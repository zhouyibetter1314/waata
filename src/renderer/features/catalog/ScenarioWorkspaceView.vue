<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { createRun, type ThinkingLevel } from '../../api';
import AppIcon from '../../components/AppIcon.vue';
import CredentialManager from './CredentialManager.vue';
import CredentialPicker from './CredentialPicker.vue';
import { credentialRefSchema } from '../../../shared/validation';
import ModelPicker from '../../components/ModelPicker.vue';
import {
  useCatalogStore,
  type CatalogApplication,
  type CatalogScenario,
} from './store';

const catalog = useCatalogStore();
const router = useRouter();
const route = useRoute();
const busy = ref(false);
const selectedModelId = ref('');
const thinking = ref<ThinkingLevel>('high');
const error = ref('');
const notice = ref('');
const selected = ref<string[]>([]);
const applicationDialog = ref(false);
const savingApplication = ref(false);
const applicationError = ref('');
const scenarioDialog = ref(false);
const importDialog = ref(false);
const importedJson = ref('');

const applicationForm = reactive({
  id: '',
  name: '',
  base_url: '',
  version: '',
});
const scenarioForm = reactive({
  id: '',
  application_id: '',
  credential_ref: null as string | null,
  name: '',
  goal: '',
  expected_behavior: '',
  source: '自建场景',
});

const scenarioSite = computed(() =>
  catalog.applications.find((site) => site.id === scenarioForm.application_id),
);
const selectedCount = computed(() => selected.value.length);

function applicationName(id: string): string {
  return (
    catalog.applications.find((item) => item.id === id)?.name ?? '应用已删除'
  );
}

function validateUrl(value: string): string {
  try {
    const url = new window.URL(value);
    if (!['http:', 'https:'].includes(url.protocol))
      return '应用地址必须使用 HTTP(S)';
    if (url.username || url.password) return '应用地址不能包含用户名或密码';
    return '';
  } catch {
    return '请输入有效的绝对 HTTP(S) 地址';
  }
}

function openApplication(value?: CatalogApplication): void {
  Object.assign(applicationForm, {
    id: value?.id ?? '',
    name: value?.name ?? '',
    base_url: value?.base_url ?? '',
    version: value?.version ?? '',
  });
  applicationError.value = '';
  applicationDialog.value = true;
}

watch(
  () => route.query.newProject,
  (value) => {
    if (value === '1') openApplication();
  },
  { immediate: true },
);

function closeApplication(): void {
  if (savingApplication.value) return;
  applicationDialog.value = false;
  if (route.query.newProject === '1')
    void router.replace({ name: 'scenario-workspace' });
}

async function saveApplication(): Promise<void> {
  if (savingApplication.value) return;
  applicationError.value = '';
  if (!applicationForm.name.trim()) {
    applicationError.value = '请输入测试站点名称';
    return;
  }
  const urlError = validateUrl(applicationForm.base_url.trim());
  if (urlError) {
    applicationError.value = urlError;
    return;
  }
  savingApplication.value = true;
  const id = await catalog.saveApplication({
    id: applicationForm.id || undefined,
    name: applicationForm.name.trim(),
    base_url: applicationForm.base_url.trim(),
    version: applicationForm.version.trim(),
    credentials: catalog.applications.find(
      (site) => site.id === applicationForm.id,
    )?.credentials,
  });
  savingApplication.value = false;
  if (!id) {
    applicationError.value = catalog.storageError;
    return;
  }
  applicationDialog.value = false;
  if (route.name === 'scenario-workspace' && route.query.newProject === '1') {
    await router.replace({ name: 'run-list', query: { project: id } });
  } else {
    notice.value = '测试站点已保存';
  }
}

async function removeApplication(id: string): Promise<void> {
  if (
    !window.confirm(
      '将删除站点及全部会话、场景、报告和证据，且无法恢复。确定删除？',
    )
  )
    return;
  if (!(await catalog.removeApplication(id))) {
    error.value = catalog.storageError;
    return;
  }
  selected.value = selected.value.filter((scenarioId) =>
    catalog.scenarios.some((scenario) => scenario.id === scenarioId),
  );
  notice.value = '测试站点及关联数据已删除';
}

function openScenario(value?: CatalogScenario): void {
  if (!catalog.applications.length) {
    error.value = '请先添加一个被测应用';
    return;
  }
  Object.assign(scenarioForm, {
    id: value?.id ?? '',
    credential_ref: value?.credential_ref ?? null,
    application_id: value?.application_id ?? catalog.applications[0]?.id ?? '',
    name: value?.name ?? '',
    goal: value?.goal ?? '',
    expected_behavior: value?.expected_behavior ?? '',
    source: value?.source ?? '自建场景',
  });
  error.value = '';
  scenarioDialog.value = true;
}

function saveScenario(): void {
  error.value = '';
  if (
    !scenarioForm.application_id ||
    !catalog.applications.some(
      (item) => item.id === scenarioForm.application_id,
    )
  ) {
    error.value = '请选择有效的被测应用';
    return;
  }
  if (
    !scenarioForm.name.trim() ||
    !scenarioForm.goal.trim() ||
    !scenarioForm.expected_behavior.trim()
  ) {
    error.value = '场景名称、测试目标和预期行为均不能为空';
    return;
  }
  catalog.saveScenario({
    id: scenarioForm.id || undefined,
    application_id: scenarioForm.application_id,
    credential_ref: scenarioForm.credential_ref,
    name: scenarioForm.name.trim(),
    goal: scenarioForm.goal.trim(),
    expected_behavior: scenarioForm.expected_behavior.trim(),
    source: scenarioForm.source.trim() || '自建场景',
  });
  scenarioDialog.value = false;
  notice.value = '测试场景已保存';
}

function removeScenario(id: string): void {
  catalog.removeScenario(id);
  selected.value = selected.value.filter((item) => item !== id);
  notice.value = '测试场景已删除';
}

function setSelected(id: string, checked: boolean): void {
  selected.value = checked
    ? [...new Set([...selected.value, id])]
    : selected.value.filter((item) => item !== id);
}

async function launch(ids: string[]): Promise<void> {
  if (!ids.length || busy.value) return;
  busy.value = true;
  error.value = '';
  notice.value = '';
  try {
    const modelId = selectedModelId.value;
    let lastRunId = '';
    let lastProjectId = '';
    for (const id of ids) {
      const scenario = catalog.scenarios.find((item) => item.id === id);
      const application = catalog.applications.find(
        (item) => item.id === scenario?.application_id,
      );
      if (!scenario || !application) throw new Error('场景关联的应用不存在');
      const created = await createRun({
        ...(modelId ? { model_id: modelId } : {}),
        thinking: thinking.value,
        mode: 'verify',
        application_id: application.id,
        credential_ref: scenario.credential_ref,
        target_url: application.base_url,
        goal: scenario.goal,
        expected_behavior: scenario.expected_behavior,
        options: { headless: true, max_steps_per_case: catalog.maxSteps },
      });
      lastRunId = created.run_id;
      lastProjectId = application.id;
    }
    selected.value = [];
    if (ids.length === 1)
      await router.push({
        name: 'run-detail',
        params: { runId: lastRunId },
        query: { project: lastProjectId },
      });
    else await router.push('/runs');
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '运行场景失败';
  } finally {
    busy.value = false;
  }
}

function importScenarios(): void {
  error.value = '';
  try {
    const values = JSON.parse(importedJson.value) as unknown;
    if (!Array.isArray(values) || !values.length)
      throw new Error('请输入非空场景数组');
    const scenarios = values.map((item) => {
      if (!item || typeof item !== 'object')
        throw new Error('场景项必须是对象');
      const value = item as Record<string, unknown>;
      const applicationId = String(value.application_id ?? '');
      const name = String(value.name ?? '');
      const goal = String(value.goal ?? value.description ?? '');
      const expected = String(value.expected_behavior ?? '');
      if (
        !catalog.applications.some(
          (application) => application.id === applicationId,
        )
      )
        throw new Error(`场景 ${name || '未命名'} 引用了未知应用`);
      if (!name.trim() || !goal.trim() || !expected.trim())
        throw new Error('每个场景都必须包含 name、goal 和 expected_behavior');
      return {
        id: typeof value.id === 'string' ? value.id : undefined,
        application_id: applicationId,
        credential_ref: credentialRefSchema
          .nullish()
          .parse(value.credential_ref),
        name: name.trim(),
        goal: goal.trim(),
        expected_behavior: expected.trim(),
        source: String(value.source ?? 'JSON 导入'),
      };
    });
    const count = catalog.importScenarios(scenarios);
    importedJson.value = '';
    importDialog.value = false;
    notice.value = `已导入 ${count} 个场景`;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '场景 JSON 无法解析';
  }
}
</script>

<template>
  <section class="page">
    <div v-if="catalog.storageError" class="alert alert-error" role="alert">
      <span>{{ catalog.storageError }}</span>
    </div>

    <div class="page-heading">
      <div>
        <h1>测试站点与场景库</h1>
        <p class="lead">
          管理被测应用和可复用的测试场景。可选中多个场景一次提交。
        </p>
      </div>
      <button
        class="button button-primary"
        type="button"
        :disabled="!catalog.applications.length"
        @click="openScenario()"
      >
        <AppIcon name="plus" :size="14" />
        <span>新建场景</span>
      </button>
    </div>

    <div v-if="error" class="alert alert-error" role="alert">
      <strong>{{ error }}</strong>
      <button class="text-button" type="button" @click="error = ''">
        关闭
      </button>
    </div>
    <div v-if="notice" class="alert alert-success" role="status">
      <strong>{{ notice }}</strong>
      <button class="text-button" type="button" @click="notice = ''">
        关闭
      </button>
    </div>

    <div class="metric-strip metric-strip-3">
      <div class="metric-cell">
        <span class="metric-label">测试场景</span>
        <strong class="metric-value">{{ catalog.scenarios.length }}</strong>
      </div>
      <div class="metric-cell">
        <span class="metric-label">被测应用</span>
        <strong class="metric-value">{{ catalog.applications.length }}</strong>
      </div>
      <label class="metric-cell metric-control">
        <span class="metric-control-copy">
          <strong>每用例 Agent 步骤上限</strong>
          <span>新建和批量运行场景的默认步数</span>
        </span>
        <input
          :value="catalog.maxSteps"
          type="number"
          min="1"
          max="50"
          @change="
            catalog.setMaxSteps(
              Number(($event.target as HTMLInputElement).value),
            )
          "
        />
      </label>
    </div>

    <div class="panel catalog-panel">
      <div class="panel-toolbar">
        <div>
          <h2>测试站点配置</h2>
          <p>测试站点保存被测应用的目标地址和版本。</p>
        </div>
        <button
          class="button button-secondary"
          type="button"
          @click="openApplication()"
        >
          <AppIcon name="plus" :size="14" />
          <span>添加测试站点</span>
        </button>
      </div>
      <div v-if="!catalog.applications.length" class="catalog-empty">
        请先添加被测应用，再创建测试场景。
      </div>
      <div
        v-for="application in catalog.applications"
        :key="application.id"
        class="application-row"
      >
        <div>
          <strong>{{ application.name }}</strong>
          <small>{{ application.base_url }}</small>
          <small>应用 ID {{ application.id }}</small>
        </div>
        <span class="catalog-chip catalog-chip-mono">{{
          application.version || '版本未记录'
        }}</span>
        <div>
          <CredentialManager :site="application" compact />
          <button
            class="text-button"
            type="button"
            @click="openApplication(application)"
          >
            编辑
          </button>
          <button
            class="text-button text-danger"
            type="button"
            @click="removeApplication(application.id)"
          >
            删除
          </button>
        </div>
      </div>
    </div>

    <div class="panel catalog-panel">
      <div class="panel-toolbar">
        <div>
          <h2>场景库</h2>
          <p>选择一个或多个场景提交，每个场景会生成一条测试任务。</p>
        </div>
        <div class="toolbar-actions">
          <ModelPicker
            v-model="selectedModelId"
            v-model:thinking="thinking"
            :disabled="busy"
          />
          <button
            class="button button-secondary"
            type="button"
            :disabled="!catalog.applications.length"
            @click="importDialog = true"
          >
            <AppIcon name="upload" :size="14" />
            <span>导入 JSON</span>
          </button>
          <button
            class="button button-secondary"
            type="button"
            :disabled="!selectedCount || busy"
            @click="launch(selected)"
          >
            <AppIcon name="play" :size="12" />
            <span>批量运行（{{ selectedCount }}）</span>
          </button>
        </div>
      </div>
      <div v-if="!catalog.scenarios.length" class="catalog-empty">
        {{
          catalog.applications.length
            ? '还没有场景，点击“新建场景”开始。'
            : '还没有场景。'
        }}
      </div>
      <div v-else class="table-wrap">
        <table>
          <thead>
            <tr>
              <th><span class="sr-only">选择</span></th>
              <th>场景</th>
              <th>测试目标</th>
              <th>被测应用</th>
              <th>来源</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="scenario in catalog.scenarios" :key="scenario.id">
              <td>
                <input
                  type="checkbox"
                  :checked="selected.includes(scenario.id)"
                  :aria-label="`选择 ${scenario.name}`"
                  @change="
                    setSelected(
                      scenario.id,
                      ($event.target as HTMLInputElement).checked,
                    )
                  "
                />
              </td>
              <td class="scenario-name-cell">
                <strong>{{ scenario.name }}</strong>
              </td>
              <td class="scenario-goal">{{ scenario.goal }}</td>
              <td class="scenario-app-cell">
                {{ applicationName(scenario.application_id) }}
              </td>
              <td>
                <span class="catalog-chip">{{ scenario.source }}</span>
              </td>
              <td class="catalog-actions">
                <button
                  class="text-button"
                  type="button"
                  @click="openScenario(scenario)"
                >
                  编辑
                </button>
                <button
                  class="text-button text-button-accent"
                  type="button"
                  :disabled="busy"
                  @click="launch([scenario.id])"
                >
                  运行
                </button>
                <button
                  class="text-button text-danger"
                  type="button"
                  @click="removeScenario(scenario.id)"
                >
                  删除
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div
      v-if="applicationDialog"
      class="dialog-backdrop"
      @click.self="closeApplication"
    >
      <form class="dialog" @submit.prevent="saveApplication">
        <div class="dialog-heading">
          <h2>{{ applicationForm.id ? '编辑测试站点' : '添加测试站点' }}</h2>
          <button
            class="dialog-close"
            type="button"
            aria-label="关闭"
            @click="closeApplication"
          >
            <AppIcon name="x" :size="15" />
          </button>
        </div>
        <label>
          <span>测试站点名称 <b>*</b></span>
          <input v-model="applicationForm.name" maxlength="8000" />
        </label>
        <label>
          <span>应用地址 <b>*</b></span>
          <input
            v-model="applicationForm.base_url"
            class="mono-input"
            maxlength="2048"
            placeholder="https://app.example.test/"
          />
        </label>
        <label>
          <span>版本</span>
          <input
            v-model="applicationForm.version"
            class="mono-input"
            maxlength="200"
            placeholder="v1.0.0"
          />
        </label>
        <p v-if="applicationError" class="field-error" role="alert">
          {{ applicationError }}
        </p>
        <div class="form-actions">
          <button
            class="button button-secondary"
            type="button"
            :disabled="savingApplication"
            @click="closeApplication"
          >
            取消
          </button>
          <button
            class="button button-primary"
            type="submit"
            :disabled="savingApplication"
          >
            保存测试站点
          </button>
        </div>
      </form>
    </div>

    <div
      v-if="scenarioDialog"
      class="dialog-backdrop"
      @click.self="scenarioDialog = false"
    >
      <form class="dialog dialog-wide" @submit.prevent="saveScenario">
        <div class="dialog-heading">
          <h2>{{ scenarioForm.id ? '编辑测试场景' : '新建测试会话场景' }}</h2>
          <button
            class="dialog-close"
            type="button"
            aria-label="关闭"
            @click="scenarioDialog = false"
          >
            <AppIcon name="x" :size="15" />
          </button>
        </div>
        <label>
          <span>被测应用 <b>*</b></span>
          <select
            v-model="scenarioForm.application_id"
            @change="scenarioForm.credential_ref = null"
          >
            <option
              v-for="application in catalog.applications"
              :key="application.id"
              :value="application.id"
            >
              {{ application.name }}
            </option>
          </select>
        </label>
        <CredentialPicker
          v-if="scenarioSite"
          :key="scenarioSite.id"
          v-model="scenarioForm.credential_ref"
          :site="scenarioSite"
        />
        <label>
          <span>场景名称 <b>*</b></span>
          <input v-model="scenarioForm.name" />
        </label>
        <label>
          <span>自然语言测试目标 <b>*</b></span>
          <textarea v-model="scenarioForm.goal" rows="4" />
        </label>
        <label>
          <span>预期行为 <b>*</b></span>
          <textarea v-model="scenarioForm.expected_behavior" rows="4" />
        </label>
        <label>
          <span>场景来源</span>
          <input v-model="scenarioForm.source" />
        </label>
        <div class="form-actions">
          <button
            class="button button-secondary"
            type="button"
            @click="scenarioDialog = false"
          >
            取消
          </button>
          <button class="button button-primary" type="submit">保存场景</button>
        </div>
      </form>
    </div>

    <div
      v-if="importDialog"
      class="dialog-backdrop"
      @click.self="importDialog = false"
    >
      <form class="dialog dialog-wide" @submit.prevent="importScenarios">
        <div class="dialog-heading">
          <h2>导入场景 JSON</h2>
          <button
            class="dialog-close"
            type="button"
            aria-label="关闭"
            @click="importDialog = false"
          >
            <AppIcon name="x" :size="15" />
          </button>
        </div>
        <p>
          输入场景数组，每项包含 application_id、name、goal、expected_behavior
          和可选的 source、credential_ref。使用站点配置中的应用 ID 和凭据名称。
        </p>
        <textarea
          v-model="importedJson"
          class="mono-input"
          rows="14"
          :placeholder="
            JSON.stringify([
              {
                application_id: catalog.applications[0]?.id,
                name: '...',
                credential_ref: 'boards_admin',
                goal: '...',
                expected_behavior: '...',
              },
            ])
          "
        />
        <div class="form-actions">
          <button
            class="button button-secondary"
            type="button"
            @click="importDialog = false"
          >
            取消
          </button>
          <button class="button button-primary" type="submit">导入场景</button>
        </div>
      </form>
    </div>
  </section>
</template>
