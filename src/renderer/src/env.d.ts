/// <reference types="vite/client" />

import type { M3U8AgentApi } from '@shared/api'

declare global {
  interface Window {
    api: M3U8AgentApi
  }
}

export {}
