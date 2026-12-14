import { chromium, type Browser } from 'playwright';
import { test, expect } from 'vitest';
import { z } from 'zod';
import { locator } from '../src/shared/runtime';
import { locate } from '../src/main/agent/browser';
import { createExecutor } from '../src/main/agent/executor';
import { project } from '../src/main/agent/observation';
import { openAiModel } from '../src/main/agent/model';

const scenarios = [
  {
    goal: 'Click Edit for Bob.',
    html: '<table><tr><td>Alice</td><td><button>Edit</button></td></tr><tr><td>Bob</td><td><button>Edit</button></td></tr></table>',
    index: 1,
  },
  {
    goal: 'Add the blue backpack to the cart.',
    html: '<article><h2>Blue backpack</h2><button>Add</button></article><article><h2>Red backpack</h2><button>Add</button></article>',
    index: 0,
  },
  {
    goal: 'Click the text entry for the lamp, not the picture.',
    html: '<button aria-label="View lamp"><img alt="Lamp"></button><button aria-label="View lamp">Lamp</button>',
    index: 1,
  },
  {
    goal: 'Click Save in the Billing form.',
    html: '<form aria-label="Shipping"><button>Save</button></form><form aria-label="Billing"><button>Save</button></form>',
    index: 1,
  },
];
const config = {
  id: 'benchmark',
  name: 'benchmark',
  baseUrl: process.env.WAATA_BENCH_URL ?? '',
  model: process.env.WAATA_BENCH_MODEL ?? '',
  apiKey: process.env.WAATA_BENCH_KEY,
  visionEnabled: process.env.WAATA_BENCH_VISION === '1',
  thinkingEnabled: false,
  reasoningEffort: 'low' as const,
};
const live = !!config.baseUrl && !!config.model;
const legacySchema = z.strictObject({ locator });
const refSchema = z.strictObject({ ref: z.string() });

async function trial(
  browser: Browser,
  scenario: (typeof scenarios)[number],
  strategy: 'locator' | 'ref',
) {
  const page = await browser.newPage();
  try {
    page.setDefaultTimeout(2000);
    await page.setContent(scenario.html);
    await page.evaluate(() => {
      const buttons = [...document.querySelectorAll('button')];
      for (const [i, b] of buttons.entries())
        b.addEventListener('click', (event) => {
          event.preventDefault();
          document.title = String(i);
        });
    });
    const executor = createExecutor(
      page,
      () => {},
      async () => {
        throw Error('Unexpected navigation');
      },
    );
    const model = openAiModel(config, AbortSignal.timeout(180000));
    const session = model.createConversation();
    const start = Date.now();
    let failure = '';
    let hit = '';
    let attempts = 0;
    for (let attempt = 0; attempt < 2; attempt++) {
      attempts++;
      const view = await executor.observe();
      const image = config.visionEnabled
        ? await executor.screenshot()
        : undefined;
      const observation =
        strategy === 'ref'
          ? project(view)
          : { aria: await page.locator('body').ariaSnapshot() };
      const text = JSON.stringify({
        type: 'execution.decide',
        goal: scenario.goal,
        observation,
        previous_error: failure,
      });
      try {
        if (strategy === 'ref') {
          const { ref } = live
            ? await session.generate(
                'Choose the exact button ref in the current snapshot to click.',
                text,
                refSchema,
                image,
              )
            : {
                ref: view.snapshot!.filter((n) => n.role === 'button')[
                  scenario.index
                ].ref!,
              };
          await executor.act({ kind: 'click', ref });
        } else {
          const answer = live
            ? await session.generate(
                'Choose an exact Playwright locator for a single button to click. Use has_text for observed inner text when helpful.',
                text,
                legacySchema,
                image,
              )
            : {
                locator: {
                  by: 'role' as const,
                  role: 'button' as const,
                  name: view.snapshot!.find((n) => n.role === 'button')!.name!,
                },
              };
          await locate(page, answer.locator).click();
        }
      } catch (error) {
        failure = String(error).slice(0, 450);
      }
      hit = await page.title();
      if (hit) break;
      failure ||= 'No button clicked';
    }
    return {
      strategy,
      goal: scenario.goal,
      attempts,
      calls: model.requestsUsed,
      ms: Date.now() - start,
      correct: hit === String(scenario.index),
      wrong: !!hit && hit !== String(scenario.index),
      error: hit ? '' : failure.slice(0, 100),
    };
  } finally {
    await page.close();
  }
}

test('compares one-step selection on identical local pages', async () => {
  if (!!config.baseUrl !== !!config.model)
    throw Error('Set both WAATA_BENCH_URL and WAATA_BENCH_MODEL');
  const browser = await chromium.launch();
  try {
    const results = [];
    for (const scenario of scenarios)
      for (const strategy of ['locator', 'ref'] as const)
        results.push(await trial(browser, scenario, strategy));
    process.stdout.write(
      JSON.stringify(
        {
          benchmark: live
            ? { model: config.model, vision: config.visionEnabled }
            : 'OFFLINE HARNESS CHECK ONLY — scripted selections, no model scores',
          results,
        },
        null,
        2,
      ) + '\n',
    );
    if (!live) {
      expect(
        results.filter((r) => r.strategy === 'ref').every((r) => r.correct),
      ).toBe(true);
      expect(results.some((r) => r.wrong)).toBe(false);
      return;
    }
    for (const strategy of ['locator', 'ref']) {
      const rows = results.filter((r) => r.strategy === strategy);
      const retries = rows.filter((r) => r.attempts > 1);
      const complete = rows.filter((r) => r.correct).length;
      const errors = rows.filter((r) => r.wrong).length;
      process.stdout.write(
        JSON.stringify({
          strategy,
          completion: complete / rows.length,
          accuracy: complete + errors ? complete / (complete + errors) : null,
          wrong_clicks: errors,
          recovery: retries.length
            ? retries.filter((r) => r.correct).length / retries.length
            : null,
          avg_ms: rows.reduce((sum, r) => sum + r.ms, 0) / rows.length,
          avg_calls: rows.reduce((sum, r) => sum + r.calls, 0) / rows.length,
        }) + '\n',
      );
    }
    expect(
      results.filter((r) => r.strategy === 'ref').every((r) => r.correct),
    ).toBe(true);
  } finally {
    await browser.close();
  }
});
