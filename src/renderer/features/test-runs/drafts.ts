import { defineStore } from 'pinia';
import { ref, watch } from 'vue';
import { z } from 'zod';

const draftSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    id: z.uuid(),
    application_id: z.string().min(1),
    mode: z.enum(['verify', 'explore']),
    goal: z.string().max(8000),
    expected_behavior: z.string().max(8000),
    credential_refs: z.array(z.string()).optional(),
    credential_ref: z.string().nullish(),
    model_id: z.string(),
    thinking: z.enum(['off', 'low', 'high', 'max']),
    headless: z.boolean(),
    max_steps_per_case: z.number().catch(16),
  })
  .transform(({ credential_ref, credential_refs, ...draft }) => ({
    ...draft,
    credential_refs:
      credential_refs ?? (credential_ref ? [credential_ref] : []),
  }));
export type SessionDraft = z.infer<typeof draftSchema>;
const storageKey = 'waata-session-drafts';

/** Keep unsent sessions under their sites while users navigate between conversations. */
export const useSessionDraftsStore = defineStore('session-drafts', () => {
  const drafts = ref<SessionDraft[]>([]);
  const storageError = ref('');
  try {
    const saved = z
      .array(draftSchema)
      .safeParse(JSON.parse(localStorage.getItem(storageKey) ?? '[]'));
    if (saved.success) drafts.value = saved.data;
  } catch {
    storageError.value = '无法读取未发送的会话';
  }
  watch(
    drafts,
    (value) => {
      try {
        localStorage.setItem(storageKey, JSON.stringify(value));
        storageError.value = '';
      } catch {
        storageError.value = '无法保存未发送的会话，请保留当前窗口';
      }
    },
    { deep: true },
  );

  function create(applicationId: string, maxSteps: number) {
    const id = crypto.randomUUID();
    drafts.value.push({
      id,
      application_id: applicationId,
      credential_refs: [],
      mode: 'verify',
      goal: '',
      expected_behavior: '',
      model_id: '',
      thinking: 'high',
      headless: true,
      max_steps_per_case: maxSteps,
    });
    return id;
  }
  function remove(id: string) {
    drafts.value = drafts.value.filter((draft) => draft.id !== id);
  }
  function removeSite(id: string) {
    drafts.value = drafts.value.filter((draft) => draft.application_id !== id);
  }
  return { drafts, storageError, create, remove, removeSite };
});
