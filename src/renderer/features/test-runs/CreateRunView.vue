<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { createRun, type CreateRunRequest } from '../../api';
import AppIcon from '../../components/AppIcon.vue';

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
const modelReady = ref(false);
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

const missing = computed(
  () =>
    form.value?.credential_refs.filter(
      (ref) => !project.value?.credentials?.some((item) => item.ref === ref),
    ) ?? [],
);
const summary = computed(
  () => form.value?.credential_refs.slice(0, 2).join(' | ') || '选择凭据',
);

async function submit() {
  const draft = form.value;
  const site = project.value;
  if (
    !modelReady.value ||
    missing.value.length ||
    submitting.value ||
    !draft ||
    !site
  )
    return;
  const location = route.fullPath;
  const value: CreateRunRequest = {
    ...(draft.title ? { title: draft.title } : {}),
    application_id: site.id,
    credential_refs: [...draft.credential_refs],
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
        <div class="session-composer-controls">
          <button
            type="button"
            class="picker-trigger account-trigger"
            popovertarget="run-accounts"
            aria-label="登录凭据"
            :title="form.credential_refs.join(' | ')"
            :disabled="submitting"
          >
            <span>{{ summary }}</span
            ><b v-if="form.credential_refs.length > 2"
              >+{{ form.credential_refs.length - 2 }}</b
            >
            <AppIcon name="chevron-right" :size="13" />
          </button>
          <div
            id="run-accounts"
            popover="auto"
            class="run-popover accounts"
            role="group"
            aria-label="当前站点凭据"
          >
            <header>
              登录凭据<button
                type="button"
                class="text-button"
                :disabled="!form.credential_refs.length"
                @click="form.credential_refs = []"
              >
                清空
              </button>
            </header>
            <label v-for="item in project.credentials" :key="item.ref">
              <input
                v-model="form.credential_refs"
                type="checkbox"
                :value="item.ref"
              />
              <span>{{ item.ref }}</span
              ><small>{{ item.username }}</small>
            </label>
            <label v-for="name in missing" :key="name" class="field-error"
              ><input
                v-model="form.credential_refs"
                type="checkbox"
                :value="name"
              />{{ name }}（已失效）</label
            >
            <p v-if="!project.credentials?.length">
              请在站点的「管理凭据」中添加账号。
            </p>
          </div>
          <label class="step-limit"
            >最大步数<input
              v-model.number="form.max_steps_per_case"
              name="max_steps_per_case"
              type="number"
              min="1"
              max="50"
              :disabled="submitting"
              :aria-invalid="Boolean(errors.max_steps_per_case)"
          /></label>
          <label class="headless-switch"
            >无头模式<input
              v-model="form.headless"
              name="headless"
              type="checkbox"
              role="switch"
              :disabled="submitting"
          /></label>
          <ModelPicker
            v-model="form.model_id"
            v-model:thinking="form.thinking"
            compact
            :disabled="submitting"
            @ready="modelReady = $event"
          />
          <button
            class="button button-primary composer-submit"
            aria-label="运行测试"
            type="submit"
            :disabled="submitting || !modelReady || !!missing.length"
          >
            <span v-if="submitting" class="spinner" aria-hidden="true"></span>
            <AppIcon v-else name="arrow-up" :size="18" />
          </button>
        </div>
        <p
          v-if="missing.length"
          role="alert"
          class="composer-error field-error"
        >
          请取消选择已失效的凭据
        </p>
        <p
          v-if="errors.max_steps_per_case"
          role="alert"
          class="composer-error field-error"
        >
          {{ errors.max_steps_per_case }}
        </p>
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
