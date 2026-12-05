import { pushToast } from '@/composables/useToast'

export async function copyText(
  value: string,
  label = '已复制'
): Promise<void> {
  try {
    await navigator.clipboard.writeText(value)
    pushToast(label, { variant: 'success' })
  } catch {
    pushToast('复制失败', {
      description: '系统剪贴板不可用',
      variant: 'destructive'
    })
  }
}
