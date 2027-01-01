import { useMessage } from 'naive-ui'
import type { ActionResult } from '@/stores/schedule'

/**
 * 统一的操作结果反馈，支持同步结果与 Promise。
 * 根布局位于 n-message-provider 之上，需传 { silent: true } 跳过消息提示。
 */
export function useActionMessage(options: { silent?: boolean } = {}) {
  const message = options.silent ? null : useMessage()

  function notify(result: ActionResult, failType?: 'warning' | 'error'): ActionResult
  function notify(result: Promise<ActionResult>, failType?: 'warning' | 'error'): Promise<ActionResult>
  function notify(
    result: ActionResult | Promise<ActionResult>,
    failType: 'warning' | 'error' = 'warning',
  ): ActionResult | Promise<ActionResult> {
    if (result instanceof Promise) {
      return result.then((value) => notify(value, failType))
    }
    if (message) {
      message[result.ok ? 'success' : failType](result.message)
    }
    return result
  }

  return notify
}
