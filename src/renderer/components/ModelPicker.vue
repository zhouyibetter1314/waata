<script setup lang="ts">
import AppIcon from './AppIcon.vue';
import { computed, onMounted, ref, watch } from 'vue';
import type { ModelConfig, ThinkingLevel } from '../../shared/contracts';
import { unwrap } from '../api';

const choices = ref<HTMLElement>();

function focusChoice() {
  const list = choices.value;
  if (!list?.matches(':popover-open')) return;
  const option =
    list.querySelector<HTMLElement>('input:checked:enabled') ??
    list.querySelector<HTMLElement>('input:enabled');
  option?.focus();
}

const selected = defineModel<string>({ default: '' });
const thinking = defineModel<ThinkingLevel>('thinking');
defineProps<{ disabled?: boolean; compact?: boolean }>();
const emit = defineEmits<{ ready: [boolean] }>();
const levels: ThinkingLevel[] = ['off', 'low', 'high', 'max'];
const labels = ['关闭', '低', '高', '最高'];
const current = computed(() =>
  models.value.find((item) => item.id === selected.value),
);
const automatic = computed(
  () =>
    current.value?.baseUrl &&
    new window.URL(current.value.baseUrl).hostname === 'api.openai.com',
);
const effort = computed(() => levels.indexOf(thinking.value ?? 'off'));
const caption = computed(() =>
  automatic.value ? '服务端默认' : labels[effort.value],
);
const models = ref<ModelConfig[]>([]);
watch(selected, (id) => {
  const model = models.value.find((item) => item.id === id);
  if (model)
    thinking.value = model.thinkingEnabled ? model.reasoningEffort : 'off';
});
const loading = ref(true);
const error = ref('');
const ready = computed(
  () => !loading.value && !!current.value?.baseUrl && !!current.value.model,
);
watch(ready, (value) => emit('ready', value));

onMounted(async () => {
  try {
    const settings = await unwrap(window.waata.getSettings());
    models.value = settings.models;
    if (!selected.value) selected.value = settings.defaultModelId ?? '';
  } catch {
    error.value = '无法加载模型配置，请打开设置检查后重试。';
  } finally {
    loading.value = false;
  }
});
</script>

<template>
  <template v-if="compact">
    <button
      class="picker-trigger model-trigger"
      type="button"
      :disabled="disabled || loading"
      popovertarget="run-model"
      aria-label="模型与思考强度"
      :title="current?.name"
    >
      <span>{{ loading ? '加载中…' : (current?.name ?? '选择模型') }}</span
      ><span v-if="ready" class="trigger-level">
        <span
          v-if="!automatic && effort > 0"
          class="effort-meter"
          aria-hidden="true"
        >
          <i
            v-for="n in 3"
            :key="n"
            :class="{ filled: n <= effort }"
          ></i> </span
        >{{ caption }}</span
      >
      <AppIcon name="chevron-right" :size="13" />
    </button>
    <div
      id="run-model"
      ref="choices"
      class="run-popover model-panel"
      role="group"
      aria-label="模型配置"
      popover="auto"
      @toggle="focusChoice"
    >
      <div class="model-heading">模型</div>
      <div
        v-if="models.length === 1 && ready"
        class="single-model"
        :title="current?.name"
      >
        {{ current?.name }}
      </div>
      <div
        v-else-if="models.length"
        class="model-choices"
        role="radiogroup"
        aria-label="可用模型"
      >
        <label v-for="model in models" :key="model.id" :title="model.name">
          <input
            v-model="selected"
            type="radio"
            name="run-model"
            :aria-label="model.name"
            :value="model.id"
            :disabled="disabled || !(model.baseUrl && model.model)"
            @keydown.enter.prevent="selected = model.id"
          />
          <span
            >{{ model.name }}
            <small v-if="!model.baseUrl || !model.model">配置未完成</small>
            <small v-else-if="model.name !== model.model">{{
              model.model
            }}</small>
          </span>
        </label>
      </div>
      <div v-else class="single-model">
        {{ error || '请先在设置中配置模型' }}
      </div>
      <div v-if="ready" class="effort-section">
        <div class="model-heading">
          思考强度<span v-if="automatic">{{ caption }}</span>
        </div>
        <div
          v-if="!automatic"
          class="effort"
          role="radiogroup"
          aria-label="思考强度"
        >
          <label v-for="(level, i) in levels" :key="level">
            <input
              type="radio"
              name="run-effort"
              :checked="effort === i"
              :disabled="disabled"
              :value="level"
              @change="thinking = level"
              @keydown.enter.prevent="thinking = level"
            />
            {{ labels[i] }}
          </label>
        </div>
      </div>
    </div>
    <small v-if="!loading && !ready" class="field-error" role="alert">{{
      error ||
      (models.some((m) => m.baseUrl && m.model)
        ? '请重新选择模型'
        : '请先在设置中配置模型')
    }}</small>
  </template>
  <div v-else class="model-controls">
    <label class="settings-field model-field">
      <span>运行模型</span>
      <select
        v-model="selected"
        :disabled="loading || disabled"
        aria-label="运行模型"
      >
        <option value="" disabled>
          {{ loading ? '正在加载模型…' : '请选择模型' }}
        </option>
        <option
          v-for="model in models"
          :key="model.id"
          :value="model.id"
          :disabled="!(model.baseUrl && model.model)"
        >
          {{ model.name }}
        </option>
      </select>
      <small v-if="error" class="field-error" role="alert">{{ error }}</small>
      <small
        v-else-if="
          !loading && !models.some((model) => model.baseUrl && model.model)
        "
        >请先在设置中完成模型配置。</small
      >
    </label>
    <label class="settings-field thinking-field">
      <span>思考强度</span>
      <select
        v-model="thinking"
        aria-label="思考强度"
        :disabled="loading || disabled"
      >
        <option value="off">关闭</option>
        <option value="low">low</option>
        <option value="high">high</option>
        <option value="max">max</option>
      </select>
    </label>
  </div>
</template>
