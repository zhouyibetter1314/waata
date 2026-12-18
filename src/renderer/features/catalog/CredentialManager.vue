<script setup lang="ts">
import { computed, ref } from 'vue';
import type { SiteCredential } from '../../api';
import { useCatalogStore, type CatalogApplication } from './store';

const props = defineProps<{
  site: CatalogApplication;
  compact?: boolean;
}>();
const catalog = useCatalogStore();
const credentials = computed(() => props.site.credentials ?? []);
const dialog = ref<HTMLDialogElement>();
const editing = ref<SiteCredential>();
const creating = ref(false);
const saving = ref(false);
const error = ref('');

function edit(item?: SiteCredential) {
  creating.value = !item;
  editing.value = item ? { ...item } : { ref: '', username: '', password: '' };
  error.value = '';
}

function cancelEdit() {
  editing.value = undefined;
  error.value = '';
  if (!credentials.value.length) dialog.value?.close();
}

function open() {
  error.value = '';
  editing.value = undefined;
  if (!credentials.value.length) edit();
  dialog.value?.showModal();
}

async function persist(entries: SiteCredential[]) {
  saving.value = true;
  const id = await catalog.saveApplication({
    ...props.site,
    credentials: entries,
  });
  saving.value = false;
  error.value = id ? '' : catalog.storageError;
  return Boolean(id);
}

async function save() {
  if (!editing.value || saving.value) return;
  const entry = { ...editing.value };
  if (!entry.ref || !entry.username) {
    error.value = '请输入凭据名称和用户名';
    return;
  }
  const entries = [...credentials.value];
  const index = entries.findIndex((item) => item.ref === entry.ref);
  if (creating.value && index >= 0) {
    error.value = '本站已有同名凭据，请换一个名称';
    return;
  }
  if (index < 0) entries.push(entry);
  else entries[index] = entry;
  if (!(await persist(entries))) return;
  editing.value = undefined;
}

async function remove(name: string) {
  if (!window.confirm(`删除凭据「${name}」？引用它的场景需要重新选择账号。`))
    return;
  await persist(credentials.value.filter((item) => item.ref !== name));
}
</script>

<template>
  <button
    :class="compact ? 'text-button' : 'button button-secondary'"
    type="button"
    @click="open"
  >
    管理凭据
  </button>
  <Teleport to="body">
    <dialog
      ref="dialog"
      aria-label="管理登录凭据"
      @cancel="saving && $event.preventDefault()"
      @close="editing = undefined"
    >
      <form class="dialog" @submit.prevent="save">
        <div class="dialog-heading">
          <h2>{{ site.name }} · 登录凭据</h2>
          <button
            type="button"
            class="dialog-close"
            aria-label="关闭"
            :disabled="saving"
            @click="dialog?.close()"
          >
            ×
          </button>
        </div>
        <p>账号和密码以明文保存在本机，仅供本站测试使用。</p>
        <template v-if="editing">
          <label
            >凭据名称<input
              v-model.trim="editing.ref"
              required
              maxlength="100"
              placeholder="例如 boards_admin"
              :readonly="!creating"
          /></label>
          <label
            >用户名<input
              v-model.trim="editing.username"
              required
              maxlength="4096"
              autocomplete="off"
          /></label>
          <label
            >密码<input
              v-model="editing.password"
              type="password"
              required
              maxlength="4096"
              autocomplete="new-password"
          /></label>
          <div class="form-actions">
            <button
              class="button button-secondary"
              type="button"
              :disabled="saving"
              @click="cancelEdit"
            >
              取消
            </button>
            <button
              class="button button-primary"
              :disabled="saving"
              type="submit"
            >
              保存凭据
            </button>
          </div>
        </template>
        <template v-else>
          <div v-for="item in credentials" :key="item.ref" class="account">
            <div>
              <strong>{{ item.ref }}</strong
              ><small>{{ item.username }}</small>
            </div>
            <button
              type="button"
              class="text-button"
              :disabled="saving"
              @click="edit(item)"
            >
              编辑
            </button>
            <button
              type="button"
              class="text-button text-danger"
              :disabled="saving"
              @click="remove(item.ref)"
            >
              删除
            </button>
          </div>
          <button
            type="button"
            class="button button-secondary"
            :disabled="saving"
            @click="edit()"
          >
            添加凭据
          </button>
        </template>
        <span v-if="error" class="field-error" role="alert">{{ error }}</span>
      </form>
    </dialog>
  </Teleport>
</template>

<style scoped>
dialog {
  padding: 0;
  border: none;
  border-radius: 14px;
  width: min(520px, 94vw);
  color: var(--ink);
  box-shadow: var(--shadow-dialog);
}
dialog::backdrop {
  background: rgb(18 20 23 / 35%);
}
.dialog-heading h2,
.account div {
  overflow-wrap: anywhere;
}
.account {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 13px;
  border-bottom: 1px solid var(--border);
  padding-bottom: 12px;
}
.account div {
  flex: 1;
  min-width: 0;
}
.account small {
  display: block;
  color: var(--ink-secondary);
}
.account button {
  flex-shrink: 0;
}
</style>
