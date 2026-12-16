<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { unwrap } from '../../api';
import AppIcon from '../../components/AppIcon.vue';
import type { SettingsInput } from '../../../shared/contracts';
import { settingsSchema } from '../../../shared/validation';

const state = ref<SettingsInput>();
const busy = ref(false);
const message = ref('');
const error = ref('');

onMounted(async () => {
  try {
    state.value = await unwrap(window.waata.getSettings());
    state.value.logLevel ??= 'INFO';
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
      models: value.models,
      defaultModelId: value.defaultModelId,
    };
    const parsed = settingsSchema.safeParse(
      JSON.parse(JSON.stringify(candidate)),
    );
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path.join('.') ?? '';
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
        <p class="lead">管理模型服务和测试会话的日志级别。</p>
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
          保存后对新会话生效。可在测试对话的「系统日志」中查看记录。
        </p>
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
