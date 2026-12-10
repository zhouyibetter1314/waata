<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { unwrap } from '../api';

const selected = defineModel<string>({ default: '' });
defineProps<{ disabled?: boolean }>();
const models = ref<
  { id: string; name: string; model: string; configured: boolean }[]
>([]);
const loading = ref(true);
const error = ref('');

onMounted(async () => {
  try {
    const settings = await unwrap(window.waata.getSettings());
    models.value = settings.models.map(({ id, name, model, baseUrl }) => ({
      id,
      name,
      model,
      configured: Boolean(baseUrl && model),
    }));
    if (!selected.value) selected.value = settings.defaultModelId ?? '';
  } catch {
    error.value = '无法加载模型配置，请打开设置检查后重试。';
  } finally {
    loading.value = false;
  }
});
</script>

<template>
  <label class="settings-field">
    <span>运行模型</span>
    <select
      v-model="selected"
      :disabled="loading || disabled"
      aria-label="运行模型"
    >
      <option value="">{{ loading ? '正在加载模型…' : '使用默认模型' }}</option>
      <option
        v-for="model in models"
        :key="model.id"
        :value="model.id"
        :disabled="!model.configured"
      >
        {{ model.name }} · {{ model.model || '未配置完成' }}
      </option>
    </select>
    <small v-if="error" class="field-error" role="alert">{{ error }}</small>
    <small v-else-if="!loading && !models.some((model) => model.configured)"
      >请先在设置中完成模型配置。</small
    >
  </label>
</template>
