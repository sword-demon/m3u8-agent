<script setup lang="ts">
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-vue-next'
import { useToast } from '@/composables/useToast'

const { toasts, dismissToast } = useToast()
</script>

<template>
  <div
    class="pointer-events-none fixed bottom-5 right-5 z-[80] flex w-[min(92vw,360px)] flex-col gap-2"
  >
    <TransitionGroup
      enter-active-class="transition duration-200 ease-out"
      enter-from-class="translate-y-2 opacity-0"
      leave-active-class="transition duration-150 ease-in"
      leave-to-class="translate-x-2 opacity-0"
    >
      <div
        v-for="toast in toasts"
        :key="toast.id"
        class="pointer-events-auto flex gap-3 rounded-xl border bg-card/95 p-3.5 shadow-xl backdrop-blur"
        :class="{
          'border-success/30': toast.variant === 'success',
          'border-destructive/30': toast.variant === 'destructive',
          'border-border': toast.variant === 'default'
        }"
      >
        <CheckCircle2
          v-if="toast.variant === 'success'"
          class="mt-0.5 h-4 w-4 shrink-0 text-success"
        />
        <AlertTriangle
          v-else-if="toast.variant === 'destructive'"
          class="mt-0.5 h-4 w-4 shrink-0 text-destructive"
        />
        <Info
          v-else
          class="mt-0.5 h-4 w-4 shrink-0 text-primary"
        />
        <div class="min-w-0 flex-1">
          <p class="text-xs font-semibold">{{ toast.title }}</p>
          <p
            v-if="toast.description"
            class="mt-1 text-[11px] leading-4 text-muted-foreground"
          >
            {{ toast.description }}
          </p>
        </div>
        <button
          class="mt-0.5 text-muted-foreground transition hover:text-foreground"
          @click="dismissToast(toast.id)"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </div>
    </TransitionGroup>
  </div>
</template>
