<script setup lang="ts">
import { TabsTrigger } from 'reka-ui'
import { cn } from '@/lib/utils'

defineProps<{
  value: string
}>()
</script>

<template>
  <TabsTrigger
    :value="value"
    :class="
      cn(
        'inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-medium text-muted-foreground transition-all hover:text-foreground data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm'
      )
    "
  >
    <slot />
  </TabsTrigger>
</template>
