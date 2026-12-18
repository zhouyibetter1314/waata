<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { createRun, type CreateRunRequest } from '../../api';
import AppIcon from '../../components/AppIcon.vue';
import CredentialPicker from '../catalog/CredentialPicker.vue';
import ModelPicker from '../../components/ModelPicker.vue';
import { useCatalogStore } from '../catalog/store';
import { useSessionDraftsStore } from './drafts';
import { formatError } from './presentation';
import { validateRunRequest, type RunFormErrors } from './validation';

const route = useRoute();
const router = useRouter();
const catalog = useCatalogStore();
const drafts = useSessionDraftsStore();
const submitting = ref(false);
const requestError = ref('');
const errors = ref<RunFormErrors>({});
const form = computed(() =>
  drafts.drafts.find(
    (item) =>
      item.id === route.query.draft &&
      item.application_id === route.query.project,
  ),
);
const project = computed(() =>
  catalog.applications.find((item) => item.id === form.value?.application_id),
);

async function submit() {
  const draft = form.value;
  const site = project.value;
  if (submitting.value || !draft || !site) return;
  const location = route.fullPath;
  const value: CreateRunRequest = {
    ...(draft.title ? { title: draft.title } : {}),
    application_id: site.id,
    credential_ref: draft.credential_ref,
    target_url: site.base_url,
    mode: draft.mode,
    thinking: draft.thinking,
    ...(draft.model_id ? { model_id: draft.model_id } : {}),
    goal: draft.goal.trim(),
    ...(draft.mode === 'verify'
      ? { expected_behavior: draft.expected_behavior.trim() }
      : {}),
    options: {
      headless: draft.headless,
      max_steps_per_case: draft.max_steps_per_case,
    },
  };
  errors.value = validateRunRequest(value);
  requestError.value = '';
  if (Object.keys(errors.value).length) return;
  submitting.value = true;
  try {
    const created = await createRun(value);
    drafts.remove(draft.id);
    if (route.fullPath === location)
      await router.push({
        name: 'run-detail',
        params: { runId: created.run_id },
        query: { project: site.id },
      });
  } catch (error) {
    if (route.fullPath === location) requestError.value = formatError(error);
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <section
    v-if="form && project"
    class="session-create"
    aria-label="新建测试会话"
  >
    <header class="session-mode-header">
      <div class="mode-switch" role="group" aria-label="测试模式">
        <button
          v-for="item in ['verify', 'explore'] as const"
          :key="item"
          type="button"
          :aria-pressed="form.mode === item"
          :disabled="submitting"
          @click="form.mode = item"
        >
          {{ item === 'verify' ? '验证' : '探索' }}
        </button>
      </div>
    </header>
    <div class="session-compose-space" aria-hidden="true"></div>
    <div class="session-compose-dock">
      <p v-if="drafts.storageError" class="field-error" role="alert">
        {{ drafts.storageError }}
      </p>
      <form
        class="composer session-composer"
        novalidate
        @submit.prevent="submit"
      >
        <div class="composer-message">
          <label class="composer-field composer-prompt-field">
            <span>测试目标</span>
            <textarea
              v-model="form.goal"
              name="goal"
              rows="2"
              maxlength="8000"
              placeholder="描述要执行的操作"
              :disabled="submitting"
              :aria-invalid="Boolean(errors.goal)"
            ></textarea>
            <small v-if="errors.goal" class="field-error">{{
              errors.goal
            }}</small>
          </label>
          <label
            v-if="form.mode === 'verify'"
            class="composer-field composer-prompt-field"
          >
            <span>预期结果</span>
            <textarea
              v-model="form.expected_behavior"
              name="expected_behavior"
              rows="2"
              maxlength="8000"
              placeholder="描述操作完成后应当出现的结果"
              :disabled="submitting"
              :aria-invalid="Boolean(errors.expected_behavior)"
            ></textarea>
            <small v-if="errors.expected_behavior" class="field-error">{{
              errors.expected_behavior
            }}</small>
          </label>
        </div>
        <CredentialPicker
          :key="form.id"
          v-model="form.credential_ref"
          :site="project"
          :disabled="submitting"
        />
        <div class="session-composer-controls">
          <ModelPicker
            v-model="form.model_id"
            v-model:thinking="form.thinking"
            :disabled="submitting"
          />
          <button
            class="button button-primary composer-submit"
            type="submit"
            :disabled="submitting"
          >
            <span v-if="submitting" class="spinner" aria-hidden="true"></span>
            <span>{{ submitting ? '正在提交…' : '运行测试' }}</span
            ><AppIcon v-if="!submitting" name="arrow-up" :size="14" />
          </button>
        </div>
        <details
          class="composer-options"
          :open="Boolean(errors.max_steps_per_case)"
        >
          <summary>运行选项</summary>
          <div class="composer-option-fields">
            <label class="composer-field"
              ><span>每用例步骤上限</span
              ><input
                v-model.number="form.max_steps_per_case"
                name="max_steps_per_case"
                type="number"
                min="1"
                max="50"
                :disabled="submitting"
                :aria-invalid="Boolean(errors.max_steps_per_case)"
              /><small v-if="errors.max_steps_per_case" class="field-error">{{
                errors.max_steps_per_case
              }}</small></label
            >
            <label class="composer-checkbox"
              ><input
                v-model="form.headless"
                name="headless"
                type="checkbox"
                :disabled="submitting"
              /><span>无头浏览器运行</span></label
            >
          </div>
        </details>
        <p
          v-if="requestError"
          class="alert alert-error composer-error"
          role="alert"
        >
          {{ requestError }}
        </p>
        <p
          v-if="
            form.goal.includes('{tag}') ||
            form.expected_behavior.includes('{tag}')
          "
          class="composer-hint"
        >
          将目标和预期里的 <code>{tag}</code> 换成同一个测试编号。
        </p>
      </form>
      <div class="session-target-info">
        <span>{{ project.name }}</span
        ><span :title="project.base_url">{{ project.base_url }}</span>
      </div>
    </div>
  </section>
  <section v-else class="session-welcome">
    <template v-if="!catalog.applications.length"
      ><AppIcon name="folder" :size="26" />
      <h1>添加测试站点</h1>
      <RouterLink
        class="button button-secondary"
        :to="{ name: 'scenario-workspace', query: { newProject: '1' } }"
        >创建测试站点</RouterLink
      ></template
    >
    <template v-else
      ><h1>选择测试会话</h1>
      <p>点击左侧站点旁的加号，新建测试会话。</p></template
    >
  </section>
</template>
