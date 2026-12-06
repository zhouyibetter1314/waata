<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { unwrap } from '../../api';
import AppIcon from '../../components/AppIcon.vue';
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
  <section class="page page-narrow">
    <div class="page-heading">
      <div>
        <h1>环境与设置</h1>
        <p class="lead">
          配置 OpenAI 兼容模型服务、被测站点动作边界、截图脱敏策略与测试凭据。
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
            v-if="state.hasApiKey"
            class="text-button text-danger"
            type="button"
            @click="
              state.apiKey = '';
              state.hasApiKey = false;
            "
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
              autocomplete="new-password"
              type="password"
              :placeholder="state.hasApiKey ? '已设置' : '按服务要求填写'"
            />
          </label>
        </div>

        <div
          v-if="state.keyStorage === 'session'"
          class="alert alert-warning"
          role="status"
        >
          <span>系统密钥环不可用，密钥和测试凭据仅在当前会话有效。</span>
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

          <label v-if="site.screenshots" class="settings-field">
            <span>截图遮罩（每行一个 CSS 选择器）</span>
            <textarea
              class="mono-input"
              rows="3"
              placeholder="[data-sensitive]"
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
            class="settings-field"
            :class="{ 'settings-field-full': !site.screenshots }"
          >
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

        <div class="settings-subsection">
          <div class="settings-subsection-header">
            <h3>测试凭据</h3>
            <button
              class="button button-secondary"
              type="button"
              @click="site.credentials.push({ group: '', ref: '', label: '' })"
            >
              <AppIcon name="key" :size="13" />
              <span>添加测试凭据</span>
            </button>
          </div>

          <p v-if="!site.credentials.length" class="field-hint">
            未配置测试凭据。需要自动登录时可添加受保护的表单字段映射。
          </p>

          <fieldset
            v-for="(entry, position) in site.credentials"
            :key="position"
            class="credential-card"
          >
            <legend class="sr-only">测试凭据 {{ position + 1 }}</legend>
            <div class="credential-card-header">
              <strong>测试凭据 {{ position + 1 }}</strong>
              <button
                class="text-button text-danger"
                type="button"
                @click="site.credentials.splice(position, 1)"
              >
                移除此凭据
              </button>
            </div>
            <div class="settings-grid">
              <label class="settings-field">
                <span>凭据组（填入测试请求）</span>
                <input v-model.trim="entry.group" class="mono-input" required />
              </label>
              <label class="settings-field">
                <span>凭据引用</span>
                <input v-model.trim="entry.ref" class="mono-input" required />
              </label>
              <label class="settings-field">
                <span>表单字段的可访问标签</span>
                <input v-model.trim="entry.label" required />
              </label>
              <label class="settings-field">
                <span>字段值</span>
                <input
                  v-model="entry.secret"
                  autocomplete="new-password"
                  type="password"
                  placeholder="留空沿用已保存的值"
                />
              </label>
            </div>
          </fieldset>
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
              masks: [],
              websocketPaths: [],
              credentials: [],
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
