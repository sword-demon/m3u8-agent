<script setup lang="ts">
import { TabsRoot } from 'reka-ui'

defineOptions({ inheritAttrs: false })
</script>

<template>
  <TabsRoot v-bind="$attrs">
    <slot />
  </TabsRoot>
</template>
