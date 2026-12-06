<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { unwrap } from '../../api';
import type { DesktopSettings, SettingsInput } from '../../../shared/contracts';
import { actions, settingsSchema } from '../../../shared/validation';

const state = ref<DesktopSettings>();
const busy = ref(false);
const message = ref('');
const error = ref('');
const actionLabels = {
  navigate: '导航',
  click: '点击',
  fill: '填写',
  select_option: '选择选项',
};

onMounted(async () => {
  try {
    state.value = await unwrap(window.waata.getSettings());
  } catch {
    error.value = '无法加载本地设置';
  }
});

async function save(value: DesktopSettings) {
  busy.value = true;
  message.value = '';
  error.value = '';
  try {
    const candidate: SettingsInput = {
      baseUrl: value.baseUrl,
      model: value.model,
      apiKey: value.apiKey,
      sites: value.sites,
    };
    const parsed = settingsSchema.safeParse(
      JSON.parse(JSON.stringify(candidate)),
    );
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path.join('.') ?? '';
      error.value = `请检查设置字段 ${field}，并确认站点和凭据引用没有重复。`;
      return;
    }
    state.value = await unwrap(window.waata.saveSettings(parsed.data));
    message.value = '设置已保存';
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '无法保存设置';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="page">
    <div class="page-heading"><h1>环境与设置</h1></div>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="message" role="status">{{ message }}</p>
    <form v-if="state" class="panel run-form" @submit.prevent="save(state)">
      <fieldset :disabled="busy">
        <legend>模型服务</legend>
        <label
          >OpenAI 兼容 API 地址
          <input
            v-model.trim="state.baseUrl"
            placeholder="https://example.test/v1"
          />
        </label>
        <label>模型名称 <input v-model.trim="state.model" /></label>
        <label
          >API 密钥
          <input
            v-model="state.apiKey"
            autocomplete="new-password"
            type="password"
            :placeholder="state.hasApiKey ? '已设置' : '按服务要求填写'"
          />
        </label>
        <button
          v-if="state.hasApiKey"
          class="text-button"
          type="button"
          @click="
            state.apiKey = '';
            state.hasApiKey = false;
          "
        >
          清除密钥
        </button>
        <p v-if="state.keyStorage === 'session'">
          系统密钥环不可用，密钥和测试凭据仅在当前会话有效。
        </p>
      </fieldset>

      <fieldset
        v-for="(site, index) in state.sites"
        :key="index"
        :disabled="busy"
      >
        <legend>授权站点 {{ index + 1 }}</legend>
        <label
          >站点地址
          <input
            v-model.trim="site.origin"
            required
            placeholder="http://localhost:3000"
        /></label>
        <label v-for="action in actions" :key="action">
          <input v-model="site.actions" type="checkbox" :value="action" />
          {{ actionLabels[action] }}
        </label>
        <label
          ><input v-model="site.screenshots" type="checkbox" /> 允许截图</label
        >
        <label v-if="site.screenshots"
          >截图遮罩（每行一个 CSS 选择器）
          <textarea
            :value="site.masks.join('\n')"
            @change="
              site.masks = ($event.target as HTMLTextAreaElement).value
                .split('\n')
                .map((line) => line.trim())
                .filter(Boolean)
            "
          />
        </label>
        <label
          >允许的同源 WebSocket 路径（每行一个）
          <textarea
            :value="site.websocketPaths.join('\n')"
            @change="
              site.websocketPaths = ($event.target as HTMLTextAreaElement).value
                .split('\n')
                .map((line) => line.trim())
                .filter(Boolean)
            "
          />
        </label>
        <fieldset v-for="(entry, position) in site.credentials" :key="position">
          <legend>测试凭据 {{ position + 1 }}</legend>
          <label
            >凭据组（填入测试请求） <input v-model.trim="entry.group" required
          /></label>
          <label>凭据引用 <input v-model.trim="entry.ref" required /></label>
          <label
            >表单字段的可访问标签 <input v-model.trim="entry.label" required
          /></label>
          <label
            >字段值
            <input
              v-model="entry.secret"
              autocomplete="new-password"
              type="password"
              placeholder="留空沿用已保存的值"
          /></label>
          <button
            class="text-button"
            type="button"
            @click="site.credentials.splice(position, 1)"
          >
            移除此凭据
          </button>
        </fieldset>
        <button
          class="text-button"
          type="button"
          @click="site.credentials.push({ group: '', ref: '', label: '' })"
        >
          添加测试凭据
        </button>
        <button
          class="text-button"
          type="button"
          @click="state.sites.splice(index, 1)"
        >
          移除此站点
        </button>
      </fieldset>

      <div class="hero-actions">
        <button
          class="button button-secondary"
          type="button"
          :disabled="busy"
          @click="
            state.sites.push({
              origin: '',
              actions: [...actions],
              screenshots: false,
              masks: [],
              websocketPaths: [],
              credentials: [],
            })
          "
        >
          添加授权站点
        </button>
        <button class="button button-primary" :disabled="busy" type="submit">
          保存设置
        </button>
      </div>
    </form>
  </section>
</template>

<style scoped>
form,
fieldset {
  display: grid;
  gap: 0.75rem;
}
form {
  padding: 1.25rem;
}
fieldset {
  padding: 0.85rem;
  border: 1px solid #d2d8e3;
  border-radius: 0.5rem;
  min-width: 0;
}
label {
  display: block;
}
label :is(input, textarea):not([type='checkbox']) {
  display: block;
  width: 100%;
}
</style>
