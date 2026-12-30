<script setup lang="ts">
import {
  ClipboardPaste,
  Headphones,
  Loader2,
  Search,
  Sparkles
} from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import { parseChannelsShare, type ChannelsResolver } from '@shared/channels'
import { isTwitterStatusUrl, type TwitterResolver } from '@shared/twitter'
import { pushToast } from '@/composables/useToast'
import Badge from './ui/Badge.vue'
import Button from './ui/Button.vue'

const props = defineProps<{
  modelValue: string
  loading: boolean
  headerCount: number
}>()

const emit = defineEmits<{
  (event: 'update:modelValue', value: string): void
  (event: 'inspect', resolver: ChannelsResolver | TwitterResolver): void
  (event: 'open-headers'): void
}>()

const inputRef = ref<HTMLInputElement | null>(null)
const resolver = ref<ChannelsResolver | TwitterResolver>('yuanbao')
const isChannelsShare = computed(() => Boolean(parseChannelsShare(props.modelValue)))
const isTwitterLink = computed(() => isTwitterStatusUrl(props.modelValue))
const isThirdPartyTwitter = computed(() => resolver.value === 'fxtwitter')

watch(() => props.modelValue, () => {
  if (isTwitterStatusUrl(props.modelValue)) {
    resolver.value = 'syndication'
  } else if (parseChannelsShare(props.modelValue)) {
    resolver.value = 'mtotech'
  } else {
    resolver.value = 'yuanbao'
  }
}, { immediate: true })

async function pasteFromClipboard(): Promise<void> {
  try {
    const value = await navigator.clipboard.readText()
    if (value.trim()) {
      emit('update:modelValue', value.trim())
      inputRef.value?.focus()
    }
  } catch {
    pushToast('无法读取剪贴板', {
      description:
        window.api.platform === 'darwin'
          ? '请使用 ⌘V 手动粘贴'
          : '请使用 Ctrl+V 手动粘贴',
      variant: 'destructive'
    })
  }
}
</script>

<template>
  <section
    class="relative w-full min-w-0 overflow-hidden rounded-2xl border border-border/80 bg-card/80 p-3.5 shadow-sm backdrop-blur"
  >
    <div
      class="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent"
    />
    <div class="flex flex-col gap-3 lg:flex-row lg:items-center">
      <div
        class="group flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-border/70 bg-background/65 px-3 transition focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-primary/10"
      >
        <Search class="h-4 w-4 shrink-0 text-muted-foreground" />
        <input
          ref="inputRef"
          :value="props.modelValue"
          class="h-11 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground/65"
          placeholder="粘贴 m3u8、X/Twitter、微信视频号或抖音分享链接"
          spellcheck="false"
          autocomplete="off"
          @input="
            emit(
              'update:modelValue',
              ($event.target as HTMLInputElement).value
            )
          "
          @keydown.enter.prevent="emit('inspect', resolver)"
        />
        <button
          class="rounded-md p-1.5 text-muted-foreground transition hover:bg-secondary hover:text-foreground"
          title="从剪贴板粘贴"
          @click="pasteFromClipboard"
        >
          <ClipboardPaste class="h-3.5 w-3.5" />
        </button>
      </div>

      <div class="flex items-center gap-2">
        <Button
          variant="outline"
          class="h-11 shrink-0 rounded-xl"
          @click="emit('open-headers')"
        >
          <Headphones class="h-4 w-4" />
          请求头
          <Badge v-if="headerCount > 0" variant="default" class="ml-0.5">
            {{ headerCount }}
          </Badge>
        </Button>
        <Button
          class="h-11 min-w-[116px] rounded-xl"
          :disabled="props.loading || !props.modelValue.trim()"
          @click="emit('inspect', resolver)"
        >
          <Loader2 v-if="props.loading" class="h-4 w-4 animate-spin" />
          <Sparkles v-else class="h-4 w-4" />
          {{ props.loading ? '解析中' : '解析链接' }}
        </Button>
      </div>
    </div>

    <div v-if="isChannelsShare" class="mt-3 flex flex-wrap items-center gap-2 px-1 text-xs">
      <label for="channels-resolver" class="font-medium">视频号解析方式</label>
      <select
        id="channels-resolver"
        v-model="resolver"
        :disabled="loading"
        :aria-describedby="resolver === 'mtotech' ? 'channels-resolver-help' : undefined"
        class="h-8 rounded-lg border border-input bg-background px-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
      >
        <option value="yuanbao">元宝</option>
        <option value="mtotech">免元宝（第三方）</option>
      </select>
      <p v-if="resolver === 'mtotech'" id="channels-resolver-help" class="text-muted-foreground">
        提交或重试时会将分享链接发送给 v.mtotech.com。该服务可能记录链接。
      </p>
    </div>

    <div v-if="isTwitterLink" class="mt-3 flex flex-wrap items-center gap-2 px-1 text-xs">
      <label for="twitter-resolver" class="font-medium">推文解析方式</label>
      <select
        id="twitter-resolver"
        v-model="resolver"
        :disabled="loading"
        :aria-describedby="isThirdPartyTwitter ? 'twitter-resolver-help' : undefined"
        class="h-8 rounded-lg border border-input bg-background px-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
      >
        <option value="syndication">X 官方接口</option>
        <option value="fxtwitter">FxTwitter（第三方）</option>
      </select>
      <p v-if="isThirdPartyTwitter" id="twitter-resolver-help" class="text-muted-foreground">
        提交或重试时会将推文 ID 发送给 api.fxtwitter.com。该服务可能记录请求。
      </p>
    </div>

    <div class="mt-2.5 flex flex-wrap items-center gap-1.5 px-1">
      <Badge variant="outline">VOD</Badge>
      <Badge variant="outline">AES-128</Badge>
      <Badge variant="outline">TS / fMP4</Badge>
      <Badge variant="outline">多 Key</Badge>
      <Badge variant="outline">X 推文 MP4</Badge>
      <Badge variant="outline">抖音 MP4</Badge>
      <span class="ml-auto hidden text-[10px] text-muted-foreground sm:inline">
        请求头与密钥仅保留在本次运行中
      </span>
    </div>
  </section>
</template>
