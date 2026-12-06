<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { createRun, type CreateRunRequest } from '../../api';
import AppIcon from '../../components/AppIcon.vue';
import { useCatalogStore } from '../catalog/store';
import { formatError } from './presentation';
import { validateRunRequest, type RunFormErrors } from './validation';

const route = useRoute();
const router = useRouter();
const catalog = useCatalogStore();
const submitting = ref(false);
const requestError = ref('');
const errors = ref<RunFormErrors>({});
const project = computed(() =>
  catalog.applications.find((item) => item.id === route.query.project),
);
const form = reactive({
  target_url: '',
  goal: '',
  expected_behavior: '',
  credential_ref: '',
  headless: true,
  max_steps_per_case: catalog.maxSteps,
});

watch(
  project,
  (value) => {
    form.target_url = value?.base_url ?? '';
    form.credential_ref = value?.credential_ref ?? '';
    errors.value = {};
    requestError.value = '';
  },
  { immediate: true },
);

const selectedProject = computed({
  get: () => project.value?.id ?? '',
  set: (id: string) => {
    void router.replace({
      name: 'run-create',
      query: id ? { project: id } : {},
    });
  },
});

async function submit(): Promise<void> {
  if (submitting.value) return;
  const applicationId = project.value?.id;
  const location = route.fullPath;
  const value: CreateRunRequest = {
    ...(applicationId ? { application_id: applicationId } : {}),
    target_url: form.target_url.trim(),
    goal: form.goal.trim(),
    expected_behavior: form.expected_behavior.trim(),
    credential_ref: form.credential_ref.trim() || null,
    options: {
      headless: form.headless,
      max_steps_per_case: form.max_steps_per_case,
    },
  };
  errors.value = validateRunRequest(value);
  requestError.value = '';
  if (Object.keys(errors.value).length) return;
  submitting.value = true;
  try {
    const created = await createRun(value);
    if (route.fullPath !== location) return;
    await router.push({
      name: 'run-detail',
      params: { runId: created.run_id },
      query: applicationId ? { project: applicationId } : {},
    });
  } catch (error) {
    if (route.fullPath === location) requestError.value = formatError(error);
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <section class="compose-page">
    <div class="compose-inner">
      <div class="compose-intro">
        <span class="compose-mark" aria-hidden="true">
          <AppIcon name="emblem" :size="20" />
        </span>
        <h1>发起浏览器测试</h1>
        <p>描述要执行的操作，以及页面应当出现的结果。</p>
      </div>

      <form class="composer" novalidate @submit.prevent="submit">
        <div class="composer-message">
          <label class="composer-field composer-prompt-field">
            <span>测试目标</span>
            <textarea
              v-model="form.goal"
              name="goal"
              rows="3"
              maxlength="8000"
              placeholder="打开登录页，使用测试账号登录"
              :aria-invalid="Boolean(errors.goal)"
            ></textarea>
            <small v-if="errors.goal" class="field-error">{{
              errors.goal
            }}</small>
          </label>
          <label class="composer-field composer-prompt-field">
            <span>预期结果</span>
            <textarea
              v-model="form.expected_behavior"
              name="expected_behavior"
              rows="2"
              maxlength="8000"
              placeholder="进入工作台，并显示当前账号名称"
              :aria-invalid="Boolean(errors.expected_behavior)"
            ></textarea>
            <small v-if="errors.expected_behavior" class="field-error">{{
              errors.expected_behavior
            }}</small>
          </label>
        </div>

        <div class="composer-target">
          <label v-if="catalog.applications.length" class="composer-field">
            <span>项目</span>
            <select v-model="selectedProject" name="project">
              <option value="">临时测试</option>
              <option
                v-for="item in catalog.applications"
                :key="item.id"
                :value="item.id"
              >
                {{ item.name }}
              </option>
            </select>
          </label>
          <label class="composer-field">
            <span>目标地址</span>
            <input
              v-model="form.target_url"
              name="target_url"
              type="url"
              autocomplete="url"
              maxlength="2048"
              placeholder="https://app.example.test/"
              :aria-invalid="Boolean(errors.target_url)"
            />
            <small v-if="errors.target_url" class="field-error">{{
              errors.target_url
            }}</small>
          </label>
        </div>

        <details
          class="composer-options"
          :open="Boolean(errors.max_steps_per_case)"
        >
          <summary>运行选项</summary>
          <div class="composer-option-fields">
            <label class="composer-field">
              <span>凭据组（可选）</span>
              <input
                v-model="form.credential_ref"
                class="mono-input"
                name="credential_ref"
                maxlength="100"
                autocomplete="off"
                placeholder="例如 qa_admin"
              />
            </label>
            <label class="composer-field">
              <span>每用例步骤上限</span>
              <input
                v-model.number="form.max_steps_per_case"
                class="mono-input"
                name="max_steps_per_case"
                type="number"
                min="1"
                max="50"
                :aria-invalid="Boolean(errors.max_steps_per_case)"
              />
              <small v-if="errors.max_steps_per_case" class="field-error">{{
                errors.max_steps_per_case
              }}</small>
            </label>
            <label class="composer-checkbox">
              <input v-model="form.headless" name="headless" type="checkbox" />
              <span>无头浏览器运行</span>
            </label>
          </div>
        </details>

        <div
          v-if="requestError"
          class="alert alert-error composer-error"
          role="alert"
        >
          {{ requestError }}
        </div>
        <p
          v-if="
            form.goal.includes('{tag}') ||
            form.expected_behavior.includes('{tag}')
          "
          class="composer-hint"
          role="status"
        >
          将目标和预期里的 <code>{tag}</code> 换成同一个测试编号。
        </p>
        <div class="composer-footer">
          <RouterLink
            class="composer-footer-link"
            :to="{ name: 'settings', query: route.query }"
          >
            <AppIcon name="shield" :size="14" />
            <span>模型与站点授权</span>
          </RouterLink>
          <button
            class="button button-primary composer-submit"
            type="submit"
            :disabled="submitting"
          >
            <span v-if="submitting" class="spinner" aria-hidden="true"></span>
            <span>{{ submitting ? '正在提交…' : '运行测试' }}</span>
            <AppIcon v-if="!submitting" name="arrow-up" :size="14" />
          </button>
        </div>
      </form>
    </div>
  </section>
</template>
