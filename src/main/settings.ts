import { randomUUID } from 'node:crypto';
import type { SettingsInput } from '../shared/contracts';
import { settingsSchema } from '../shared/validation';
import type { Storage } from './storage';

export class Settings {
  private current: SettingsInput;

  constructor(private readonly store: Storage) {
    const saved = store.preference<unknown>('settings');
    if (saved && typeof saved === 'object' && !('models' in saved)) {
      const legacy = saved as {
        baseUrl?: string;
        model?: string;
        apiKey?: string;
      };
      const id = randomUUID();
      const configured = Boolean(
        legacy.baseUrl || legacy.model || legacy.apiKey,
      );
      this.current = settingsSchema.parse({
        models: configured
          ? [
              {
                id,
                name: legacy.model || '原有模型',
                baseUrl: legacy.baseUrl ?? '',
                model: legacy.model ?? '',
                apiKey: legacy.apiKey,
                thinkingEnabled: true,
                reasoningEffort: 'high',
                visionEnabled: true,
              },
            ]
          : [],
        defaultModelId: configured ? id : null,
      });
      store.setPreference('settings', this.current);
    } else {
      const candidate =
        saved && typeof saved === 'object' ? { ...saved } : saved;
      const hasSites =
        candidate && typeof candidate === 'object' && 'sites' in candidate;
      if (hasSites) delete candidate.sites;
      this.current = settingsSchema.parse(
        candidate ?? { models: [], defaultModelId: null },
      );
      if (hasSites) store.setPreference('settings', this.current);
    }
  }

  view(): SettingsInput {
    return structuredClone(this.current);
  }

  snapshot(): SettingsInput {
    return this.view();
  }

  save(input: unknown): SettingsInput {
    const parsed = settingsSchema.parse(input);
    this.store.setPreference('settings', parsed);
    this.current = parsed;
    return this.view();
  }
}
