<script setup lang="ts">
import { cn } from '@/lib/utils'

defineOptions({ inheritAttrs: false })
</script>

<template>
  <label
    v-bind="$attrs"
    :class="cn('text-xs font-medium tracking-wide text-muted-foreground')"
  >
    <slot />
  </label>
</template>
