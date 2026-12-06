import type { DesktopSettings, SettingsInput } from '../shared/contracts';
import { settingsSchema } from '../shared/validation';
import type { Storage } from './storage';

interface Keyring {
  isEncryptionAvailable(): boolean;
  getSelectedStorageBackend(): string;
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
}

interface SavedSettings {
  public: SettingsInput;
  encrypted?: string;
}

export class Settings {
  private current: SettingsInput;
  private secrets: Record<string, string> = {};

  constructor(
    private readonly store: Storage,
    private readonly keyring: Keyring,
  ) {
    const saved = store.preference<SavedSettings>('settings');
    this.current = saved?.public ?? { baseUrl: '', model: '', sites: [] };
    if (saved?.encrypted && this.canEncrypt()) {
      try {
        this.secrets = JSON.parse(
          keyring.decryptString(Buffer.from(saved.encrypted, 'base64')),
        );
      } catch {
        // The user may have switched keyrings since the previous session.
      }
    }
  }

  private canEncrypt() {
    return (
      this.keyring.isEncryptionAvailable() &&
      this.keyring.getSelectedStorageBackend() !== 'basic_text'
    );
  }

  private credentialKey(origin: string, ref: string) {
    return JSON.stringify([origin, ref]);
  }

  view(): DesktopSettings {
    return {
      ...this.current,
      keyStorage: this.canEncrypt() ? 'encrypted' : 'session',
      hasApiKey: Boolean(this.secrets.model),
    };
  }

  snapshot(): SettingsInput {
    return {
      ...this.current,
      apiKey: this.secrets.model,
      sites: this.current.sites.map((site) => ({
        ...site,
        credentials: site.credentials.map((entry) => ({
          ...entry,
          secret: this.secrets[this.credentialKey(site.origin, entry.ref)],
        })),
      })),
    };
  }

  save(input: unknown) {
    const { apiKey, ...parsed } = settingsSchema.parse(input);
    const secrets: Record<string, string> = {};
    const key = apiKey ?? this.secrets.model;
    if (key) secrets.model = key;
    const publicSettings = {
      ...parsed,
      sites: parsed.sites.map((site) => ({
        ...site,
        credentials: site.credentials.map(({ secret, ...entry }) => {
          const id = this.credentialKey(site.origin, entry.ref);
          const value = secret ?? this.secrets[id];
          if (value) secrets[id] = value;
          return entry;
        }),
      })),
    };
    const encrypted = this.canEncrypt()
      ? this.keyring.encryptString(JSON.stringify(secrets)).toString('base64')
      : undefined;
    this.store.setPreference('settings', { public: publicSettings, encrypted });
    this.secrets = secrets;
    this.current = publicSettings;
    return this.view();
  }
}
