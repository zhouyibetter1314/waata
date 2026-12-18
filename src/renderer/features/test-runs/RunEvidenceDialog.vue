<script setup lang="ts">
import type { TargetMarker } from '../../../shared/runtime';
import { computed, ref, watch } from 'vue';
import { getArtifact } from '../../api';
import AppIcon from '../../components/AppIcon.vue';
import { formatError } from './presentation';

const dialog = ref<HTMLDialogElement | null>(null);
const heading = ref('');
const ids = ref<string[]>([]);
const index = ref(0);
const selected = computed(() => ids.value[index.value]);
const loading = ref(false);
const error = ref('');
const image = ref('');
const data = ref<Record<string, unknown> | null>(null);
const download = ref('');
const downloadUrl = ref('');

const marker = ref<TargetMarker>();
const markerStyle = computed(() => {
  if (!marker.value || marker.value.screenshot_id !== selected.value) return;
  const { box, viewport } = marker.value;
  return {
    left: (100 * box.x) / viewport.width + '%',
    top: (100 * box.y) / viewport.height + '%',
    width: (100 * box.width) / viewport.width + '%',
    height: (100 * box.height) / viewport.height + '%',
  };
});

function open(
  title: string,
  evidenceIds: string[],
  target?: TargetMarker,
): void {
  marker.value = target;
  if (!evidenceIds.length) return;
  heading.value = title;
  index.value = 0;
  ids.value = [...evidenceIds];
  if (!dialog.value?.open) dialog.value?.showModal();
}

defineExpose({ open });

watch(selected, async (id, _, onCleanup) => {
  const controller = new AbortController();
  let objectUrl = '';
  onCleanup(() => {
    controller.abort();
    if (objectUrl) window.URL.revokeObjectURL(objectUrl);
  });

  image.value = '';
  data.value = null;
  error.value = '';
  download.value = '';
  downloadUrl.value = '';
  loading.value = Boolean(id);
  if (!id) return;

  try {
    const response = await getArtifact(id, controller.signal);
    const type = response.type;
    if (type === 'application/json') {
      const value = JSON.parse(await response.text());
      if (!controller.signal.aborted) data.value = value;
    } else if (type === 'image/png') {
      if (!controller.signal.aborted) {
        objectUrl = window.URL.createObjectURL(response);
        image.value = objectUrl;
      }
    }
    if (!controller.signal.aborted) {
      objectUrl ||= window.URL.createObjectURL(response);
      downloadUrl.value = objectUrl;
      download.value =
        type === 'image/png'
          ? `${id}.png`
          : type === 'application/json'
            ? `${id}.json`
            : `${id}.zip`;
    }
  } catch (cause) {
    if (!controller.signal.aborted) error.value = formatError(cause);
  } finally {
    if (!controller.signal.aborted) loading.value = false;
  }
});

function display(value: unknown): string {
  if (value === true) return '是';
  if (value === false) return '否';
  return typeof value === 'string' ? value : (JSON.stringify(value) ?? '—');
}

function showScreenshot(id: string) {
  if (!ids.value.includes(id)) ids.value.push(id);
  index.value = ids.value.indexOf(id);
}
</script>

<template>
  <dialog
    ref="dialog"
    class="screenshot-dialog evidence-dialog"
    aria-labelledby="run-evidence-title"
    @close="ids = []"
  >
    <div class="panel-title">
      <div>
        <h3 id="run-evidence-title">测试证据</h3>
        <p>{{ heading }}</p>
      </div>
      <form method="dialog">
        <button class="button button-secondary">关闭</button>
      </form>
    </div>
    <label v-if="ids.length > 1" class="evidence-selector">
      选择证据
      <select v-model="index">
        <option v-for="(id, position) in ids" :key="id" :value="position">
          第 {{ position + 1 }} 项
        </option>
      </select>
    </label>
    <p v-if="loading" class="empty-copy" role="status">正在读取证据…</p>
    <p v-else-if="error" class="alert alert-error" role="alert">{{ error }}</p>
    <template v-else>
      <div v-if="image" class="evidence-image">
        <img
          :src="image"
          alt="本次操作的页面截图"
          @error="error = '截图无法显示。'"
        />
        <span
          v-if="markerStyle"
          class="evidence-marker"
          :style="markerStyle"
          aria-label="操作目标"
        ></span>
      </div>
      <template v-else-if="data">
        <dl class="detail-list">
          <template v-if="data.title">
            <dt>页面标题</dt>
            <dd>{{ data.title }}</dd>
          </template>
          <template v-if="data.url">
            <dt>页面地址</dt>
            <dd>
              <code>{{ data.url }}</code>
            </dd>
          </template>
          <template v-if="data.matched !== undefined">
            <dt>符合预期</dt>
            <dd>{{ display(data.matched) }}</dd>
          </template>
          <template v-if="data.expected !== undefined">
            <dt>预期值</dt>
            <dd>{{ display(data.expected) }}</dd>
          </template>
          <template v-if="data.actual !== undefined">
            <dt>实际值</dt>
            <dd>{{ display(data.actual) }}</dd>
          </template>
        </dl>
        <button
          v-if="typeof data.screenshot_id === 'string'"
          type="button"
          class="text-button"
          @click="showScreenshot(data.screenshot_id)"
        >
          查看该观察截图
        </button>
        <details v-if="data.aria">
          <summary>查看页面文字与控件</summary>
          <pre>{{ data.aria }}</pre>
        </details>
        <details>
          <summary>查看原始记录</summary>
          <pre>{{ JSON.stringify(data, null, 2) }}</pre>
        </details>
      </template>
      <p v-else-if="download" class="empty-copy">此证据可下载查看。</p>
      <div v-if="selected && download" class="evidence-download">
        <a
          :href="downloadUrl"
          :download="download"
          class="button button-secondary"
        >
          <AppIcon name="download" :size="14" />
          <span>下载证据</span>
        </a>
      </div>
    </template>
  </dialog>
</template>
