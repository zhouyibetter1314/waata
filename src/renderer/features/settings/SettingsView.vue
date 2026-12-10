<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { unwrap } from '../../api';
import AppIcon from '../../components/AppIcon.vue';
import type { SettingsInput } from '../../../shared/contracts';
import { actions, settingsSchema } from '../../../shared/validation';

const state = ref<SettingsInput>();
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

async function save(value: SettingsInput) {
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
      error.value = `请检查设置字段 ${field}，并确认站点没有重复。`;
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
  <section class="page page-narrow">
    <div class="page-heading">
      <div>
        <h1>环境与设置</h1>
        <p class="lead">
          配置 OpenAI 兼容模型服务、被测站点动作边界、截图开关。
        </p>
      </div>
    </div>

    <div v-if="error" class="alert alert-error" role="alert">
      <span>{{ error }}</span>
    </div>
    <div v-if="message" class="alert alert-success" role="status">
      <span>{{ message }}</span>
    </div>

    <form v-if="state" class="settings-form" @submit.prevent="save(state)">
      <fieldset class="settings-section" :disabled="busy">
        <legend class="sr-only">模型服务</legend>
        <div class="settings-section-header">
          <div>
            <div class="settings-section-title">
              <AppIcon name="cpu" :size="15" />
              <h2>模型服务</h2>
            </div>
            <p class="settings-section-desc">
              Agent 规划和步骤决策将使用此接口与模型。
            </p>
          </div>
          <button
            v-if="state.apiKey"
            class="text-button text-danger"
            type="button"
            @click="state.apiKey = ''"
          >
            清除密钥
          </button>
        </div>

        <div class="settings-grid">
          <label class="settings-field settings-field-full">
            <span>OpenAI 兼容 API 地址</span>
            <input
              v-model.trim="state.baseUrl"
              class="mono-input"
              placeholder="https://example.test/v1"
            />
          </label>
          <label class="settings-field">
            <span>模型名称</span>
            <input
              v-model.trim="state.model"
              class="mono-input"
              placeholder="gpt-5"
            />
          </label>
          <label class="settings-field">
            <span>API 密钥</span>
            <input
              v-model="state.apiKey"
              autocomplete="off"
              type="text"
              placeholder="按服务要求填写"
            />
          </label>
        </div>
      </fieldset>

      <fieldset
        v-for="(site, index) in state.sites"
        :key="index"
        class="settings-section"
        :disabled="busy"
      >
        <legend class="sr-only">授权站点 {{ index + 1 }}</legend>
        <div class="settings-section-header">
          <div>
            <div class="settings-section-title">
              <AppIcon name="globe" :size="15" />
              <h2>授权站点 {{ index + 1 }}</h2>
            </div>
            <p class="settings-section-desc">
              仅允许浏览器在授权源内执行勾选的交互动作。
            </p>
          </div>
          <button
            class="text-button text-danger"
            type="button"
            @click="state.sites.splice(index, 1)"
          >
            移除此站点
          </button>
        </div>

        <div class="settings-grid">
          <label class="settings-field settings-field-full">
            <span>站点地址</span>
            <input
              v-model.trim="site.origin"
              class="mono-input"
              required
              placeholder="http://localhost:3000"
            />
          </label>

          <div class="settings-field settings-field-full">
            <span>允许的浏览器动作与截图策略</span>
            <div class="settings-inline-group">
              <label v-for="action in actions" :key="action" class="check-pill">
                <input v-model="site.actions" type="checkbox" :value="action" />
                <span>{{ actionLabels[action] }}</span>
              </label>
              <label class="check-pill">
                <input v-model="site.screenshots" type="checkbox" />
                <span>允许截图</span>
              </label>
            </div>
          </div>

          <label class="settings-field settings-field-full">
            <span>允许的同源 WebSocket 路径（每行一个）</span>
            <textarea
              class="mono-input"
              rows="3"
              placeholder="/ws/events"
              :value="site.websocketPaths.join('\n')"
              @change="
                site.websocketPaths = (
                  $event.target as HTMLTextAreaElement
                ).value
                  .split('\n')
                  .map((line) => line.trim())
                  .filter(Boolean)
              "
            />
          </label>
        </div>
      </fieldset>

      <div class="settings-actions">
        <button
          class="button button-secondary"
          type="button"
          :disabled="busy"
          @click="
            state.sites.push({
              origin: '',
              actions: [...actions],
              screenshots: false,
              websocketPaths: [],
            })
          "
        >
          <AppIcon name="plus" :size="14" />
          <span>添加授权站点</span>
        </button>
        <button class="button button-primary" :disabled="busy" type="submit">
          <span v-if="busy" class="spinner" aria-hidden="true"></span>
          <span>保存设置</span>
        </button>
      </div>
    </form>
  </section>
</template>
