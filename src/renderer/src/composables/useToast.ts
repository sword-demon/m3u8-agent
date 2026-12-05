import { reactive } from 'vue'

export type ToastVariant = 'default' | 'success' | 'destructive'

export interface ToastItem {
  id: number
  title: string
  description?: string
  variant: ToastVariant
}

const toasts = reactive<ToastItem[]>([])
let nextId = 1

export function pushToast(
  title: string,
  options: {
    description?: string
    variant?: ToastVariant
    duration?: number
  } = {}
): void {
  const id = nextId++
  toasts.push({
    id,
    title,
    description: options.description,
    variant: options.variant || 'default'
  })
  const duration = options.duration ?? 3_600
  window.setTimeout(() => dismissToast(id), duration)
}

export function dismissToast(id: number): void {
  const index = toasts.findIndex((toast) => toast.id === id)
  if (index >= 0) {
    toasts.splice(index, 1)
  }
}

export function useToast(): {
  toasts: ToastItem[]
  pushToast: typeof pushToast
  dismissToast: typeof dismissToast
} {
  return { toasts, pushToast, dismissToast }
}
