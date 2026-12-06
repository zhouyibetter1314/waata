// @vitest-environment jsdom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { PublishedEvent } from '../src/renderer/api';
import { terminalEventTypes } from '../src/renderer/features/test-runs/events';
import RunEventTimeline from '../src/renderer/features/test-runs/RunEventTimeline.vue';
import { eventDisposition } from '../src/renderer/features/test-runs/useRunEvents';

function event(sequence: number, runId = 'run_001'): PublishedEvent {
  return {
    schema_version: 1,
    event_id: `evt_${sequence}`,
    run_id: runId,
    sequence,
    type: 'tool.completed',
    timestamp: '2026-11-21T02:00:00Z',
    case_id: 'case_001',
    step_id: 'step_001',
    payload: {},
  };
}

describe('F04 C4 event ordering', () => {
  it('applies only the next contiguous event', () => {
    expect(eventDisposition('run_001', 4, event(5))).toBe('apply');
  });

  it('deduplicates old sequences and isolates runs', () => {
    expect(eventDisposition('run_001', 4, event(4))).toBe('ignore');
    expect(eventDisposition('run_001', 4, event(5, 'run_other'))).toBe(
      'ignore',
    );
  });

  it('detects a sequence gap for bounded recovery', () => {
    expect(eventDisposition('run_001', 4, event(7))).toBe('gap');
  });

  it('recognizes every C4 terminal event', () => {
    expect([...terminalEventTypes]).toEqual([
      'run.completed',
      'run.failed',
      'run.cancelled',
    ]);
  });
});

describe('Run timeline', () => {
  it('keeps a pending tool call in place when its result arrives and keeps separate attempts', async () => {
    const failed = {
      tool: 'browser.inspect',
      tool_call_id: 'call_1',
      success: false,
      error_code: 'ELEMENT_NOT_FOUND',
    };
    const called = {
      ...event(2),
      type: 'tool.called',
      payload: { tool: failed.tool, tool_call_id: failed.tool_call_id },
    };
    const events = [{ ...event(1), type: 'run.started' }, called];
    const wrapper = mount(RunEventTimeline, {
      props: { connectionMessage: '实时事件已连接', finished: false, events },
    });
    const execution = wrapper.get('details.execution-trace');
    expect(execution.attributes('open')).toBeUndefined();
    const call = wrapper.findAll('li')[1]!.get('details.trace-entry');
    expect(call.text()).toContain('调用中');
    call.element.setAttribute('open', '');

    await wrapper.setProps({
      events: [
        ...events,
        { ...event(3), payload: failed },
        { ...event(4), payload: { ...failed, tool_call_id: 'call_2' } },
      ],
    });
    const rows = wrapper.findAll('li');
    expect(rows).toHaveLength(3);
    expect(rows[1]!.get('details.trace-entry').element).toBe(call.element);
    expect(call.attributes('open')).toBe('');
    expect(call.text()).toContain('检查页面失败');
    expect(call.findAll('pre')).toHaveLength(2);
    expect(rows[2]!.text()).toContain('检查页面失败');
  });

  it('explains a link recovery in order and connects the final check to its screenshot', () => {
    const destination = 'http://127.0.0.1:4200/c/waata-lab/5';
    const wrapper = mount(RunEventTimeline, {
      props: {
        connectionMessage: '运行事件已同步',
        finished: true,
        events: [
          {
            ...event(1),
            payload: {
              tool: 'browser.click',
              success: false,
              error_code: 'AMBIGUOUS_LOCATOR',
              detail: { target: 'WAATA Lab', destination },
            },
          },
          { ...event(2), payload: { tool: 'browser.observe', success: true } },
          {
            ...event(3),
            payload: {
              tool: 'browser.navigate',
              success: true,
              detail: { target: 'WAATA Lab', destination },
            },
          },
          {
            ...event(4),
            payload: {
              tool: 'browser.inspect',
              success: true,
              detail: {
                target: 'First post text',
                phase: 'result',
                condition: 'text_equals',
                matched: true,
              },
            },
          },
          {
            ...event(5),
            payload: {
              tool: 'browser.screenshot',
              success: true,
              evidence_ids: ['art_result'],
              detail: { phase: 'result', screenshot_id: 'art_result' },
            },
          },
        ],
      },
    });
    const rows = wrapper.findAll('li');
    expect(rows).toHaveLength(5);
    expect(rows[0]?.text()).toContain('匹配到多个元素');
    expect(rows[0]?.text()).toContain('随后直接打开了链接对应的页面');
    expect(rows[2]?.text()).toContain('打开「WAATA Lab」');
    expect(rows[3]?.text()).toContain('核对显示的文字是否完全一致');
    expect(rows[3]?.text()).toContain('符合预期');
    expect(rows[4]?.text()).toContain('保存结果截图');
    expect(rows[4]?.get('button').text()).toBe('查看本步截图');
  });
});
