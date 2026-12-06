<script setup lang="ts">
import AppIcon, { type IconName } from './AppIcon.vue';

withDefaults(
  defineProps<{
    title: string;
    description: string;
    icon?: IconName;
  }>(),
  { icon: 'inbox' },
);
</script>

<template>
  <div class="empty-state">
    <span class="empty-icon" aria-hidden="true">
      <AppIcon :name="icon" :size="18" />
    </span>
    <h2>{{ title }}</h2>
    <p>{{ description }}</p>
    <slot />
  </div>
</template>
