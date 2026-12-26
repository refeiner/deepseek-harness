import { useMemo } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Button, MarkdownText, UserMessageBubble } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { markdownLabels } from '../markdown-labels.ts'
import { MessageIconActions } from './MessageIconActions.tsx'
import css from './MessageItem.module.css'

/** Plain messages keep the same Markdown, code block and user bubble components. */
export function TextMessages({ messages, running, regenerate, regenerateLabel, t }:
  PropsRuntime<'conversation.text.messages'> & PropsLocale<'chat'>) {
  const labels = useMemo(() => markdownLabels(t), [t])
  return <div className={css.textTranscript}>
    {messages.map(({ role, content }, index) => {
      const last = index === messages.length - 1
      const streaming = last && running && role === 'assistant'
      return <div key={index} data-message-role={role}>
        {role === 'user'
          ? <div className={css.userRow}><UserMessageBubble>{content}</UserMessageBubble></div>
          : <MarkdownText text={content} streaming={streaming} labels={labels} />}
        {!streaming && <div className={css.textActions}>
          <MessageIconActions text={content} t={t} clock={role === 'user' ? 'start' : 'end'}
            extraActions={last && role === 'assistant' && regenerate && <Button onClick={regenerate}>{regenerateLabel}</Button>} />
        </div>}
      </div>
    })}
  </div>
}
