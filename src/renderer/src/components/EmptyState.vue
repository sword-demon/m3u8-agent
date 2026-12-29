<script setup lang="ts">
import {
  Download,
  KeyRound,
  MonitorPlay,
  ShieldCheck,
  Waypoints
} from 'lucide-vue-next'
import Badge from './ui/Badge.vue'

const features = [
  {
    icon: KeyRound,
    title: '密钥与 IV',
    text: '解析 Key URI、AES-128、Content Key 与 Effective IV 来源。'
  },
  {
    icon: MonitorPlay,
    title: '即时预览',
    text: '通过主进程网络桥加载 hls.js，避免 CORS 与请求头问题。'
  },
  {
    icon: Waypoints,
    title: '切片检查',
    text: '查看切片、字节范围、密钥轮换与下载状态。'
  },
  {
    icon: Download,
    title: 'MP4 导出',
    text: '可调并发、断点重试、快速封装或 H.264 兼容转码。'
  }
]
</script>

<template>
  <section
    class="relative mx-auto mt-6 flex w-full max-w-[1180px] flex-1 flex-col items-center justify-center overflow-hidden rounded-3xl border border-border/70 bg-card/55 px-6 py-12 text-center shadow-sm"
  >
    <div class="grid-fade absolute inset-0 opacity-50" />
    <div
      class="absolute -top-32 h-72 w-[720px] rounded-full bg-primary/10 blur-3xl"
    />
    <div class="relative z-10 max-w-2xl">
      <div
        class="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl border border-primary/20 bg-primary/10 text-primary shadow-lg shadow-primary/10"
      >
        <ShieldCheck class="h-8 w-8" />
      </div>
      <h2 class="mt-5 text-balance text-2xl font-semibold tracking-tight">
        把 m3u8 或推文链接交给本地解析器
      </h2>
      <p class="mx-auto mt-2 max-w-xl text-sm leading-6 text-muted-foreground">
        解析清单、检查密钥与 IV、直接播放，或并发下载并封装为 MP4；
          也可粘贴 X/Twitter 推文或微信视频号分享链接下载视频。
        所有处理都在本机完成，不引入账号、云端任务或遥测。
      </p>
      <div class="mt-4 flex flex-wrap justify-center gap-1.5">
        <Badge variant="success">标准 HLS VOD</Badge>
        <Badge variant="outline">无 DRM 绕过</Badge>
        <Badge variant="outline">X 推文视频</Badge>
        <Badge variant="outline">macOS arm64 · Windows x64</Badge>
      </div>
    </div>

    <div
      class="relative z-10 mt-10 grid w-full max-w-4xl gap-2 sm:grid-cols-2 lg:grid-cols-4"
    >
      <div
        v-for="feature in features"
        :key="feature.title"
        class="rounded-2xl border border-border/70 bg-background/55 p-4 text-left backdrop-blur-sm"
      >
        <div
          class="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary"
        >
          <component :is="feature.icon" class="h-4 w-4" />
        </div>
        <h3 class="mt-3 text-xs font-semibold">{{ feature.title }}</h3>
        <p class="mt-1 text-[11px] leading-5 text-muted-foreground">
          {{ feature.text }}
        </p>
      </div>
    </div>

    <p class="relative z-10 mt-8 text-[10px] text-muted-foreground">
      仅用于你有权访问的内容 · 推文下载仅限公开、未登录可见的单条视频 · 不支持
      SAMPLE-AES / Widevine / FairPlay / 直播
    </p>
  </section>
</template>
