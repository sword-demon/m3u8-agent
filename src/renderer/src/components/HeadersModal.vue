<script setup lang="ts">
import {
  Cookie,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  ShieldCheck,
  UserRound
} from 'lucide-vue-next'
import { reactive, ref, watch } from 'vue'
import type { HeaderInput } from '@shared/types'
import Button from './ui/Button.vue'
import Input from './ui/Input.vue'
import Label from './ui/Label.vue'
import Modal from './ui/Modal.vue'

const props = defineProps<{
  open: boolean
  headers: HeaderInput
}>()

const emit = defineEmits<{
  (event: 'update:open', value: boolean): void
  (event: 'save', headers: HeaderInput): void
}>()

const draft = reactive<HeaderInput>({
  referer: '',
  userAgent: '',
  cookie: '',
  authorization: ''
})
const showCookie = ref(false)
const showAuthorization = ref(false)

watch(
  () => props.open,
  (open) => {
    if (!open) {
      return
    }
    draft.referer = props.headers.referer || ''
    draft.userAgent = props.headers.userAgent || ''
    draft.cookie = props.headers.cookie || ''
    draft.authorization = props.headers.authorization || ''
    showCookie.value = false
    showAuthorization.value = false
  },
  { immediate: true }
)

function save(): void {
  emit('save', {
    referer: draft.referer?.trim() || undefined,
    userAgent: draft.userAgent?.trim() || undefined,
    cookie: draft.cookie?.trim() || undefined,
    authorization: draft.authorization?.trim() || undefined
  })
  emit('update:open', false)
}

function clear(): void {
  draft.referer = ''
  draft.userAgent = ''
  draft.cookie = ''
  draft.authorization = ''
}
</script>

<template>
  <Modal
    :open="open"
    title="请求上下文"
    description="这些字段会附加到清单、密钥和切片请求；只在当前进程内存中保留。"
    @update:open="$emit('update:open', $event)"
  >
    <div class="space-y-4">
      <div>
        <div class="flex items-center gap-1.5">
          <Link2 class="h-3.5 w-3.5 text-primary" />
          <Label>Referer</Label>
        </div>
        <Input
          v-model="draft.referer"
          class="mt-1.5 h-9 font-mono text-[11px]"
          placeholder="https://example.com/"
          spellcheck="false"
        />
      </div>

      <div>
        <div class="flex items-center gap-1.5">
          <UserRound class="h-3.5 w-3.5 text-primary" />
          <Label>User-Agent</Label>
        </div>
        <Input
          v-model="draft.userAgent"
          class="mt-1.5 h-9 font-mono text-[11px]"
          placeholder="Mozilla/5.0 …"
          spellcheck="false"
        />
      </div>

      <div>
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-1.5">
            <Cookie class="h-3.5 w-3.5 text-primary" />
            <Label>Cookie</Label>
          </div>
          <button
            class="text-muted-foreground transition hover:text-foreground"
            @click="showCookie = !showCookie"
          >
            <EyeOff v-if="showCookie" class="h-3.5 w-3.5" />
            <Eye v-else class="h-3.5 w-3.5" />
          </button>
        </div>
        <Input
          v-model="draft.cookie"
          class="mt-1.5 h-9 font-mono text-[11px]"
          :type="showCookie ? 'text' : 'password'"
          placeholder="name=value; name2=value2"
          spellcheck="false"
        />
      </div>

      <div>
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-1.5">
            <KeyRound class="h-3.5 w-3.5 text-primary" />
            <Label>Authorization</Label>
          </div>
          <button
            class="text-muted-foreground transition hover:text-foreground"
            @click="showAuthorization = !showAuthorization"
          >
            <EyeOff v-if="showAuthorization" class="h-3.5 w-3.5" />
            <Eye v-else class="h-3.5 w-3.5" />
          </button>
        </div>
        <Input
          v-model="draft.authorization"
          class="mt-1.5 h-9 font-mono text-[11px]"
          :type="showAuthorization ? 'text' : 'password'"
          placeholder="Bearer …"
          spellcheck="false"
        />
      </div>

      <div class="rounded-xl border border-primary/10 bg-primary/5 p-3">
        <div class="flex items-start gap-2">
          <ShieldCheck class="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
          <p class="text-[10px] leading-5 text-muted-foreground">
            不读取浏览器 Cookie，也不做代理池。应用关闭后这些值不会保留；
            预览和下载共用同一套请求上下文。
          </p>
        </div>
      </div>

      <div class="flex items-center justify-between border-t border-border/70 pt-4">
        <Button variant="ghost" size="sm" @click="clear">清空</Button>
        <div class="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            @click="$emit('update:open', false)"
          >
            取消
          </Button>
          <Button size="sm" @click="save">应用请求头</Button>
        </div>
      </div>
    </div>
  </Modal>
</template>
