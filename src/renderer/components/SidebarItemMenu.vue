<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue';

export interface SidebarTarget {
  kind: 'site' | 'draft' | 'run';
  id: string;
  siteId: string;
  name: string;
  active?: boolean;
}
const props = defineProps<{
  rename: (target: SidebarTarget, name: string) => Promise<void>;
  remove: (target: SidebarTarget) => Promise<void>;
}>();
const target = ref<SidebarTarget | null>(null);
const position = ref({ left: 0, top: 0 });
const visible = ref(false);
const action = ref<'rename' | 'delete'>('rename');
const name = ref('');
const error = ref('');
const busy = ref(false);
const menu = useTemplateRef('menu');
const dialog = useTemplateRef('dialog');
const nameInput = useTemplateRef('nameInput');
let source: HTMLElement | null = null;

function closeMenu(restoreFocus = false) {
  visible.value = false;
  if (restoreFocus) source?.focus();
}

/** Open from a pointer context menu or Shift+F10 on a sidebar row. */
async function open(event: MouseEvent | KeyboardEvent, value: SidebarTarget) {
  source = event.currentTarget as HTMLElement;
  target.value = value;
  const box = source.getBoundingClientRect();
  const pointer = event instanceof MouseEvent;
  position.value = {
    left: Math.max(
      8,
      Math.min(pointer ? event.clientX : box.left, window.innerWidth - 200),
    ),
    top: Math.max(
      8,
      Math.min(pointer ? event.clientY : box.bottom, window.innerHeight - 120),
    ),
  };
  visible.value = true;
  await nextTick();
  menu.value?.querySelector<HTMLButtonElement>('button')?.focus();
}

async function choose(value: 'rename' | 'delete') {
  closeMenu();
  action.value = value;
  name.value = target.value?.name.slice(0, 200) ?? '';
  error.value = '';
  dialog.value?.showModal();
  if (value === 'rename') {
    await nextTick();
    nameInput.value?.select();
  }
}

function closeDialog() {
  dialog.value?.close();
  source?.focus();
}

async function submit() {
  if (!target.value || busy.value) return;
  if (action.value === 'rename' && !name.value.trim()) {
    error.value = '名称不能为空';
    return;
  }
  busy.value = true;
  error.value = '';
  try {
    if (action.value === 'rename')
      await props.rename(target.value, name.value.trim());
    else await props.remove(target.value);
    closeDialog();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '操作失败，请重试';
  } finally {
    busy.value = false;
  }
}

function outside(event: PointerEvent) {
  if (!menu.value?.contains(event.target as Node)) closeMenu();
}

function keydown(event: KeyboardEvent) {
  if (!visible.value) return;
  if (event.key === 'Tab') {
    closeMenu();
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    closeMenu(true);
    return;
  }
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const items = Array.from(
    menu.value?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ??
      [],
  );
  const index = items.indexOf(document.activeElement as HTMLButtonElement);
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? items.length - 1
        : (index + (event.key === 'ArrowUp' ? -1 : 1) + items.length) %
          items.length;
  items[next]?.focus();
}
onMounted(() => {
  document.addEventListener('pointerdown', outside);
  document.addEventListener('keydown', keydown);
  window.addEventListener('resize', reposition);
});
function reposition() {
  position.value = {
    left: Math.max(8, Math.min(position.value.left, window.innerWidth - 200)),
    top: Math.max(8, Math.min(position.value.top, window.innerHeight - 120)),
  };
}
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', outside);
  document.removeEventListener('keydown', keydown);
  window.removeEventListener('resize', reposition);
});
defineExpose({ open });
</script>

<template>
  <Teleport to="body">
    <div
      v-if="visible"
      ref="menu"
      class="sidebar-context-menu"
      role="menu"
      aria-label="站点与会话菜单"
      :style="{ left: `${position.left}px`, top: `${position.top}px` }"
      @contextmenu.prevent.stop
    >
      <button role="menuitem" type="button" @click="choose('rename')">
        改名
      </button>
      <button
        role="menuitem"
        type="button"
        class="context-menu-delete"
        :disabled="target?.active"
        :title="target?.active ? '请先结束测试再删除会话' : undefined"
        @click="choose('delete')"
      >
        {{ target?.active ? '运行结束后可删除' : '删除' }}
      </button>
    </div>
    <dialog
      ref="dialog"
      class="sidebar-action-dialog"
      aria-labelledby="sidebar-action-heading"
      @cancel.prevent="!busy && closeDialog()"
    >
      <form @submit.prevent="submit">
        <h2 id="sidebar-action-heading">
          {{ action === 'rename' ? '改名' : '删除'
          }}{{ target?.kind === 'site' ? '测试站点' : '会话' }}
        </h2>
        <label v-if="action === 'rename'" class="settings-field"
          ><span>名称</span
          ><input
            ref="nameInput"
            v-model="name"
            maxlength="200"
            :disabled="busy"
        /></label>
        <template v-else>
          <p class="context-delete-name">{{ target?.name }}</p>
          <p v-if="target?.kind === 'site'">
            将删除站点及其全部会话、场景、聊天记录、报告和证据。此操作无法撤销。
          </p>
          <p v-else-if="target?.kind === 'draft'">
            将删除此会话尚未发送的内容。此操作无法撤销。
          </p>
          <p v-else>将删除此会话的聊天记录、报告和证据。此操作无法撤销。</p>
        </template>
        <p v-if="error" class="field-error" role="alert">{{ error }}</p>
        <div class="form-actions">
          <button
            class="button button-secondary"
            type="button"
            :disabled="busy"
            @click="closeDialog"
          >
            取消</button
          ><button
            class="button"
            :class="action === 'delete' ? 'button-danger' : 'button-primary'"
            type="submit"
            :disabled="busy"
          >
            {{
              busy ? '正在保存…' : action === 'rename' ? '保存名称' : '确认删除'
            }}
          </button>
        </div>
      </form>
    </dialog>
  </Teleport>
</template>
