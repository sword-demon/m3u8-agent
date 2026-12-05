<script setup lang="ts">
import { TabsContent } from 'reka-ui'

defineProps<{
  value: string
}>()
</script>

<template>
  <TabsContent :value="value" class="mt-4 outline-none">
    <slot />
  </TabsContent>
</template>
