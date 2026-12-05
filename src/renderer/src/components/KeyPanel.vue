<script setup lang="ts">
import {
  Check,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  ShieldOff
} from 'lucide-vue-next'
import { computed, reactive, watch } from 'vue'
import type { KeyInfo, KeyOverride } from '@shared/types'
import { pushToast } from '@/composables/useToast'
import Badge from './ui/Badge.vue'
import Button from './ui/Button.vue'
import KeyCard from './KeyCard.vue'

const props = defineProps<{
  keys: KeyInfo[]
}>()

const emit = defineEmits<{
  (event: 'apply', overrides: KeyOverride[]): void
}>()

interface OverrideDraft {
  keyHex: string
  ivHex: string
}

const drafts = reactive<Record<string, OverrideDraft>>({})

watch(
  () => props.keys,
  (keys) => {
    for (const key of Object.keys(drafts)) {
      delete drafts[key]
    }
    for (const key of keys) {
      drafts[key.id] = { keyHex: '', ivHex: '' }
    }
  },
  { immediate: true }
)

const hasDraft = computed(() =>
  props.keys.some((key) => {
    const draft = drafts[key.id]
    return Boolean(draft?.keyHex.trim() || draft?.ivHex.trim())
  })
)

function apply(): void {
  const overrides: KeyOverride[] = []
  for (const key of props.keys) {
    const draft = drafts[key.id]
    if (!draft) {
      continue
    }
    const keyHex = draft.keyHex.trim()
    const ivHex = draft.ivHex.trim()
    if (keyHex || ivHex) {
      overrides.push({
        keyUri: key.uri,
        keyHex: keyHex || undefined,
        ivHex: ivHex || undefined
      })
    }
  }
  emit('apply', overrides)
}

function clear(): void {
  for (const key of props.keys) {
    drafts[key.id] = { keyHex: '', ivHex: '' }
  }
  emit('apply', [])
  pushToast('已清除手动覆盖', { variant: 'success' })
}
</script>

<template>
  <div class="space-y-3">
    <div
      class="flex flex-col gap-2 rounded-2xl border border-border/80 bg-card/80 p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between"
    >
      <div class="flex items-center gap-2">
        <div
          class="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary"
        >
          <KeyRound class="h-4 w-4" />
        </div>
        <div>
          <p class="text-xs font-semibold">密钥与 IV</p>
          <p class="mt-0.5 text-[10px] text-muted-foreground">
            Content Key 默认遮罩，只存在于当前进程内存。
          </p>
        </div>
      </div>
      <div class="flex items-center gap-2">
        <Badge :variant="keys.length > 0 ? 'success' : 'outline'">
          <ShieldCheck v-if="keys.length > 0" class="h-3 w-3" />
          <ShieldOff v-else class="h-3 w-3" />
          {{ keys.length > 0 ? `${keys.length} 个密钥声明` : '未加密' }}
        </Badge>
        <Button
          v-if="keys.length > 0"
          variant="outline"
          size="sm"
          :disabled="!hasDraft"
          @click="apply"
        >
          <Check class="h-3.5 w-3.5" />
          应用覆盖
        </Button>
        <Button
          v-if="keys.length > 0"
          variant="ghost"
          size="sm"
          @click="clear"
        >
          <RefreshCw class="h-3.5 w-3.5" />
          清除
        </Button>
      </div>
    </div>

    <div
      v-if="keys.length === 0"
      class="rounded-2xl border border-border/80 bg-card/70 p-8 text-center"
    >
      <ShieldOff class="mx-auto h-8 w-8 text-muted-foreground" />
      <p class="mt-3 text-sm font-medium">该清单没有 AES-128 密钥声明</p>
      <p class="mt-1 text-[11px] text-muted-foreground">
        切片将按明文下载；如果清单实际加密但缺少 EXT-X-KEY，请检查上游清单。
      </p>
    </div>

    <div v-else class="grid gap-3 xl:grid-cols-2">
      <KeyCard
        v-for="key in keys"
        :key="key.id"
        :item="key"
        :override-key="drafts[key.id]?.keyHex || ''"
        :override-iv="drafts[key.id]?.ivHex || ''"
        @update:override-key="drafts[key.id].keyHex = $event"
        @update:override-iv="drafts[key.id].ivHex = $event"
      />
    </div>

    <div class="rounded-xl border border-primary/10 bg-primary/5 px-3.5 py-2.5">
      <p class="text-[10px] leading-5 text-muted-foreground">
        手动覆盖只对当前解析会话生效，不会写入设置或历史。若 IV 覆盖已填写，
        该密钥下的切片会统一使用这个 IV；请确认上游方案确实如此。
      </p>
    </div>
  </div>
</template>
