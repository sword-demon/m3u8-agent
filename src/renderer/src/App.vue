<script setup lang="ts">
import {
  ListVideo,
  Loader2,
  MonitorPlay,
  RotateCw,
  ShieldCheck
} from 'lucide-vue-next'
import {
  computed,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  watch
} from 'vue'
import type {
  AppSettings,
  DownloadEvent,
  DownloadSegmentState,
  DownloadSnapshot,
  FfmpegStatus,
  HeaderInput,
  InspectResult,
  KeyOverride,
  TranscodeMode
} from '@shared/types'
import { idleDownloadSnapshot } from '@shared/types'
import AppHeader from '@/components/AppHeader.vue'
import DownloadBar from '@/components/DownloadBar.vue'
import EmptyState from '@/components/EmptyState.vue'
import HeadersModal from '@/components/HeadersModal.vue'
import KeyPanel from '@/components/KeyPanel.vue'
import PreviewPane from '@/components/PreviewPane.vue'
import SegmentTable from '@/components/SegmentTable.vue'
import SettingsModal from '@/components/SettingsModal.vue'
import SummaryStrip from '@/components/SummaryStrip.vue'
import ToastStack from '@/components/ToastStack.vue'
import TabsContent from '@/components/ui/TabsContent.vue'
import TabsList from '@/components/ui/TabsList.vue'
import TabsRoot from '@/components/ui/TabsRoot.vue'
import TabsTrigger from '@/components/ui/TabsTrigger.vue'
import UrlComposer from '@/components/UrlComposer.vue'
import { pushToast } from '@/composables/useToast'

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  networkMode: 'system',
  concurrency: 8,
  outputDir: '',
  listDensity: 'comfortable'
}

const version = ref('')
const settings = ref<AppSettings>({ ...DEFAULT_SETTINGS })
const ffmpeg = ref<FfmpegStatus | null>(null)
const url = ref('')
const inspecting = ref(false)
const switching = ref(false)
const result = ref<InspectResult | null>(null)
const activeTab = ref('preview')
const showHeaders = ref(false)
const showSettings = ref(false)
const localMediaUrl = ref<string | undefined>()
const previewReloadKey = ref(0)
const download = ref<DownloadSnapshot>(idleDownloadSnapshot())
const segmentProgress = reactive<Record<number, DownloadSegmentState>>({})
const headers = reactive<HeaderInput>({
  referer: '',
  userAgent: '',
  cookie: '',
  authorization: ''
})

let removeDownloadListener: (() => void) | null = null
let systemThemeQuery: MediaQueryList | null = null
const notifiedJobs = new Set<string>()

const headerCount = computed(
  () =>
    [headers.referer, headers.userAgent, headers.cookie, headers.authorization]
      .filter(Boolean).length
)

onMounted(async () => {
  systemThemeQuery = window.matchMedia('(prefers-color-scheme: dark)')
  systemThemeQuery.addEventListener('change', applyTheme)

  removeDownloadListener = window.api.onDownloadEvent(handleDownloadEvent)
  try {
    const [appVersion, persisted, ffmpegStatus, snapshot] = await Promise.all([
      window.api.getVersion(),
      window.api.getSettings(),
      window.api.getFfmpegStatus(),
      window.api.getDownloadSnapshot()
    ])
    version.value = appVersion
    settings.value = persisted
    ffmpeg.value = ffmpegStatus
    download.value = snapshot
    applyTheme()
  } catch (error) {
    pushToast('应用初始化失败', {
      description: cleanError(error),
      variant: 'destructive'
    })
  }
})

onBeforeUnmount(() => {
  removeDownloadListener?.()
  systemThemeQuery?.removeEventListener('change', applyTheme)
})

watch(
  () => settings.value.theme,
  () => applyTheme()
)

async function inspect(): Promise<void> {
  const value = url.value.trim()
  if (!value) {
    pushToast('请输入 m3u8 链接')
    return
  }
  if (inspecting.value) {
    return
  }

  inspecting.value = true
  try {
    clearSegmentProgress()
    localMediaUrl.value = undefined
    const summary = await window.api.inspect({
      url: value,
      headers: { ...headers },
      networkMode: settings.value.networkMode
    })
    result.value = summary
    activeTab.value = 'preview'
    download.value = idleDownloadSnapshot()
    previewReloadKey.value += 1
    if (summary.warnings.length > 0) {
      pushToast('清单已解析，但有提示', {
        description: summary.warnings.join('；')
      })
    } else {
      pushToast('清单解析完成', {
        description: `${summary.segmentCount} 个视频切片 · ${
          summary.encrypted ? 'AES-128' : '未加密'
        }`,
        variant: 'success'
      })
    }
  } catch (error) {
    pushToast('解析失败', {
      description: cleanError(error),
      variant: 'destructive'
    })
  } finally {
    inspecting.value = false
  }
}

async function changeVariant(variantId: string): Promise<void> {
  if (!result.value || switching.value) {
    return
  }
  switching.value = true
  try {
    const summary = await window.api.selectMedia({
      sessionId: result.value.sessionId,
      variantId,
      audioId: result.value.selectedAudioId ?? undefined
    })
    result.value = summary
    clearSegmentProgress()
    download.value = idleDownloadSnapshot()
    pushToast('Variant 已切换', {
      description: '切片列表与下载选择已更新',
      variant: 'success'
    })
  } catch (error) {
    pushToast('切换 Variant 失败', {
      description: cleanError(error),
      variant: 'destructive'
    })
  } finally {
    switching.value = false
  }
}

async function changeAudio(audioId: string): Promise<void> {
  if (!result.value || switching.value) {
    return
  }
  switching.value = true
  try {
    const summary = await window.api.selectMedia({
      sessionId: result.value.sessionId,
      variantId: result.value.selectedVariantId ?? undefined,
      audioId
    })
    result.value = summary
    clearSegmentProgress()
    download.value = idleDownloadSnapshot()
    pushToast('音频轨已切换', {
      description: '下载将合并新的音频 rendition',
      variant: 'success'
    })
  } catch (error) {
    pushToast('切换音频失败', {
      description: cleanError(error),
      variant: 'destructive'
    })
  } finally {
    switching.value = false
  }
}

async function applyKeyOverrides(overrides: KeyOverride[]): Promise<void> {
  if (!result.value || switching.value) {
    return
  }
  switching.value = true
  try {
    const summary = await window.api.setKeyOverrides({
      sessionId: result.value.sessionId,
      overrides
    })
    result.value = summary
    previewReloadKey.value += 1
    pushToast(
      overrides.length > 0 ? '密钥覆盖已应用' : '密钥覆盖已清除',
      {
        description: '预览与后续下载将使用当前覆盖值',
        variant: 'success'
      }
    )
  } catch (error) {
    pushToast('应用密钥覆盖失败', {
      description: cleanError(error),
      variant: 'destructive'
    })
  } finally {
    switching.value = false
  }
}

function saveHeaders(next: HeaderInput): void {
  headers.referer = next.referer || ''
  headers.userAgent = next.userAgent || ''
  headers.cookie = next.cookie || ''
  headers.authorization = next.authorization || ''
  pushToast('请求头已更新', {
    description: result.value ? '正在用新请求上下文重新解析' : '下次解析时生效',
    variant: 'success'
  })
  if (result.value && url.value.trim()) {
    void inspect()
  }
}

async function saveSettings(patch: Partial<AppSettings>): Promise<void> {
  try {
    const previousNetworkMode = settings.value.networkMode
    settings.value = await window.api.updateSettings(patch)
    applyTheme()
    if (
      result.value &&
      patch.networkMode &&
      patch.networkMode !== previousNetworkMode &&
      url.value.trim()
    ) {
      void inspect()
    }
    pushToast('设置已保存', { variant: 'success' })
  } catch (error) {
    pushToast('设置保存失败', {
      description: cleanError(error),
      variant: 'destructive'
    })
  }
}

async function resetSettings(): Promise<void> {
  await saveSettings({
    theme: 'system',
    networkMode: 'system',
    concurrency: 8,
    outputDir: '',
    listDensity: 'comfortable'
  })
  showSettings.value = false
}

async function startDownload(payload: {
  outputPath: string
  concurrency: number
  transcodeMode: TranscodeMode
}): Promise<void> {
  if (!result.value) {
    return
  }
  clearSegmentProgress()
  try {
    const snapshot = await window.api.startDownload({
      sessionId: result.value.sessionId,
      outputPath: payload.outputPath,
      concurrency: payload.concurrency,
      transcodeMode: payload.transcodeMode
    })
    download.value = snapshot
    settings.value = await window.api.updateSettings({
      concurrency: payload.concurrency
    })
  } catch (error) {
    pushToast('无法开始下载', {
      description: cleanError(error),
      variant: 'destructive'
    })
  }
}

async function pauseDownload(): Promise<void> {
  download.value = await window.api.pauseDownload()
}

async function resumeDownload(): Promise<void> {
  download.value = await window.api.resumeDownload()
}

async function cancelDownload(): Promise<void> {
  download.value = await window.api.cancelDownload()
  clearSegmentProgress()
}

async function retryDownload(): Promise<void> {
  download.value = await window.api.retryDownload()
}

async function openOutput(): Promise<void> {
  if (!download.value.outputPath) {
    return
  }
  await window.api.openPath(download.value.outputPath)
}

async function revealOutput(): Promise<void> {
  if (!download.value.outputPath) {
    return
  }
  await window.api.revealPath(download.value.outputPath)
}

async function playLocal(): Promise<void> {
  if (!download.value.outputPath) {
    return
  }
  try {
    localMediaUrl.value = await window.api.getLocalMediaUrl(
      download.value.outputPath
    )
    activeTab.value = 'preview'
    previewReloadKey.value += 1
    pushToast('已切换到本地 MP4', {
      description: '预览不再请求远端切片',
      variant: 'success'
    })
  } catch (error) {
    pushToast('无法播放本地文件', {
      description: cleanError(error),
      variant: 'destructive'
    })
  }
}

function handleDownloadEvent(event: DownloadEvent): void {
  if (event.type === 'snapshot') {
    download.value = event.snapshot
    if (
      event.snapshot.status === 'completed' &&
      event.snapshot.jobId &&
      !notifiedJobs.has(event.snapshot.jobId)
    ) {
      notifiedJobs.add(event.snapshot.jobId)
      pushToast('导出完成', {
        description: event.snapshot.outputPath,
        variant: 'success'
      })
    }
    if (
      event.snapshot.status === 'failed' &&
      event.snapshot.jobId &&
      !notifiedJobs.has(`failed:${event.snapshot.jobId}`)
    ) {
      notifiedJobs.add(`failed:${event.snapshot.jobId}`)
      pushToast('下载失败', {
        description: event.snapshot.error,
        variant: 'destructive'
      })
    }
    return
  }

  if (event.segment.scope === 'video') {
    segmentProgress[event.segment.index] = event.segment
  }
}

function clearSegmentProgress(): void {
  for (const key of Object.keys(segmentProgress)) {
    delete segmentProgress[Number(key)]
  }
}

function applyTheme(): void {
  const dark =
    settings.value.theme === 'dark' ||
    (settings.value.theme === 'system' &&
      Boolean(systemThemeQuery?.matches))
  document.documentElement.classList.toggle('dark', dark)
}

function cleanError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message
    .replace(/^Error invoking remote method '[^']+':\s*/, '')
    .replace(/^Error:\s*/, '')
}

</script>

<template>
  <div class="relative flex h-full w-full min-w-0 flex-col overflow-hidden bg-background">
    <div class="pointer-events-none absolute inset-0 overflow-hidden">
      <div
        class="absolute -left-40 -top-48 h-[520px] w-[720px] rounded-full bg-primary/[0.045] blur-3xl"
      />
      <div
        class="absolute -right-48 top-20 h-[480px] w-[640px] rounded-full bg-sky-500/[0.035] blur-3xl"
      />
    </div>

    <AppHeader
      :version="version"
      :ffmpeg="ffmpeg"
      @open-settings="showSettings = true"
    />

    <div class="relative flex min-h-0 w-full min-w-0 flex-1 flex-col">
      <div class="mx-auto w-full max-w-[1400px] px-6 pt-5">
        <UrlComposer
          v-model="url"
          :loading="inspecting"
          :header-count="headerCount"
          @inspect="inspect"
          @open-headers="showHeaders = true"
        />
      </div>

      <div
        v-if="!result"
        class="mx-auto flex min-h-0 w-full max-w-[1400px] flex-1 px-6 pb-6"
      >
        <EmptyState />
      </div>

      <template v-else>
        <div class="mx-auto min-h-0 w-full max-w-[1400px] flex-1 overflow-y-auto overflow-x-hidden px-6 pb-6">
          <SummaryStrip :result="result" />

          <TabsRoot v-model="activeTab" class="mt-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <TabsList>
                <TabsTrigger value="preview">
                  <MonitorPlay class="h-3.5 w-3.5" />
                  预览
                </TabsTrigger>
                <TabsTrigger value="segments">
                  <ListVideo class="h-3.5 w-3.5" />
                  切片
                  <span class="text-[9px] text-muted-foreground">
                    {{ result.segmentCount }}
                  </span>
                </TabsTrigger>
                <TabsTrigger value="keys">
                  <ShieldCheck class="h-3.5 w-3.5" />
                  密钥与请求
                </TabsTrigger>
              </TabsList>
              <div
                v-if="switching"
                class="flex items-center gap-1.5 text-[10px] text-muted-foreground"
              >
                <Loader2 class="h-3 w-3 animate-spin text-primary" />
                正在更新会话…
              </div>
              <div
                v-else
                class="flex items-center gap-1.5 text-[10px] text-muted-foreground"
              >
                <RotateCw class="h-3 w-3" />
                解析会话仅保留在内存
              </div>
            </div>

            <TabsContent value="preview">
              <PreviewPane
                :result="result"
                :local-media-url="localMediaUrl"
                :reload-key="previewReloadKey"
              />
            </TabsContent>

            <TabsContent value="segments">
              <SegmentTable
                :segments="result.segments"
                :progress="segmentProgress"
                :density="settings.listDensity"
              />
            </TabsContent>

            <TabsContent value="keys">
              <KeyPanel :keys="result.keys" @apply="applyKeyOverrides" />
            </TabsContent>
          </TabsRoot>
        </div>

        <DownloadBar
          :result="result"
          :settings="settings"
          :ffmpeg="ffmpeg"
          :snapshot="download"
          @update:variant-id="changeVariant"
          @update:audio-id="changeAudio"
          @start="startDownload"
          @pause="pauseDownload"
          @resume="resumeDownload"
          @cancel="cancelDownload"
          @retry="retryDownload"
          @open="openOutput"
          @reveal="revealOutput"
          @play-local="playLocal"
          @open-settings="showSettings = true"
        />
      </template>
    </div>

    <HeadersModal
      v-model:open="showHeaders"
      :headers="headers"
      @save="saveHeaders"
    />
    <SettingsModal
      v-model:open="showSettings"
      :settings="settings"
      :ffmpeg="ffmpeg"
      @save="saveSettings"
      @reset="resetSettings"
    />
    <ToastStack />
  </div>
</template>
