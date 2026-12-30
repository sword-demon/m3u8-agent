<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import type { ChannelsResolver } from '@shared/channels'
import type { TwitterResolver } from '@shared/twitter'
import type { AppSettings, FfmpegStatus, HeaderInput } from '@shared/types'
import { DEFAULT_SETTINGS } from '@shared/settings'
import type { TaskSnapshot } from '@shared/tasks'
import AppHeader from '@/components/AppHeader.vue'
import EmptyState from '@/components/EmptyState.vue'
import HeadersModal from '@/components/HeadersModal.vue'
import SettingsModal from '@/components/SettingsModal.vue'
import TaskDetail from '@/components/TaskDetail.vue'
import TaskList from '@/components/TaskList.vue'
import ToastStack from '@/components/ToastStack.vue'
import UrlComposer from '@/components/UrlComposer.vue'
import { pushToast } from '@/composables/useToast'
import { useTasks } from '@/composables/useTasks'

const version = ref('')
const settings = ref<AppSettings>({ ...DEFAULT_SETTINGS })
const ffmpeg = ref<FfmpegStatus | null>(null)
const url = ref('')
const submitting = ref(false)
const showHeaders = ref(false)
const savingHeaders = ref(false)
const yuanbaoCookie = ref('')
const showSettings = ref(false)
const headers = reactive<HeaderInput>({
  referer: '',
  userAgent: '',
  cookie: '',
  authorization: ''
})

const {
  tasks,
  selectedTaskId,
  selectedTask,
  selectedResult,
  selectedSegments,
  submit,
  select,
  pause,
  resume,
  cancel,
  retry,
  remove
} = useTasks()

let systemThemeQuery: MediaQueryList | null = null

const headerCount = computed(
  () =>
    [headers.referer, headers.userAgent, headers.cookie, headers.authorization, yuanbaoCookie.value]
      .filter((value) => Boolean(value && value.trim())).length
)

function cleanError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? '')
  return (
    message
      .replace(/^Error invoking remote method '[^']+':\s*/, '')
      .replace(/^\w*Error:\s*/, '') || '未知错误'
  )
}

function applyTheme(): void {
  const dark =
    settings.value.theme === 'dark' ||
    (settings.value.theme === 'system' &&
      Boolean(systemThemeQuery?.matches))
  document.documentElement.classList.toggle('dark', dark)
}

function onSystemThemeChange(): void {
  applyTheme()
}

onMounted(async () => {
  systemThemeQuery = window.matchMedia('(prefers-color-scheme: dark)')
  systemThemeQuery.addEventListener('change', onSystemThemeChange)
  try {
    const [appVersion, persisted, ffmpegStatus] = await Promise.all([
      window.api.getVersion(),
      window.api.getSettings(),
      window.api.getFfmpegStatus()
    ])
    version.value = appVersion
    settings.value = persisted
    ffmpeg.value = ffmpegStatus
    applyTheme()
  } catch (error) {
    pushToast('应用初始化失败', {
      description: cleanError(error),
      variant: 'destructive'
    })
  }
})

onBeforeUnmount(() => {
  systemThemeQuery?.removeEventListener('change', onSystemThemeChange)
  systemThemeQuery = null
})

async function submitUrl(resolver: ChannelsResolver | TwitterResolver): Promise<void> {
  const value = url.value.trim()
  if (!value) {
    pushToast('请输入链接', { variant: 'destructive' })
    return
  }
  submitting.value = true
  try {
    await submit(value, { ...headers }, settings.value.networkMode, resolver)
  } finally {
    submitting.value = false
  }
}

async function submitTweetHls(target: string): Promise<void> {
  await submit(target, { ...headers }, settings.value.networkMode)
}

async function saveHeaders(next: HeaderInput, nextYuanbaoCookie: string): Promise<void> {
  headers.referer = next.referer?.trim() || ''
  headers.userAgent = next.userAgent?.trim() || ''
  headers.cookie = next.cookie?.trim() || ''
  headers.authorization = next.authorization?.trim() || ''
  savingHeaders.value = true
  try {
    await window.api.setYuanbaoCookie(nextYuanbaoCookie)
  } catch (error) {
    pushToast('无法保存元宝 Cookie', { description: cleanError(error), variant: 'destructive' })
    return
  } finally {
    savingHeaders.value = false
  }
  yuanbaoCookie.value = nextYuanbaoCookie
  showHeaders.value = false
  pushToast('请求头已保存', { variant: 'success' })
}

async function saveSettings(patch: Partial<AppSettings>): Promise<void> {
  try {
    settings.value = await window.api.updateSettings(patch)
    applyTheme()
    pushToast('设置已保存', { variant: 'success' })
  } catch (error) {
    pushToast('设置保存失败', {
      description: cleanError(error),
      variant: 'destructive'
    })
  }
}

async function resetSettings(): Promise<void> {
  try {
    settings.value = await window.api.updateSettings({
      theme: DEFAULT_SETTINGS.theme,
      networkMode: DEFAULT_SETTINGS.networkMode,
      concurrency: DEFAULT_SETTINGS.concurrency,
      outputDir: DEFAULT_SETTINGS.outputDir,
      listDensity: DEFAULT_SETTINGS.listDensity
    })
    applyTheme()
    pushToast('已恢复默认设置', { variant: 'success' })
  } catch (error) {
    pushToast('恢复默认设置失败', {
      description: cleanError(error),
      variant: 'destructive'
    })
  }
}

async function openOutput(task: TaskSnapshot): Promise<void> {
  if (!task.outputPath) {
    return
  }
  try {
    await window.api.openPath(task.outputPath)
  } catch (error) {
    pushToast('无法打开文件', {
      description: cleanError(error),
      variant: 'destructive'
    })
  }
}

async function revealOutput(task: TaskSnapshot): Promise<void> {
  if (!task.outputPath) {
    return
  }
  try {
    await window.api.revealPath(task.outputPath)
  } catch (error) {
    pushToast('无法打开目录', {
      description: cleanError(error),
      variant: 'destructive'
    })
  }
}

function pauseTask(taskId: string): void {
  void pause(taskId)
}

function resumeTask(taskId: string): void {
  void resume(taskId)
}

function cancelTask(taskId: string): void {
  void cancel(taskId)
}

function retryTask(taskId: string): void {
  void retry(taskId)
}

function removeTask(taskId: string): void {
  void remove(taskId)
}
</script>

<template>
  <div class="flex h-screen min-h-0 flex-col bg-background text-foreground">
    <AppHeader
      :version="version"
      :ffmpeg="ffmpeg"
      @open-settings="showSettings = true"
    />

    <main
      class="mx-auto flex min-h-0 w-full max-w-[1400px] flex-1 flex-col gap-4 px-6 py-5"
    >
      <UrlComposer
        v-model="url"
        :loading="submitting"
        :header-count="headerCount"
        @inspect="submitUrl"
        @open-headers="showHeaders = true"
      />

      <div v-if="tasks.length === 0" class="flex min-h-0 flex-1">
        <EmptyState />
      </div>

      <div
        v-else
        class="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-[320px_minmax(0,1fr)]"
      >
        <TaskList
          :tasks="tasks"
          :selected-task-id="selectedTaskId"
          class="min-h-0"
          @select="select"
          @remove="removeTask"
        />

        <div class="min-h-0 overflow-y-auto pr-1">
          <TaskDetail
            v-if="selectedTask"
            :task="selectedTask"
            :result="selectedResult"
            :segments="selectedSegments"
            :settings="settings"
            @pause="pauseTask(selectedTask.taskId)"
            @resume="resumeTask(selectedTask.taskId)"
            @cancel="cancelTask(selectedTask.taskId)"
            @retry="retryTask(selectedTask.taskId)"
            @remove="removeTask(selectedTask.taskId)"
            @open="openOutput(selectedTask)"
            @open-dir="revealOutput(selectedTask)"
            @open-hls="submitTweetHls"
          />
          <div
            v-else
            class="flex h-full min-h-[240px] items-center justify-center rounded-2xl border border-dashed border-border/70 text-xs text-muted-foreground"
          >
            在左侧选择一个任务查看详情
          </div>
        </div>
      </div>
    </main>

    <HeadersModal
      v-model:open="showHeaders"
      :headers="headers"
      :yuanbao-cookie="yuanbaoCookie"
      :saving="savingHeaders"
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
