<script setup lang="ts">
import { TabsList } from 'reka-ui'

defineOptions({ inheritAttrs: false })
</script>

<template>
  <TabsList
    v-bind="$attrs"
    class="inline-flex h-10 items-center gap-1 rounded-xl border border-border/80 bg-card/70 p-1 shadow-sm"
  >
    <slot />
  </TabsList>
</template>
