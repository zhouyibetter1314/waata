import { defineStore } from 'pinia';
import { useSessionDraftsStore } from '../test-runs/drafts';
import { DEFAULT_AGENT_STEPS } from '../test-runs/validation';

export interface CatalogApplication {
  id: string;
  name: string;
  base_url: string;
  version: string;
}

export interface CatalogScenario {
  id: string;
  application_id: string;
  name: string;
  goal: string;
  expected_behavior: string;
  source: string;
}

interface CatalogState {
  applications: CatalogApplication[];
  scenarios: CatalogScenario[];
  maxSteps: number;
}

export function emptyCatalog(): CatalogState {
  return { applications: [], scenarios: [], maxSteps: DEFAULT_AGENT_STEPS };
}

function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export const useCatalogStore = defineStore('catalog', {
  state: () => ({ ...emptyCatalog(), storageError: '' }),
  actions: {
    async persist(applications?: CatalogApplication[]): Promise<boolean> {
      const snapshot = JSON.parse(
        JSON.stringify({
          applications: applications ?? this.applications,
          scenarios: this.scenarios,
          maxSteps: this.maxSteps,
        }),
      ) as CatalogState;
      try {
        const reply = await window.waata.saveCatalog(snapshot);
        this.storageError = reply.ok ? '' : reply.message;
        return reply.ok;
      } catch {
        this.storageError = '无法保存场景库';
        return false;
      }
    },
    async restore(): Promise<void> {
      try {
        const reply = await window.waata.getCatalog();
        if (reply.ok && reply.value) this.$patch(reply.value);
        else if (!reply.ok) this.storageError = reply.message;
      } catch {
        this.storageError = '无法读取场景库';
      }
    },
    async saveApplication(
      value: Omit<CatalogApplication, 'id'> & { id?: string },
    ): Promise<string | undefined> {
      const id = value.id || crypto.randomUUID();
      const next: CatalogApplication = { ...value, id };
      const applications = [...this.applications];
      const index = applications.findIndex((item) => item.id === id);
      if (index >= 0) applications[index] = next;
      else applications.push(next);
      if (!(await this.persist(applications))) return;
      this.applications = applications;
      return id;
    },
    async removeApplication(id: string): Promise<boolean> {
      try {
        const reply = await window.waata.deleteSite(id);
        if (!reply.ok) {
          this.storageError = reply.message;
          return false;
        }
        this.applications = this.applications.filter((item) => item.id !== id);
        this.scenarios = this.scenarios.filter(
          (item) => item.application_id !== id,
        );
        useSessionDraftsStore().removeSite(id);
        this.storageError = '';
        return true;
      } catch {
        this.storageError = '无法删除测试站点';
        return false;
      }
    },
    saveScenario(value: Omit<CatalogScenario, 'id'> & { id?: string }): string {
      const id = value.id || newId('scenario');
      const next: CatalogScenario = { ...value, id };
      const index = this.scenarios.findIndex((item) => item.id === id);
      if (index >= 0) this.scenarios[index] = next;
      else this.scenarios.push(next);
      this.persist();
      return id;
    },
    removeScenario(id: string): void {
      this.scenarios = this.scenarios.filter((item) => item.id !== id);
      this.persist();
    },
    setMaxSteps(value: number): void {
      this.maxSteps = value;
      this.persist();
    },
    importScenarios(
      values: Array<Omit<CatalogScenario, 'id'> & { id?: string }>,
    ): number {
      for (const value of values) this.saveScenario(value);
      return values.length;
    },
  },
});
