<script setup lang="ts">
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  LockKeyhole,
  ShieldAlert
} from 'lucide-vue-next'
import { computed, ref } from 'vue'
import type { KeyInfo } from '@shared/types'
import { copyText } from '@/lib/clipboard'
import { scopeLabel } from '@/lib/format'
import Badge from './ui/Badge.vue'
import Button from './ui/Button.vue'
import Input from './ui/Input.vue'
import Label from './ui/Label.vue'

const props = defineProps<{
  item: KeyInfo
  overrideKey: string
  overrideIv: string
}>()

defineEmits<{
  (event: 'update:overrideKey', value: string): void
  (event: 'update:overrideIv', value: string): void
}>()

const revealed = ref(false)
const keyDisplay = computed(() => {
  if (!props.item.keyHex) {
    return props.item.error || '未获取到密钥'
  }
  return revealed.value ? props.item.keyHex : '••••••••••••••••••••••••••••••••'
})
</script>

<template>
  <article class="rounded-2xl border border-border/80 bg-card/80 p-4 shadow-sm">
    <div class="flex flex-wrap items-start justify-between gap-2">
      <div class="flex items-center gap-2">
        <div
          class="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary"
        >
          <KeyRound class="h-4 w-4" />
        </div>
        <div>
          <p class="text-xs font-semibold">
            {{ scopeLabel(item.scope) }} · {{ item.method }}
          </p>
          <p class="mt-0.5 text-[10px] text-muted-foreground">
            {{ item.segmentCount }} 个切片 · {{ item.keyFormat }}
          </p>
        </div>
      </div>
      <div class="flex flex-wrap gap-1">
        <Badge v-if="item.overridden" variant="success">
          <Check class="h-3 w-3" />
          手动覆盖
        </Badge>
        <Badge v-if="item.error" variant="destructive">
          <ShieldAlert class="h-3 w-3" />
          获取失败
        </Badge>
        <Badge variant="outline">AES-128</Badge>
      </div>
    </div>

    <div class="mt-4 space-y-3">
      <div>
        <div class="flex items-center justify-between">
          <Label>Key URI</Label>
          <button
            class="text-muted-foreground transition hover:text-foreground"
            title="复制 Key URI"
            @click="copyText(item.uri, 'Key URI 已复制')"
          >
            <Copy class="h-3.5 w-3.5" />
          </button>
        </div>
        <p class="mt-1 break-all rounded-lg bg-secondary/45 px-2.5 py-2 font-mono text-[10px] leading-4">
          {{ item.uri }}
        </p>
      </div>

      <div class="rounded-xl border border-border/65 bg-background/45 p-3">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-1.5">
            <LockKeyhole class="h-3.5 w-3.5 text-primary" />
            <span class="text-[10px] font-medium">Content Key</span>
          </div>
          <div class="flex items-center gap-1">
            <Button
              v-if="item.keyHex"
              variant="ghost"
              size="icon"
              class="h-7 w-7"
              :aria-label="revealed ? '隐藏密钥' : '显示密钥'"
              @click="revealed = !revealed"
            >
              <EyeOff v-if="revealed" class="h-3.5 w-3.5" />
              <Eye v-else class="h-3.5 w-3.5" />
            </Button>
            <Button
              v-if="item.keyHex"
              variant="ghost"
              size="icon"
              class="h-7 w-7"
              aria-label="复制密钥"
              @click="copyText(item.keyHex, 'Content Key 已复制')"
            >
              <Copy class="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
        <p
          class="mt-2 break-all font-mono text-[10px] leading-4"
          :class="item.error ? 'text-destructive' : 'text-foreground'"
        >
          {{ keyDisplay }}
        </p>
        <div
          v-if="item.keyBase64"
          class="mt-2 flex items-center justify-between gap-2 border-t border-border/50 pt-2"
        >
          <span class="text-[10px] text-muted-foreground">Base64</span>
          <span class="min-w-0 truncate font-mono text-[10px]">
            {{ revealed ? item.keyBase64 : '••••••••••••••••' }}
          </span>
        </div>
      </div>

      <div class="grid gap-2 sm:grid-cols-2">
        <div class="rounded-lg border border-border/60 px-2.5 py-2">
          <p class="text-[10px] text-muted-foreground">IV 来源</p>
          <p class="mt-1 font-mono text-[10px]">
            {{ item.ivSource === 'explicit' ? 'explicit' : 'derived' }}
          </p>
        </div>
        <div class="rounded-lg border border-border/60 px-2.5 py-2">
          <p class="text-[10px] text-muted-foreground">Manifest IV</p>
          <p class="mt-1 truncate font-mono text-[10px]" :title="item.explicitIvHex">
            {{ item.explicitIvHex || '按 Media Sequence 推导' }}
          </p>
        </div>
      </div>

      <div class="rounded-xl border border-dashed border-border/80 p-3">
        <p class="text-[10px] font-medium text-muted-foreground">
          手动覆盖（只作用于当前会话）
        </p>
        <div class="mt-2 grid gap-2 sm:grid-cols-2">
          <div>
            <Label for="key-hex">Key Hex</Label>
            <Input
              id="key-hex"
              :model-value="overrideKey"
              class="mt-1 h-8 font-mono text-[10px]"
              placeholder="32 位十六进制"
              @update:model-value="$emit('update:overrideKey', $event)"
            />
          </div>
          <div>
            <Label for="key-iv">IV Hex</Label>
            <Input
              id="key-iv"
              :model-value="overrideIv"
              class="mt-1 h-8 font-mono text-[10px]"
              placeholder="可选，1–32 位十六进制"
              @update:model-value="$emit('update:overrideIv', $event)"
            />
          </div>
        </div>
      </div>
    </div>
  </article>
</template>
