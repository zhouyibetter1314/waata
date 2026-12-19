<script setup lang="ts">
import AppIcon from './AppIcon.vue';
import { computed, onMounted, ref, watch } from 'vue';
import type { ModelConfig, ThinkingLevel } from '../../shared/contracts';
import { unwrap } from '../api';

const choices = ref<HTMLElement>();

function choose(id: string) {
  selected.value = id;
  choices.value?.hidePopover();
}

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
const labels = ['关闭', 'low', 'high', 'max'];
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
      ><span v-if="ready" class="trigger-level">{{ caption }}</span>
      <AppIcon name="chevron-right" :size="13" />
    </button>
    <div
      id="run-model"
      class="run-popover model-panel"
      role="group"
      aria-label="模型配置"
      popover="auto"
    >
      <div
        id="run-model-choices"
        ref="choices"
        class="run-popover model-choices"
        popover="auto"
        role="radiogroup"
        aria-label="可用模型"
        @toggle="focusChoice"
      >
        <label v-for="model in models" :key="model.id">
          <input
            :checked="selected === model.id"
            type="radio"
            name="run-model"
            :aria-label="model.name"
            :value="model.id"
            :disabled="!(model.baseUrl && model.model)"
            @click="choose(model.id)"
            @keydown.enter.prevent="choose(model.id)"
          />
          <span
            >{{ model.name
            }}<small v-if="model.name !== model.model">{{
              model.baseUrl && model.model ? model.model : '配置未完成'
            }}</small></span
          >
        </label>
      </div>
      <button
        type="button"
        class="model-name"
        aria-label="运行模型"
        popovertarget="run-model-choices"
        :disabled="!models.length || disabled"
      >
        <AppIcon name="cpu" :size="17" />
        <span>{{ current?.name ?? '选择模型' }}</span>
        <AppIcon name="chevron-right" :size="14" />
      </button>
      <div v-if="ready" class="effort-header">
        思考强度<strong>{{ caption }}</strong>
      </div>
      <div v-if="ready && !automatic" class="effort">
        <div
          class="effort-track"
          :style="{ '--progress': (effort * 100) / 3 + '%' }"
        >
          <i
            v-for="(_, i) in levels"
            :key="i"
            :class="{ filled: i < effort }"
          ></i>
        </div>
        <input
          type="range"
          min="0"
          max="3"
          step="1"
          :value="effort"
          :aria-valuetext="caption"
          aria-label="思考强度"
          :disabled="disabled"
          @input="
            thinking = levels[($event.target as HTMLInputElement).valueAsNumber]
          "
        />
        <div class="effort-labels">
          <button
            v-for="(level, i) in levels"
            :key="level"
            type="button"
            :aria-pressed="thinking === level"
            :disabled="disabled"
            @click="thinking = level"
          >
            {{ labels[i] }}
          </button>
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
