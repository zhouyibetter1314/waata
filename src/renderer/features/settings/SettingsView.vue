<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { unwrap } from '../../api';
import AppIcon from '../../components/AppIcon.vue';
import type { SettingsInput } from '../../../shared/contracts';
import { langfuseSchema, settingsSchema } from '../../../shared/validation';

const state = ref<SettingsInput>();
const busy = ref(false);
const testing = ref(false);
const showSecret = ref(false);
const project = ref('');
const connectionError = ref('');
let revision = 0;

function clearConnection() {
  revision++;
  testing.value = false;
  project.value = '';
  connectionError.value = '';
  message.value = '';
  error.value = '';
}

async function testConnection() {
  clearConnection();
  const draft = langfuseSchema.safeParse(state.value?.langfuse);
  if (!draft.success) {
    connectionError.value = draft.error.issues[0].message;
    return;
  }
  const version = revision;
  testing.value = true;
  try {
    const result = await unwrap(
      window.waata.testLangfuseConnection(draft.data),
    );
    if (version === revision) project.value = result.projectName;
  } catch (cause) {
    if (version === revision)
      connectionError.value =
        cause instanceof Error ? cause.message : '无法连接 Langfuse';
  } finally {
    if (version === revision) testing.value = false;
  }
}
const message = ref('');
const error = ref('');

onMounted(async () => {
  try {
    state.value = await unwrap(window.waata.getSettings());
    state.value.logLevel ??= 'INFO';
    state.value.langfuse ??= {
      enabled: false,
      baseUrl: 'http://localhost:3001',
      publicKey: '',
      secretKey: '',
    };
    for (const model of state.value.models) model.outputMode ??= 'auto';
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
      logLevel: value.logLevel,
      langfuse: value.langfuse,
      models: value.models,
      defaultModelId: value.defaultModelId,
    };
    const parsed = settingsSchema.safeParse(
      JSON.parse(JSON.stringify(candidate)),
    );
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path.join('.') ?? '';
      if (field.startsWith('langfuse')) {
        connectionError.value = parsed.error.issues[0].message;
        return;
      }
      error.value = `请检查设置字段 ${field}，并确认默认模型有效。`;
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
function addModel() {
  if (!state.value) return;
  const id = window.crypto.randomUUID();
  state.value.models.push({
    outputMode: 'auto',
    id,
    name: `模型配置 ${state.value.models.length + 1}`,
    baseUrl: '',
    model: '',
    apiKey: '',
    thinkingEnabled: true,
    reasoningEffort: 'high',
    visionEnabled: true,
  });
  state.value.defaultModelId ??= id;
}

function removeModel(id: string) {
  if (!state.value) return;
  state.value.models = state.value.models.filter((model) => model.id !== id);
  if (state.value.defaultModelId === id)
    state.value.defaultModelId = state.value.models[0]?.id ?? null;
}
</script>

<template>
  <section class="page page-narrow">
    <div class="page-heading">
      <div>
        <h1>设置</h1>
        <p class="lead">管理模型服务、系统日志和 Langfuse 追踪。</p>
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
        <label class="settings-field"
          ><span>系统日志级别</span>
          <select v-model="state.logLevel" aria-label="系统日志级别">
            <option value="DEBUG">DEBUG · 调试详情</option>
            <option value="INFO">INFO · 运行信息</option>
            <option value="WARN">WARN · 警告与错误</option>
            <option value="ERROR">ERROR · 仅错误</option>
            <option value="OFF">OFF · 关闭</option>
          </select></label
        >
        <p class="settings-section-desc">
          保存后对新测试生效。可在测试详情的「系统日志」中查看记录。
        </p>
      </fieldset>
      <fieldset
        v-if="state.langfuse"
        class="settings-section"
        :disabled="busy"
        @input="clearConnection"
      >
        <legend class="sr-only">Langfuse 追踪</legend>
        <div
          class="settings-section-header"
          :class="{ 'trace-collapsed': !state.langfuse.enabled }"
        >
          <div>
            <div class="settings-section-title">
              <AppIcon name="trace" />
              <h2>Langfuse 追踪</h2>
            </div>
            <p class="settings-section-desc">
              将模型请求、工具调用和 Token 用量发送至本机
              Langfuse。保存后对新提交的测试生效。
            </p>
          </div>
          <label class="trace-switch">
            <input
              v-model="state.langfuse.enabled"
              type="checkbox"
              role="switch"
              aria-label="启用 Langfuse 追踪"
              @change="showSecret = false"
            />
            {{ state.langfuse.enabled ? '开启' : '关闭' }}
          </label>
        </div>
        <div v-if="state.langfuse.enabled" class="settings-grid">
          <label class="settings-field settings-field-full">
            <span>服务地址</span>
            <input
              v-model.trim="state.langfuse.baseUrl"
              class="mono-input"
              maxlength="2048"
              placeholder="http://localhost:3001"
            />
          </label>
          <label class="settings-field settings-field-full">
            <span>Public Key</span>
            <input
              v-model.trim="state.langfuse.publicKey"
              class="mono-input"
              autocomplete="off"
              maxlength="4096"
              placeholder="pk-lf-…"
            />
          </label>
          <div class="settings-field settings-field-full">
            <div class="settings-field-row">
              <label for="langfuse-secret">Secret Key</label>
              <button
                class="text-button"
                type="button"
                :aria-pressed="showSecret"
                @click="showSecret = !showSecret"
              >
                {{ showSecret ? '隐藏密钥' : '显示密钥' }}
              </button>
            </div>
            <input
              id="langfuse-secret"
              v-model.trim="state.langfuse.secretKey"
              class="mono-input"
              :type="showSecret ? 'text' : 'password'"
              autocomplete="new-password"
              maxlength="4096"
              placeholder="sk-lf-…"
            />
          </div>
          <div class="settings-inline-group settings-field-full">
            <button
              class="button button-secondary"
              type="button"
              :disabled="testing"
              @click="testConnection"
            >
              <span v-if="testing" class="spinner" aria-hidden="true"></span
              >{{ testing ? '正在连接…' : '测试连接' }}
            </button>
            <span v-if="project" role="status" class="trace-success"
              >连接成功 · {{ project }}</span
            >
            <span v-if="connectionError" role="alert" class="field-error">{{
              connectionError
            }}</span>
          </div>
          <p class="settings-section-desc settings-field-full">
            追踪包含模型输入、回答和发送给模型的截图。项目密钥明文保存在本机。
          </p>
        </div>
      </fieldset>
      <fieldset class="settings-section" :disabled="busy">
        <legend class="sr-only">默认模型</legend>
        <div class="settings-section-header">
          <div>
            <div class="settings-section-title">
              <AppIcon name="cpu" :size="15" />
              <h2>模型配置</h2>
            </div>
            <p class="settings-section-desc">
              未单独选择模型的测试将使用默认模型。
            </p>
          </div>
          <button
            class="button button-secondary"
            type="button"
            :disabled="state.models.length >= 50"
            @click="addModel"
          >
            <AppIcon name="plus" :size="14" />添加模型
          </button>
        </div>
        <label v-if="state.models.length" class="settings-field">
          <span>默认模型</span>
          <select v-model="state.defaultModelId" aria-label="默认模型">
            <option
              v-for="model in state.models"
              :key="model.id"
              :value="model.id"
            >
              {{ model.name
              }}{{ !model.baseUrl || !model.model ? '（未配置完成）' : '' }}
            </option>
          </select>
        </label>
        <p v-else class="empty-copy">
          尚未添加模型。点击“添加模型”配置模型服务。
        </p>
      </fieldset>

      <fieldset
        v-for="model in state.models"
        :key="model.id"
        class="settings-section"
        :disabled="busy"
      >
        <legend class="sr-only">{{ model.name }}</legend>
        <div class="settings-section-header">
          <div>
            <div class="settings-section-title">
              <h2>{{ model.name }}</h2>
              <span
                v-if="model.id === state.defaultModelId"
                class="catalog-chip"
                >默认</span
              >
            </div>
            <p class="settings-section-desc">
              {{ model.model || '填写 API 地址和模型名称后即可运行测试。' }}
            </p>
          </div>
          <div class="settings-inline-group">
            <button
              v-if="model.apiKey"
              class="text-button text-danger"
              type="button"
              @click="model.apiKey = ''"
            >
              清除密钥
            </button>
            <button
              class="text-button text-danger"
              type="button"
              @click="removeModel(model.id)"
            >
              删除模型
            </button>
          </div>
        </div>
        <div class="settings-grid">
          <label class="settings-field settings-field-full">
            <span>配置名称</span>
            <input
              v-model.trim="model.name"
              maxlength="200"
              required
              placeholder="例如：DeepSeek 日常测试"
            />
          </label>
          <label class="settings-field settings-field-full">
            <span>OpenAI 兼容 API 地址</span>
            <input
              v-model.trim="model.baseUrl"
              class="mono-input"
              maxlength="2048"
              placeholder="https://api.deepseek.com"
            />
          </label>
          <label class="settings-field">
            <span>模型名称</span>
            <input
              v-model.trim="model.model"
              class="mono-input"
              maxlength="200"
              placeholder="deepseek-v4.1-flash-1017"
            />
          </label>
          <label class="settings-field">
            <span>API 密钥</span>
            <input
              v-model="model.apiKey"
              autocomplete="off"
              type="text"
              maxlength="4096"
              placeholder="按服务要求填写"
            />
          </label>
          <label class="settings-field">
            <span>结构化输出</span>
            <select v-model="model.outputMode">
              <option value="auto">自动识别</option>
              <option value="json_schema">JSON Schema</option>
              <option value="json_object">JSON Object</option>
              <option value="prompt">提示词约束</option>
            </select></label
          >
          <label class="settings-field"
            ><span>思考强度</span>
            <select
              v-model="model.reasoningEffort"
              :disabled="!model.thinkingEnabled"
              aria-label="思考强度"
            >
              <option value="low">low</option>
              <option value="high">high</option>
              <option value="max">max</option>
            </select>
          </label>
          <div class="settings-field">
            <span>模型能力</span>
            <div class="settings-inline-group">
              <label class="check-pill"
                ><input v-model="model.thinkingEnabled" type="checkbox" /><span
                  >启用思考</span
                ></label
              >
              <label class="check-pill"
                ><input v-model="model.visionEnabled" type="checkbox" /><span
                  >图像理解</span
                ></label
              >
            </div>
          </div>
          <p class="settings-section-desc settings-field-full">
            图像理解开启时，页面截图将随文本一起发送给模型。
          </p>
        </div>
      </fieldset>

      <div class="settings-actions">
        <button class="button button-primary" :disabled="busy" type="submit">
          <span v-if="busy" class="spinner" aria-hidden="true"></span>
          <span>保存设置</span>
        </button>
      </div>
    </form>
  </section>
</template>

<style scoped>
.trace-collapsed {
  margin-bottom: 0;
  padding-bottom: 0;
  border-bottom: 0;
}
.trace-success {
  color: var(--success);
  font-size: 13px;
  overflow-wrap: anywhere;
}
.trace-switch {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  font-size: 13px;
  white-space: nowrap;
}
.trace-switch input {
  appearance: none;
  width: 34px;
  height: 20px;
  border-radius: 10px;
  background: var(--ink-muted);
  padding: 3px;
  margin: 0;
  cursor: pointer;
}
.trace-switch input::before {
  content: '';
  display: block;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: white;
}
.trace-switch input:checked {
  background: var(--success);
}
.trace-switch input:checked::before {
  transform: translateX(14px);
}
.trace-switch input:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
</style>
