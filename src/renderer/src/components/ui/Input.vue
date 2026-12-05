<script setup lang="ts">
import { cn } from '@/lib/utils'

defineOptions({ inheritAttrs: false })

const props = defineProps<{
  modelValue?: string | number
}>()

const emit = defineEmits<{
  (event: 'update:modelValue', value: string): void
}>()
</script>

<template>
  <input
    v-bind="$attrs"
    :value="props.modelValue"
    @input="
      emit(
        'update:modelValue',
        ($event.target as HTMLInputElement).value
      )
    "
    :class="
      cn(
        'flex h-10 w-full rounded-lg border border-input bg-background/70 px-3 py-2 text-sm shadow-sm outline-none transition placeholder:text-muted-foreground/70 focus-visible:border-primary/60 focus-visible:ring-2 focus-visible:ring-primary/15 disabled:cursor-not-allowed disabled:opacity-50'
      )
    "
  />
</template>
