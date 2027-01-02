import { useLayoutEffect, useRef, useState } from 'react'
import { $createParagraphNode, $createTextNode, $getRoot, createEditor } from 'lexical'
import { registerPlainText } from '@lexical/plain-text'
import { createEmptyHistoryState, registerHistory } from '@lexical/history'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import clsx from 'clsx'
import { HeroShell } from './EmptyHero.tsx'
import { DraftEditor } from '../input/editor/DraftEditor.tsx'
import { registerComposerSubmit } from '../input/editor/keymap.ts'
import { renderComposerPrimary, useDraftSurface } from './InputBar.tsx'
import { ConversationScroll } from './ConversationContent.tsx'
import css from './ConversationRoot.module.css'
import bar from './InputBar.module.css'

interface Transcript {
  messages: { role: 'user' | 'assistant'; content: string }[]
  running: boolean
}
interface TextState extends Transcript {
  id: string
  draft: string
  error: string
  older: boolean
  temporary: boolean
}

/** A plain text source carries no Session, Workspace, event log or execution privileges. */
export interface TextProvider {
  state: ObservableSnapshot<TextState>
  actions: {
    olderLabel: string
    older: () => void
    regenerateLabel: string
    setDraft: (text: string) => void
    send: () => void
    stop: () => void
    regenerate: () => void
  }
}
declare module '@deepseek-ai/cordis' {
  interface Context { textConversation: TextProvider }
}
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /** Render a tool inside the composer, or above it while reviewing temporary context. */
    'conversation.text.accessory': { kind: 'single'; scope: 'root'; owner: {} }
    /** Render the supplied text messages and running state. Offer regeneration only when the owner passes the action. */
    'conversation.text.messages': {
      kind: 'single'
      scope: 'root'
      owner: Transcript & { regenerate?: () => void; regenerateLabel: string }
    }
  }
}
type Props = PropsRuntime<'main'> & PropsLocale<'conversation'>
  & PropsRenderSlots<'conversation.hero.brand.mark' | 'conversation.hero.headline' | 'conversation.text.messages' | 'conversation.text.accessory'>
  & InjectFace<{ hooks: { text: TextProvider['state'] }; actions: TextProvider['actions'] }>

function TextComposer({ draft, running, actions, hero, t, useMobile, renderSlot, temporary }: Pick<Props, 'actions' | 't' | 'useMobile' | 'renderSlot'> & Pick<TextState, 'draft' | 'running' | 'temporary'> & { hero: boolean }) {
  const [editor] = useState(() => createEditor({ namespace: 'text-composer', onError: (error) => { throw error } }))
  const [initial] = useState(draft)
  const mobile = useMobile()
  useLayoutEffect(() => {
    const plain = registerPlainText(editor)
    editor.update(() => {
      $getRoot().clear().append($createParagraphNode().append($createTextNode(initial)))
    }, { discrete: true })
    const undo = registerHistory(editor, createEmptyHistoryState(), 300)
    const listen = editor.registerTextContentListener(actions.setDraft)
    const submit = registerComposerSubmit(editor, { canSubmit: () => editor.isEditable(), submit: actions.send })
    return () => { submit.unregister(); listen(); undo(); plain() }
  }, [editor, initial, actions])
  const { scrollRef, keepFocus, onCardMouseDown } = useDraftSurface({
    editor, mobile, locked: running, editable: !running, hasDraft: draft !== '',
  })
  return <div className={clsx(bar.root, hero && bar.hero)}>
    <div className={bar.card} onMouseDown={onCardMouseDown}>
      <DraftEditor editor={editor} classNames={bar} scrollRef={scrollRef} editable={!running} editorDisabled={running}
        phase={running ? 'sending' : 'plain'} placeholderText={t('input.send')} placeholderSessionId={undefined}
        ariaLabel={t('input.send')} workspaceTrigger={false} workspacePickerOpen={false} hint={null} showPlaceholder={!draft} />
      <div className={bar.row}>
        <div className={bar.tools}>{!temporary && renderSlot('conversation.text.accessory', {})}</div>
        <div className={bar.trailing}>
          {renderComposerPrimary({
            label: running ? t('input.stop') : t('input.send'), stop: running,
            disabled: !running && !draft.trim(), keepFocus,
            onClick: running ? actions.stop : actions.send,
          })}
        </div>
      </div>
    </div>
  </div>
}

/** Main panel variant sharing the native brand seat, composer and transcript geometry. */
export function TextConversation({ useText, actions, t, renderSlot, useMobile }: Props) {
  const { id, messages, draft, running, error, temporary, older } = useText(value => value)
  const scroll = useRef<HTMLDivElement>(null)
  const previous = useRef<{ id: string; height: number; messages: Transcript['messages'] } | null>(null)
  const hero = messages.length === 0 && !temporary
  const phase = hero ? 'hero' : 'active'
  useLayoutEffect(() => {
    const element = scroll.current
    if (!element) return
    const prior = previous.current
    // A final history page can be just one pair. Prepending preserves the existing message objects.
    const added = prior ? messages.length - prior.messages.length : 0
    if (prior?.id === id && added > 0 && prior.messages.length && messages[added] === prior.messages[0]) {
      element.scrollTop += element.scrollHeight - prior.height
    } else if (id !== prior?.id || prior.height - element.scrollTop - element.clientHeight < 96) element.scrollTop = element.scrollHeight
    previous.current = { id, height: element.scrollHeight, messages }
  }, [messages, id])
  return <div className={css.root} data-phase={phase}>
    <div className={css.body} data-conversation-content="" data-conversation-variant="main" data-content-phase={phase}>
      <ConversationScroll scrollRef={scroll} composer={
        <div className={clsx(css.composerStack, hero && css.composerHero)}>
          {hero && <HeroShell t={t} renderSlot={renderSlot} />}
          {temporary && renderSlot('conversation.text.accessory', {})}
          {error && <div className={bar.notice} role="alert">{error}</div>}
          <TextComposer key={id + (running ? ':running' : ':editing')} {...{ actions, draft, running, hero, t, useMobile, renderSlot, temporary }} />
        </div>
      }>
        {!hero && <div className={css.viewArea}>
          {older && <button type="button" disabled={running} onClick={actions.older}>{actions.olderLabel}</button>}
          {renderSlot('conversation.text.messages', { messages, running, regenerateLabel: actions.regenerateLabel,
            ...(!temporary && !running && { regenerate: actions.regenerate }) })}
        </div>}
      </ConversationScroll>
    </div>
  </div>
}
