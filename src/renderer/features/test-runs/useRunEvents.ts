import { ref, watch, type Ref } from 'vue';
import { getRunEvents, type PublishedEvent } from '../../api';
import { terminalEventTypes } from './events';

export function eventDisposition(
  runId: string,
  cursor: number,
  event: PublishedEvent,
): 'ignore' | 'gap' | 'apply' {
  if (event.run_id !== runId || event.sequence <= cursor) return 'ignore';
  return event.sequence === cursor + 1 ? 'apply' : 'gap';
}

/** Subscribe before replaying saved events so a live event cannot fall between the two. */
export function useRunEvents(
  runId: Ref<string>,
  enabled: Ref<boolean>,
  onEvent: (event: PublishedEvent) => void,
) {
  const events = ref<PublishedEvent[]>([]);
  const connectionMessage = ref('');
  watch(
    [runId, enabled],
    ([id, active], _, onCleanup) => {
      events.value = [];
      connectionMessage.value = '';
      if (!id || !active) return;
      let cursor = 0;
      let disposed = false;
      let replaying = false;
      const pending = new Map<number, PublishedEvent>();
      const drain = () => {
        let event = pending.get(cursor + 1);
        while (!disposed && event) {
          pending.delete(++cursor);
          events.value.push(event);
          if (terminalEventTypes.has(event.type))
            connectionMessage.value = '运行事件已同步';
          onEvent(event);
          event = pending.get(cursor + 1);
        }
      };
      async function replay() {
        if (replaying || disposed) return;
        replaying = true;
        try {
          for (const event of await getRunEvents(id, cursor)) {
            if (event.sequence > cursor) pending.set(event.sequence, event);
          }
          if (!disposed) connectionMessage.value = '实时事件已连接';
          drain();
        } catch {
          if (!disposed)
            connectionMessage.value = '无法读取运行事件，可以刷新后重试';
        } finally {
          replaying = false;
        }
      }
      const unsubscribe = window.waata.onEvent((event) => {
        const disposition = eventDisposition(id, cursor, event);
        if (disposition === 'ignore') return;
        pending.set(event.sequence, event);
        drain();
        if (disposition === 'gap') void replay();
      });
      onCleanup(() => {
        disposed = true;
        unsubscribe();
      });
      void replay();
    },
    { immediate: true },
  );
  return { events, connectionMessage };
}
