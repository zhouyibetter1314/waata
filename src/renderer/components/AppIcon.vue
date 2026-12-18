<script setup lang="ts">
export type IconName =
  | 'sidebar'
  | 'compose'
  | 'plus'
  | 'folder'
  | 'layers'
  | 'sliders'
  | 'search'
  | 'refresh'
  | 'arrow-left'
  | 'arrow-up'
  | 'arrow-right'
  | 'chevron-right'
  | 'shield'
  | 'emblem'
  | 'x'
  | 'play'
  | 'upload'
  | 'download'
  | 'external'
  | 'globe'
  | 'cpu'
  | 'key'
  | 'inbox'
  | 'trace';

withDefaults(
  defineProps<{
    name: IconName;
    size?: number;
  }>(),
  { size: 15 },
);
</script>

<template>
  <svg
    class="app-icon"
    :width="size"
    :height="size"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    stroke-width="1.5"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <template v-if="name === 'sidebar'">
      <rect x="1.75" y="2.5" width="12.5" height="11" rx="2.25" />
      <path d="M5.75 2.75v10.5" />
    </template>

    <template v-else-if="name === 'compose'">
      <path
        d="M8.5 2.5H4a1.75 1.75 0 0 0-1.75 1.75v7.75A1.75 1.75 0 0 0 4 13.75h7.75a1.75 1.75 0 0 0 1.75-1.75V7.5"
      />
      <path
        d="M11.65 2.2a1.24 1.24 0 0 1 1.75 1.75L8.2 9.15l-2.3.55.55-2.3 5.2-5.2Z"
      />
    </template>

    <template v-else-if="name === 'plus'">
      <path d="M8 3.25v9.5M3.25 8h9.5" />
    </template>

    <template v-else-if="name === 'folder'">
      <path
        d="M1.75 4.25A1.5 1.5 0 0 1 3.25 2.75h2.9c.45 0 .87.21 1.15.56l.55.69c.28.35.7.56 1.15.56h3.75a1.5 1.5 0 0 1 1.5 1.5v5.7a1.5 1.5 0 0 1-1.5 1.5h-9.5a1.5 1.5 0 0 1-1.5-1.5v-7.5Z"
      />
    </template>

    <template v-else-if="name === 'layers'">
      <path d="M8 2.25 13.75 5.4 8 8.55 2.25 5.4 8 2.25Z" />
      <path d="M2.25 8.4 8 11.55l5.75-3.15" />
      <path d="M2.25 11.2 8 14.35l5.75-3.15" />
    </template>

    <template v-else-if="name === 'sliders'">
      <path d="M2.25 4.25h7.5M12.25 4.25h1.5" />
      <circle cx="11" cy="4.25" r="1.35" />
      <path d="M2.25 8h2.5M7.25 8h6.5" />
      <circle cx="6" cy="8" r="1.35" />
      <path d="M2.25 11.75h6.5M11.25 11.75h2.5" />
      <circle cx="10" cy="11.75" r="1.35" />
    </template>

    <template v-else-if="name === 'search'">
      <circle cx="7.25" cy="7.25" r="4.5" />
      <path d="m10.6 10.6 3.15 3.15" />
    </template>

    <template v-else-if="name === 'refresh'">
      <path d="M13.25 8a5.25 5.25 0 1 1-1.35-3.52" />
      <path d="M13.25 2.75v2.75H10.5" />
    </template>

    <template v-else-if="name === 'arrow-left'">
      <path d="M12.75 8H3.25M7 4.25 3.25 8 7 11.75" />
    </template>

    <template v-else-if="name === 'arrow-up'">
      <path d="M8 12.75V3.25M4.25 7 8 3.25 11.75 7" />
    </template>

    <template v-else-if="name === 'arrow-right'">
      <path d="M3.25 8h9.5M9 4.25 12.75 8 9 11.75" />
    </template>

    <template v-else-if="name === 'chevron-right'">
      <path d="M6 3.75 10.25 8 6 12.25" />
    </template>

    <template v-else-if="name === 'shield'">
      <path
        d="M8 1.75 13.25 3.7v4.15c0 3.05-2.1 5.45-5.25 6.4-3.15-.95-5.25-3.35-5.25-6.4V3.7L8 1.75Z"
      />
      <path d="m5.85 8.15 1.45 1.45 2.95-3.1" />
    </template>

    <template v-else-if="name === 'emblem'">
      <rect x="1.75" y="2.25" width="12.5" height="11.5" rx="2.5" />
      <path d="M1.75 5.5h12.5" />
      <path d="m5.35 8.2 1.8 1.55-1.8 1.55" />
      <path d="M8.6 11.25h2.4" />
    </template>

    <template v-else-if="name === 'x'">
      <path d="m4.25 4.25 7.5 7.5m0-7.5-7.5 7.5" />
    </template>

    <template v-else-if="name === 'play'">
      <path
        d="M4.75 3.25 12.5 8l-7.75 4.75V3.25Z"
        fill="currentColor"
        stroke="none"
      />
    </template>

    <template v-else-if="name === 'upload'">
      <path d="M8 10.5V2.75M5 5.75 8 2.75l3 3" />
      <path
        d="M2.5 10.25v1.75a1.5 1.5 0 0 0 1.5 1.5h8a1.5 1.5 0 0 0 1.5-1.5v-1.75"
      />
    </template>

    <template v-else-if="name === 'download'">
      <path d="M8 2.75v7.75M5 7.5l3 3 3-3" />
      <path
        d="M2.5 10.25v1.75a1.5 1.5 0 0 0 1.5 1.5h8a1.5 1.5 0 0 0 1.5-1.5v-1.75"
      />
    </template>

    <template v-else-if="name === 'external'">
      <path
        d="M9.75 2.5h3.75v3.75M13.5 2.5 7.75 8.25M12 9.25v2.75A1.5 1.5 0 0 1 10.5 13.5h-6.5A1.5 1.5 0 0 1 2.5 12v-6.5A1.5 1.5 0 0 1 4 4h2.75"
      />
    </template>

    <template v-else-if="name === 'globe'">
      <circle cx="8" cy="8" r="5.75" />
      <path d="M2.5 8h11" />
      <ellipse cx="8" cy="8" rx="2.55" ry="5.75" />
    </template>

    <template v-else-if="name === 'cpu'">
      <rect x="4.5" y="4.5" width="7" height="7" rx="1.25" />
      <path
        d="M6.5 2v2.5M9.5 2v2.5M6.5 11.5V14M9.5 11.5V14M2 6.5h2.5M2 9.5h2.5M11.5 6.5H14M11.5 9.5H14"
      />
    </template>

    <template v-else-if="name === 'key'">
      <circle cx="5.5" cy="8" r="2.75" />
      <path d="M8.25 8H14M11.75 8v2.25M13.5 8v1.5" />
    </template>

    <template v-else-if="name === 'inbox'">
      <path
        d="M2.25 9.25 3.6 3.7a1.5 1.5 0 0 1 1.46-1.15h5.88a1.5 1.5 0 0 1 1.46 1.15l1.35 5.55v2.75a1.5 1.5 0 0 1-1.5 1.5h-8.5a1.5 1.5 0 0 1-1.5-1.5V9.25Z"
      />
      <path d="M2.25 9.25h3.2l.85 1.5h3.4l.85-1.5h3.2" />
    </template>

    <template v-else-if="name === 'trace'">
      <circle cx="4" cy="4" r="1.5" />
      <circle cx="4" cy="12" r="1.5" />
      <circle cx="12" cy="8" r="1.5" />
      <path d="M4 5.5v5M5.5 4h2.25A2.25 2.25 0 0 1 10 6.25V8h.5" />
    </template>
  </svg>
</template>
