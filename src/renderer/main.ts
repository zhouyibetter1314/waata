import { createPinia } from 'pinia';
import { createApp } from 'vue';
import App from './App.vue';
import { router } from './router';
import './style.css';
import './workspace.css';
import { useCatalogStore } from './features/catalog/store';

const pinia = createPinia();
const application = createApp(App).use(pinia).use(router);
void useCatalogStore(pinia)
  .restore()
  .finally(() => application.mount('#app'));
