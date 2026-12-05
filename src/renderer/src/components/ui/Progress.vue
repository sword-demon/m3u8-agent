<script setup lang="ts">
import { ProgressIndicator, ProgressRoot } from 'reka-ui'
import { cn } from '@/lib/utils'

defineProps<{
  modelValue: number
}>()
</script>

<template>
  <ProgressRoot
    :model-value="modelValue"
    class="relative h-2 w-full overflow-hidden rounded-full bg-secondary"
  >
    <ProgressIndicator
      class="h-full w-full flex-1 rounded-full bg-primary transition-transform duration-300 ease-out"
      :style="{ transform: `translateX(-${100 - modelValue}%)` }"
    />
  </ProgressRoot>
</template>
