<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import type { ModelConfig, ThinkingLevel } from '../../shared/contracts';
import { unwrap } from '../api';

const selected = defineModel<string>({ default: '' });
const thinking = defineModel<ThinkingLevel>('thinking');
defineProps<{ disabled?: boolean }>();
const models = ref<ModelConfig[]>([]);
watch(selected, (id) => {
  const model = models.value.find((item) => item.id === id);
  if (model)
    thinking.value = model.thinkingEnabled ? model.reasoningEffort : 'off';
});
const loading = ref(true);
const error = ref('');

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
  <div class="model-controls">
    <label class="settings-field">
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
          {{ model.name }} · {{ model.model || '未配置完成' }}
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
    <label class="settings-field">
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
