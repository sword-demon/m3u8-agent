<script setup lang="ts">
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/utils'

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium tracking-wide',
  {
    variants: {
      variant: {
        default: 'border-transparent bg-primary/12 text-primary',
        secondary: 'border-transparent bg-secondary text-secondary-foreground',
        outline: 'border-border text-muted-foreground',
        success: 'border-transparent bg-success/12 text-success',
        warning: 'border-transparent bg-amber-500/12 text-amber-600 dark:text-amber-400',
        destructive: 'border-transparent bg-destructive/12 text-destructive'
      }
    },
    defaultVariants: {
      variant: 'default'
    }
  }
)

type BadgeVariants = VariantProps<typeof badgeVariants>

withDefaults(
  defineProps<{
    variant?: BadgeVariants['variant']
  }>(),
  {
    variant: 'default'
  }
)
</script>

<template>
  <span :class="cn(badgeVariants({ variant }))">
    <slot />
  </span>
</template>
