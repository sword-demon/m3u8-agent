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
  yuanbaoCookie: string
  saving: boolean
}>()

const emit = defineEmits<{
  (event: 'update:open', value: boolean): void
  (event: 'save', headers: HeaderInput, yuanbaoCookie: string): void
}>()

const draft = reactive<HeaderInput>({
  referer: '',
  userAgent: '',
  cookie: '',
  authorization: ''
})
const showCookie = ref(false)
const showAuthorization = ref(false)
const yuanbaoCookieDraft = ref('')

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
    yuanbaoCookieDraft.value = props.yuanbaoCookie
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
  }, yuanbaoCookieDraft.value.trim())
}

function clear(): void {
  draft.referer = ''
  draft.userAgent = ''
  draft.cookie = ''
  draft.authorization = ''
  yuanbaoCookieDraft.value = ''
}
</script>

<template>
  <Modal
    :open="open"
    title="请求上下文"
    description="请求头只在当前进程内存中保留。前四项用于 HLS，元宝 Cookie 用于解析视频号链接。"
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

      <div>
        <Label for="yuanbao-cookie">元宝 Cookie</Label>
        <Input
          id="yuanbao-cookie"
          v-model="yuanbaoCookieDraft"
          class="mt-1.5 h-9 font-mono text-[11px]"
          type="password"
          autocomplete="off"
          spellcheck="false"
          aria-describedby="yuanbao-cookie-help"
        />
        <p id="yuanbao-cookie-help" class="mt-1.5 text-xs text-muted-foreground">
          登录腾讯元宝网页端后，在浏览器的网络面板中复制发往 yuanbao.tencent.com 的 Cookie 请求头。
        </p>
      </div>

      <div class="rounded-xl border border-primary/10 bg-primary/5 p-3">
        <div class="flex items-start gap-2">
          <ShieldCheck class="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
          <p class="text-[10px] leading-5 text-muted-foreground">
            不读取浏览器 Cookie，也不做代理池。应用关闭后这些值不会保留；
            元宝 Cookie 仅发送给腾讯元宝。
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
          <Button size="sm" :disabled="saving" @click="save">应用请求头</Button>
        </div>
      </div>
    </div>
  </Modal>
</template>
