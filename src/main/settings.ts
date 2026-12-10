import type { SettingsInput } from '../shared/contracts';
import { settingsSchema } from '../shared/validation';
import type { Storage } from './storage';

export class Settings {
  private current: SettingsInput;

  constructor(private readonly store: Storage) {
    const saved = store.preference<SettingsInput>('settings');
    this.current = settingsSchema.parse(
      saved ?? { baseUrl: '', model: '', sites: [] },
    );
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
