<script setup lang="ts">
import { computed } from 'vue';
import type { CatalogApplication } from './store';

const props = defineProps<{
  site: CatalogApplication;
  disabled?: boolean;
}>();
const selected = defineModel<string | null>();
const credentials = computed(() => props.site.credentials ?? []);
const missing = computed(
  () =>
    selected.value &&
    !credentials.value.some((item) => item.ref === selected.value),
);
</script>

<template>
  <div class="credential-picker">
    <label>
      <span>登录凭据</span>
      <select v-model="selected" :disabled="disabled" aria-label="登录凭据">
        <option :value="null">不使用凭据</option>
        <option v-if="missing" :value="selected" disabled>
          {{ selected }}（已失效）
        </option>
        <option v-for="item in credentials" :key="item.ref" :value="item.ref">
          {{ item.ref }} · {{ item.username }}
        </option>
      </select>
    </label>
  </div>
</template>

<style scoped>
.credential-picker,
.credential-picker label {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 13px;
}
.credential-picker label {
  flex: 1;
  min-width: 0;
}
.credential-picker span {
  flex-shrink: 0;
}
.credential-picker select {
  min-width: 0;
  flex: 1;
  height: 34px;
  font-size: 13px;
}
.session-composer .credential-picker {
  padding: 10px 18px 0;
  color: var(--ink-secondary);
}
</style>
