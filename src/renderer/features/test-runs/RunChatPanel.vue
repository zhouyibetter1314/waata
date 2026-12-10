<script setup lang="ts">
import { onMounted, ref } from 'vue';
import {
  unwrap,
  type ChatMessage,
  type RunDetail,
  type ThinkingLevel,
} from '../../api';
import ModelPicker from '../../components/ModelPicker.vue';
import { formatError } from './presentation';

const props = defineProps<{ run: RunDetail }>();
const emit = defineEmits<{ evidence: [title: string, ids: string[]] }>();
const messages = ref<ChatMessage[]>([]);
const question = ref('');
const modelId = ref(props.run.model_id ?? '');
const thinking = ref<ThinkingLevel>(props.run.thinking ?? 'high');
const busy = ref(false);
const loading = ref(true);
const error = ref('');

async function load() {
  loading.value = true;
  error.value = '';
  try {
    messages.value = await unwrap(window.waata.getChat(props.run.run_id));
  } catch (cause) {
    error.value = formatError(cause);
  } finally {
    loading.value = false;
  }
}
onMounted(load);

async function send() {
  if (busy.value || !question.value.trim()) return;
  busy.value = true;
  error.value = '';
  try {
    messages.value = await unwrap(
      window.waata.sendChat({
        run_id: props.run.run_id,
        message: question.value.trim(),
        ...(modelId.value ? { model_id: modelId.value } : {}),
        thinking: thinking.value,
      }),
    );
    question.value = '';
  } catch (cause) {
    error.value = formatError(cause);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="chat-panel" aria-label="测试结果对话">
    <h2>Chat</h2>
    <p v-if="loading" role="status">正在读取聊天记录…</p>
    <article
      v-for="message in messages"
      :key="message.id"
      class="chat-message"
      :class="message.role"
    >
      <strong>{{ message.role === 'user' ? '你' : '测试 Agent' }}</strong>
      <p>{{ message.content }}</p>
      <button
        v-if="message.evidence_ids.length"
        class="text-button"
        type="button"
        @click="emit('evidence', '回答引用的证据', message.evidence_ids)"
      >
        查看引用证据
      </button>
    </article>
    <p v-if="busy" role="status">正在回答…</p>
    <form class="composer" @submit.prevent="send">
      <label class="composer-field">
        <span>关于这次测试的问题</span>
        <textarea
          v-model="question"
          name="chat_message"
          rows="3"
          maxlength="8000"
          placeholder="例如：请解释检查点 2 的预期、实际结果和证据"
          :disabled="busy || loading"
          required
        ></textarea>
      </label>
      <ModelPicker
        v-model="modelId"
        v-model:thinking="thinking"
        :disabled="busy || loading"
      />
      <p v-if="error" class="field-error" role="alert">{{ error }}</p>
      <div class="composer-footer">
        <button
          v-if="error"
          class="text-button"
          type="button"
          :disabled="busy"
          @click="load"
        >
          重新读取记录
        </button>
        <button
          class="button button-primary"
          type="submit"
          :disabled="busy || loading || !question.trim()"
        >
          {{ busy ? '正在回答…' : '发送消息' }}
        </button>
      </div>
    </form>
  </section>
</template>
