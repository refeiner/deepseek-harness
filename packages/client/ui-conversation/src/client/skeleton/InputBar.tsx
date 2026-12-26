/** The default composer body: the 'conversation.composer.bar' slot entry.
 * Machine state arrives through the standard provide channel
 * (useInput + inputActions); the keyboard/DOM command face and stop arrive
 * through this entry's own inject, whose hooks compartment binds
 * useNotices/useLexicon; layout-phase inputs (variant and placeholder) ride
 * the owner props. Session facts
 * (running/removed/promptError) are self-selected via useSession.
 *
 * The text surface is the shell-owned Lexical editor bound here through
 * ComposerContentEditable; chips render as decorator portals, and the
 * keymap registers submit/menu/paste gestures on the editor command layer.
 * The no-session state renders the SAME div inert as the Workspace-picker
 * trigger instead of a parallel tree.
 */

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, KeyboardEvent, MouseEvent } from 'react'
import type { LexicalEditor } from 'lexical'
import clsx from 'clsx'
import {
  focusWithoutRing, IconPlusOutlineMedium, IconTriangleRightFillRegular, IconWarningOutlineRegular, Toast, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
// Type-only: the `useMobile` standard prop merge.
import type {} from '@deepseek-ai/dsh-client-ui-responsive/client'
// Type-only: the `plan` projection key merge (the TodoDock posture — the
// composer reads a host-computed value; the domain owns the key).
import type {} from '@deepseek-ai/dsh-plan-mode/client'
// Type-only: the `goal` projection key merge (hint disambiguation).
import type {} from '@deepseek-ai/dsh-goal/client'
// The `imageLimits` projection key merge (intake pre-check) arrives with the
// wire types: apiproxy's sessions contract declares it, and client-runtime's
// api-remotes import already places it in every client program.
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ComposerBarProps, inputBarChildren } from '../contract/slots.ts'
import { DraftEditor } from '../input/editor/DraftEditor.tsx'
import {
  focusDraftEditor, installDraftFilePicker, installDraftKeyboardDismissal, installDraftKeymap, installDraftWheel,
  keepDraftFocus, revealDraftSelection,
} from '../input/editor/view-binding.ts'
import { resolveSubmitMode } from '../input/submission-policy.ts'
import { attachmentErrorText, imageSizeText } from '../image-labels.ts'
import { IMAGE_MEDIA_TYPES, isImageMediaType } from '../service.ts'
import { ContextMeter } from './ContextMeter.tsx'
import { observeControlRow } from './control-row-layout.ts'
import css from './InputBar.module.css'

export type InputBarProps = ComposerBarProps<keyof typeof inputBarChildren>

/**
 * Keep the draft caret in view without scrolling the transcript or stealing focus from controls.
 * @param options - borrowed editor, focus identity and the mode's input gates.
 * @returns the draft scrollport and pointer handlers shared by both composers.
 */
export function useDraftSurface({ editor, mobile, locked, editable, sessionId, hasDraft }: {
  editor: LexicalEditor | null
  mobile: boolean
  locked: boolean
  editable: boolean
  sessionId?: string | undefined
  hasDraft: boolean
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const revealSelection = (): void => { revealDraftSelection(scrollRef) }
  useEffect(() => {
    if (!locked && editor !== null && !mobile) focusDraftEditor(editor, revealSelection)
  }, [locked, sessionId, editor, mobile])

  // Restored content can arrive after focus. Reveal the caret without taking focus again.
  useEffect(() => {
    if (!locked && hasDraft) revealSelection()
  }, [hasDraft])
  useEffect(() => installDraftWheel(scrollRef), [])

  const keepFocus = (e: MouseEvent<HTMLButtonElement>): void => {
    keepDraftFocus(e, editor)
  }

  const onCardMouseDown = (e: MouseEvent<HTMLDivElement>): void => {
    if (!editable || editor === null || e.button !== 0 || e.defaultPrevented) return
    const target = e.target as Element
    if (!e.currentTarget.contains(target)) return
    // Only an element outside the composer overlays moves the caret; a text target has no `closest` and keeps the browser default.
    if ((target as Partial<Element>).closest?.('[data-composer-overlay]') !== null) return
    if (scrollRef.current?.contains(target)) return
    const control = target.closest('button, a, input, select, textarea, [role="button"], [contenteditable], [tabindex]')
    if (control !== null && control !== e.currentTarget && e.currentTarget.contains(control)) return
    e.preventDefault()
    // Lexical's stored selection can lag behind native caret moves, so calling
    // editor.focus() on a focused editor can restore an older caret.
    if (document.activeElement !== editor.getRootElement()) focusDraftEditor(editor, revealSelection)
  }

  return { scrollRef, revealSelection, keepFocus, onCardMouseDown }
}

export const InputBar = memo(function InputBar({
  useSession, useInput, inputActions, keyboard, addFiles, removeAttachment, resolveDraftAttachments,
  retryFileUpload, registerFileIntake,
  toggleCommandMenu, stop, retry, t,
  renderSlot, renderSlotChain, useBusyEnter, useFileUploads, useNotices, useLexicon, useMenuLauncher, useStopShortcut,
  useAccess, useMobile, useDocumentPortal,
  useProjection, sessionId, variant, occurrence, disabled: inert = false, blocked,
  workspacePickerOpen = false, onRequestWorkspace,
  placeholder, accessory,
}: InputBarProps) {
  const input = useInput(s => s)
  const notice = useNotices(s => s)
  const busyEnter = useBusyEnter(s => s)
  const stopKeys = useStopShortcut(keys => keys)
  const mobile = useMobile()
  const Portal = useDocumentPortal()
  // A page whose access snapshot excludes prompting, stopping, or uploading to this Session is offered
  // no Send, no Stop, or no file intake rather than a disabled control. `useAccess` is undefined only
  // without a Session, where the bar is an inert placeholder with no keyboard, stop, or file intake.
  const promptDenied = useAccess('session/prompt') === false
  const cancelDenied = useAccess('session/cancel') === false
  const uploadDenied = useAccess('fileUploads/upload') === false
  const stopAction = cancelDenied ? undefined : stop
  void useLexicon // hook seat stays bound by the inject compartment; text-ref decoration rides the shell's editor transforms
  const commandMenuOpen = useMenuLauncher(source => source === 'command')
  const [activity, setActivity] = useState(false)
  useEffect(() => { setActivity(false) }, [sessionId])
  const promptError = useSession(s => s.promptError) ?? null
  const running = useSession(s => s.running) ?? false
  const retryableFailure = useProjection('conversationContinuation') ?? undefined
  const pendingHumanInput = useProjection('inbox', inbox =>
    inbox?.['next-step'].some(message =>
      typeof message === 'object' && message !== null && 'source' in message
      && typeof message.source === 'object' && message.source !== null && 'kind' in message.source
      && message.source.kind === 'user') ?? false)
  const historyOpen = useSession(s => s.openState === 'open') ?? false
  const submissionPending = useSession(s => s.pendingSubmissions.length > 0) ?? false
  const subagent = useSession(s => s.subagent) ?? null
  const removed = useSession(s => s.removed) ?? false
  // Plan mode swaps the composer placeholder (the projection is the folded
  // host value; owner-prop placeholders — hero, session-unavailable — win).
  const planActive = useProjection('plan', plan => plan !== undefined && (plan.pending ? !plan.active : plan.active))
  // Absent (undefined: no frame yet) and cleared (null) both mean no goal.
  const hasGoal = useProjection('goal', goal => goal != null)
  // Session-maybe: the machine faces are absent together while no session is
  // current; the bar renders the same DOM inert instead of a parallel tree.
  const live = input !== undefined && keyboard !== undefined && inputActions !== undefined
  const draft = input?.draft ?? ''
  const editor = keyboard?.editor ?? null
  const attachments = useMemo(
    () => input === undefined || resolveDraftAttachments === undefined ? [] : resolveDraftAttachments(input.attachmentIds),
    [resolveDraftAttachments, input?.attachmentIds],
  )
  const empty = draft.trim() === '' && attachments.length === 0
  const uploads = useFileUploads(snapshot => snapshot)
  // Send waits for every picked file and every uploading image: uploading and
  // failed drafts both hold the gate (a failed upload is retried or removed,
  // never silently dropped). An image draft without an upload sends inline.
  const uploadsPending = attachments.some(attachment => attachment.kind === 'file'
    ? uploads[attachment.id]?.status !== 'ready'
    : uploads[attachment.id] !== undefined && uploads[attachment.id]?.status !== 'ready')
  // Transient error banner (machine notices, image-intake rejections, and
  // prompt failures): the seq keys the Toast so an identical repeated message
  // restarts the hold-then-fade cycle instead of reusing the faded one.
  const [toast, setToast] = useState<{ seq: number; text: string } | null>(null)
  const toastSeq = useRef(0)
  const showToast = useCallback((text: string) => {
    toastSeq.current += 1
    setToast({ seq: toastSeq.current, text })
  }, [])
  const dismissToast = useCallback(() => { setToast(null) }, [])
  // The deployment's image-intake limits (absent while no attachment service
  // is composed — the pre-check below then defers entirely to the host).
  const imageLimits = useProjection('imageLimits')
  // Enter while uploads hold the send explains the first failed draft; a Host refusal names its reason.
  const failedUpload = attachments.map(attachment => uploads[attachment.id]).find(upload => upload?.status === 'error')
  const uploadsHeldText = failedUpload?.status !== 'error'
    ? t('file.stillUploading')
    : failedUpload.reason === undefined ? t('file.uploadFailed') : attachmentErrorText(t, failedUpload.reason, imageLimits)
  // Prompt failures are ordinary failures (no create/attach transaction exists
  // anymore): the toast announces promptError, the draft stays in the machine,
  // and the user resubmits. A remount over a session whose machine still holds
  // an unresolved promptError deliberately re-announces it once — the failure
  // is still pending, and a transient banner is its only surface. Attachment
  // rejections show product copy keyed by the wire reason — whichever domain
  // refused them. Writer contention has localized recovery guidance; other
  // failures retain the diagnostic message and code.
  useEffect(() => {
    if (promptError === null) return
    const { error } = promptError
    if (error.code === 'session/writer-held') {
      showToast(t('error.sessionInUse'))
      return
    }
    showToast(error.code === 'session/attachment-invalid' || error.code === 'subagent/attachment-invalid'
      ? attachmentErrorText(t, error.details.reason, imageLimits)
      : `${error.message} (${error.code})`)
  }, [promptError, showToast, t, imageLimits])
  useEffect(() => {
    if (notice?.level === 'error') showToast(notice.text)
  }, [notice, showToast])
  const rowRef = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    const row = rowRef.current
    if (row === null) return
    return observeControlRow(row)
  }, [])
  const cardRef = useRef<HTMLDivElement | null>(null)

  const continuable = subagent?.address.mode === 'continuable'
  const disabled = removed || inert || !live || blocked !== undefined
  const locked = disabled
  // The model seat is the ONE control a block leaves live: every block this
  // contract has is cleared by choosing a model, so locking it too would leave
  // the composer asking for the only thing it prevents. The other reasons to
  // be disabled do lock it — there is no session to choose a model for.
  const modelSeatLocked = removed || inert || !live
  const machineBusy = input?.phase === 'adjudicating' || input?.phase === 'submitting' || input?.phase === 'sending'
  // The message waits for the Host to accept it; Send shows progress instead of the arrow.
  const sending = input?.phase === 'sending'
  // The no-workspace surface remains the resident DOM node but acts as the
  // existing picker trigger. Message controls stay locked until a Session
  // exists; the trigger itself is read-only rather than disabled so pointer
  // and keyboard users can reach the recovery action.
  const workspaceTrigger = inert && !removed && onRequestWorkspace !== undefined
  const editorDisabled = removed || (locked && !workspaceTrigger)
  const editable = live && !locked && !machineBusy
  const steeringAvailable = subagent === null || subagent.address.mode === 'continuable'
  const canSteerQueue = !locked && !machineBusy && !commandMenuOpen && empty && running && steeringAvailable
    && input.queue.length > 0

  useEffect(() => {
    if (input === undefined || inputActions === undefined) return
    if (attachments.length !== input.attachmentIds.length) {
      inputActions.pruneAttachments(attachments.map(attachment => attachment.id))
    }
  }, [attachments, input?.attachmentIds, inputActions])

  const { scrollRef, revealSelection, keepFocus, onCardMouseDown } = useDraftSurface({
    editor, mobile, locked, editable, sessionId, hasDraft: draft !== '',
  })

  // A read-only phase can move focus to the body. Restore the composer's
  // keyboard position without reopening the mobile keyboard or taking focus
  // from a control the user selected meanwhile.
  const busyPhaseSeen = useRef(false)
  useEffect(() => {
    if (machineBusy) {
      busyPhaseSeen.current = true
      return
    }
    if (!busyPhaseSeen.current) return
    busyPhaseSeen.current = false
    if (locked || editor === null) return
    if (document.activeElement !== null && document.activeElement !== document.body) return
    if (mobile) {
      if (cardRef.current !== null) focusWithoutRing(cardRef.current, { preventScroll: true })
    } else {
      focusDraftEditor(editor, revealSelection)
    }
  }, [machineBusy])

  // Intake pre-check: an addition that would break a projected image limit is
  // refused as a whole batch, announced immediately, and never enters the
  // rail. Only the image subset is limit-checked: generic files carry no
  // client-side size or count limit and upload as soon as they are picked.
  // The host enforces the same image limits at submit for callers that bypass
  // this composer.
  const intakeFiles = useCallback((files: readonly File[], directories?: ReadonlySet<File>): void => {
    if (uploadDenied || locked || machineBusy || (subagent !== null && !continuable)
      || addFiles === undefined || files.length === 0) return
    const rejected = ((): string | null => {
      // Child prompts support images, but not generic file receipts or the
      // Desktop path-reference fallback. Refuse mixed batches before intake.
      if (continuable && files.some(file => directories?.has(file) || !isImageMediaType(file.type))) {
        return t('image.unsupportedType')
      }
      if (imageLimits !== undefined) {
        const mediaTypes = imageLimits.mediaTypes as readonly string[]
        const images = files.filter(file => mediaTypes.includes(file.type))
        const imageAttachments = attachments.filter(attachment => attachment.kind === 'image')
        if (imageAttachments.length + images.length > imageLimits.maxImagesPerMessage) {
          return t('image.tooMany', { count: imageLimits.maxImagesPerMessage })
        }
        if (images.some(file => file.size > imageLimits.maxImageBytes)) {
          return t('image.fileTooLarge', { size: imageSizeText(imageLimits.maxImageBytes) })
        }
        const total = imageAttachments.reduce((sum, attachment) => sum + attachment.file.size, 0)
          + images.reduce((sum, file) => sum + file.size, 0)
        if (total > imageLimits.maxMessageImageBytes) {
          return t('image.totalTooLarge', { size: imageSizeText(imageLimits.maxMessageImageBytes) })
        }
      }
      return addFiles(files, directories)
    })()
    if (rejected !== null) showToast(rejected)
  }, [uploadDenied, locked, machineBusy, subagent, continuable, addFiles, attachments, imageLimits, showToast, t])

  const canAcceptDrop = !uploadDenied && (subagent === null || continuable) && !locked && !machineBusy && addFiles !== undefined

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const onPickFiles = (e: ChangeEvent<HTMLInputElement>): void => {
    const picked = e.target.files === null ? [] : [...e.target.files]
    // Reset so picking the same file again re-fires the change event.
    e.target.value = ''
    if (picked.length > 0) intakeFiles(picked)
  }

  // The keymap handlers read live bar state through this ref so the editor
  // registration survives re-renders without re-arming per keystroke.
  const gate = useRef({
    locked, machineBusy, canSteerQueue, running, steeringAvailable, busyEnter,
    intakeFiles, uploadsPending, uploadsHeldText, showToast, canAcceptDrop,
  })
  gate.current = {
    locked, machineBusy, canSteerQueue, running, steeringAvailable, busyEnter,
    intakeFiles, uploadsPending, uploadsHeldText, showToast, canAcceptDrop,
  }

  useEffect(() => {
    if (keyboard === undefined) return
    return installDraftFilePicker(keyboard, gate, fileInputRef)
  }, [keyboard])

  useEffect(() => {
    if (editor === null || keyboard === undefined) return
    return installDraftKeymap(editor, keyboard, gate)
  }, [editor, keyboard])

  useEffect(() => {
    if (editor === null) return
    return installDraftKeyboardDismissal(editor, cardRef)
  }, [editor])

  // A document paste outside an editable control addresses at most one
  // mounted composer; the shared route elects it from focus and the main
  // occurrence.
  useEffect(() => registerFileIntake({
    // The card is an unconditional descendant attached before this effect.
    card: cardRef.current as HTMLDivElement,
    occurrence,
    accepts: () => gate.current.canAcceptDrop,
    add: (files, directories) => { gate.current.intakeFiles(files, directories) },
  }), [registerFileIntake, occurrence])

  const onToggleCommandMenu = (): void => {
    if (keyboard === undefined) return
    // The menu is a combobox over the editor, so the keyboard has to be there
    // before the launcher opens it: activating the button from the keyboard
    // leaves focus on the button, and restoring it afterwards would re-track an
    // empty draft and close the menu again.
    if (editor !== null) focusDraftEditor(editor, revealSelection)
    toggleCommandMenu?.(keyboard.caretSpan())
  }

  // The no-session Workspace trigger: the resident editable div acts as the
  // picker trigger for keyboard users (no editor is bound in this state).
  const onWorkspaceKeyDown = useCallback((e: KeyboardEvent<HTMLDivElement>): void => {
    if (!workspaceTrigger) return
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onRequestWorkspace()
    }
  }, [onRequestWorkspace, workspaceTrigger])

  // A running composer keeps Stop while its draft is empty or the owner blocks
  // input; an actionable draft gets the busy Send action, delivered through
  // the same mode plain Enter resolves to. Continuable children use the same
  // seat as ordinary Sessions. The label names the delivery mode only when the
  // click would deliver a plain message right now — an enabled button (no
  // pending upload) over a non-empty draft that is neither a claimed command
  // nor a `/` line headed for adjudication — so it never describes a delivery
  // the click cannot or does not perform; every other state keeps plain Send.
  const primaryStops = running && steeringAvailable && !sending && (empty || blocked !== undefined)
  const primaryRetries = !running && subagent === null && empty && retryableFailure !== undefined
    && !pendingHumanInput && historyOpen && !submissionPending && !disabled && input.queue.length === 0
    && input.phase === 'plain' && retry !== undefined
  // Disabled native buttons may omit mouseleave; their tooltip must close from state.
  const primaryDisabled = primaryStops ? stopAction === undefined
    : (!primaryRetries && empty) || disabled || machineBusy || uploadsPending
  const interruptible = running && steeringAvailable && sending
  const primarySubmitMode = resolveSubmitMode(busyEnter, running, 'enter', steeringAvailable)
  const plainMessageDraft = !empty && input?.phase === 'plain' && !draft.trimStart().startsWith('/')
  const primaryLabel = primaryStops
    ? t('input.stop')
    : sending
      ? t('input.sending')
      : primaryRetries
        ? t('input.continue')
        : running && steeringAvailable && !disabled && !uploadsPending && plainMessageDraft
          ? t(primarySubmitMode === 'steer' ? 'input.send.steer' : 'input.send.queue')
          : t('input.send')
  const onPrimary = (): void => {
    if (primaryStops) {
      stopAction?.()
      return
    }
    if (primaryRetries) {
      retry(retryableFailure)
      return
    }
    if (keyboard === undefined) return // absent machine: the button is disabled
    /* v8 ignore next -- defensive: the primary button is disabled for empty, disabled, and pending-upload states. */
    if (!empty && !disabled && !machineBusy && !uploadsPending) keyboard.submit(primarySubmitMode, 'click')
  }

  // Claim ghost hint: rendered by CSS as generated content after the last
  // paragraph while the claim's args are blank (a hint implies a single-line
  // token draft). The translated per-command hint wins over the claim's own.
  const claimActive = (input?.phase === 'claimed' || input?.phase === 'submitting')
    && input.claim !== undefined && draft.startsWith(input.claim.token)
  const rawHint = claimActive && input.claim.hint !== undefined
    && draft.slice(input.claim.token.length).trim() === ''
    ? input.claim.hint
    : null
  const hint = ((): string | null => {
    if (rawHint === null) return null
    const commandName = input?.claim?.name ?? ''
    const hintKey = `hint.${commandName === 'goal' && hasGoal ? 'goal.active' : commandName}`
    // Dynamic lookup by claimed command name: unknown commands miss the
    // dictionary and keep the machine's own hint, so the call is wide.
    const translated = (t as Translate)(hintKey)
    return translated !== hintKey ? translated : rawHint
  })()

  const placeholderText = placeholder ?? (disabled
    ? t('placeholder.unavailable')
  // The steer hint deliberately outranks the plan placeholder:
  // while it shows, the whole-queue gesture is genuinely available
  // (the gate never consults plan mode), so the actionable hint wins.
    : canSteerQueue
      ? t('placeholder.steerQueue')
      : planActive ? t('placeholder.plan') : t('placeholder.default'))

  return (
    <div className={clsx(css.root, variant === 'hero' && css.hero)}>
      {toast !== null && (
        <Toast
          key={toast.seq}
          text={toast.text}
          icon={<IconWarningOutlineRegular />}
          anchor={cardRef.current}
          onDone={dismissToast}
        />
      )}
      {notice?.level === 'info' && (
        <div className={css.notice} role="status">
          {notice.text}
        </div>
      )}
      {/* Trigger clicks land on the card, not the editor: the toolbar row's
          disabled controls swallow clicks otherwise (the CSS state disarms
          their pointer events), so the WHOLE capsule is the pick target.
          pointerdown stops here so the Menu's outside-close cannot race the
          click's reopen (close-then-open flickers the chip's open echo). */}
      <div
        ref={cardRef}
        tabIndex={-1}
        className={clsx(css.card, workspaceTrigger && css.cardWorkspaceTrigger)}
        data-composer-card
        onClick={workspaceTrigger ? onRequestWorkspace : undefined}
        onPointerDown={workspaceTrigger ? (e) => { e.stopPropagation() } : undefined}
        onMouseDown={onCardMouseDown}
      >
        {sessionId !== undefined && (
          <div className={css.overlayAnchor} data-composer-overlay>{renderSlot('conversation.input.overlay', {})}</div>
        )}
        {accessory !== undefined && <div className={css.accessory}>{accessory}</div>}
        {renderSlot('conversation.input.attachments', {
          attachments,
          canAcceptDrop,
          onAddFiles: intakeFiles,
          onRemoveAttachment: (id) => { removeAttachment?.(id) },
          uploads,
          onRetryFile: (id) => { retryFileUpload?.(id) },
          uploadFailureText: reason => attachmentErrorText(t, reason, imageLimits),
          dropLimits: imageLimits === undefined ? undefined : {
            count: imageLimits.maxImagesPerMessage,
            size: imageSizeText(imageLimits.maxImageBytes),
          },
        })}
        {/* One scrollport, one text surface: the contenteditable grows with
            its content and .scroll — capped at 14 lines in CSS — is the only
            thing that scrolls. Chips are decorator portals inside the same
            surface, so wrapping, caret geometry, and scrolling are the
            browser's own. */}
        <DraftEditor
          classNames={css}
          editor={editor}
          scrollRef={scrollRef}
          editable={editable}
          editorDisabled={editorDisabled}
          phase={input?.phase ?? 'inert'}
          placeholderText={placeholderText}
          placeholderSessionId={editable && !canSteerQueue ? sessionId : undefined}
          renderSlotChain={renderSlotChain}
          ariaLabel={workspaceTrigger ? t('hero.chooseWorkspace') : placeholderText}
          workspaceTrigger={workspaceTrigger}
          workspacePickerOpen={workspacePickerOpen}
          onWorkspaceKeyDown={onWorkspaceKeyDown}
          hint={hint}
          showPlaceholder={draft === '' && attachments.length === 0 && !claimActive}
        />
        <div ref={rowRef} className={css.row}>
          <div className={css.tools} hidden={activity}>
            <Tooltip label={t('input.commands')} side="top" delayMs={500} portal>
              <button
                type="button"
                className={css.add}
                aria-label={t('input.commands')}
                aria-haspopup="listbox"
                aria-expanded={commandMenuOpen}
                disabled={locked || toggleCommandMenu === undefined}
                onMouseDown={keepFocus}
                onClick={onToggleCommandMenu}
              >
                <IconPlusOutlineMedium size={14} />
              </button>
            </Tooltip>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={continuable ? IMAGE_MEDIA_TYPES.join(',') : undefined}
              disabled={!canAcceptDrop}
              hidden
              onChange={onPickFiles}
            />
            <div className={css.modes}>
              {sessionId === undefined ? null : renderSlot('conversation.input.permission', { locked })}
              {sessionId === undefined ? null : renderSlot('conversation.input.plan', { locked })}
            </div>
            {input === undefined || sessionId === undefined
              ? null
              : renderSlot('conversation.input.left', {})}
          </div>
          <div className={clsx(css.trailing, activity && css.trailingActive)}>
            <div className={css.standardControls} hidden={activity}>
              {input === undefined || sessionId === undefined
                ? null
                : renderSlot('conversation.input.right', {})}
              {sessionId === undefined ? null : renderSlot('conversation.input.model', { locked: modelSeatLocked })}
            </div>
            {input === undefined || sessionId === undefined ? null : <div className={activity ? css.activityExpanded : css.activity}>
              {renderSlot('conversation.input.activity', { locked, onActiveChange: setActivity })}
            </div>}
            {interruptible && !cancelDenied && (
              <Tooltip label={t('input.stop')} shortcutKeys={stopKeys} side="top" delayMs={500} disabled={stopAction === undefined} portal>
                <button
                  type="button"
                  className={css.primary}
                  aria-label={t('input.stop')}
                  disabled={stopAction === undefined}
                  onMouseDown={keepFocus}
                  onClick={stopAction}
                >
                  <PrimaryIcon stop />
                </button>
              </Tooltip>
            )}
            {(primaryStops ? cancelDenied : promptDenied) ? null : (
              <Tooltip label={primaryStops ? t('input.stop') : primaryLabel} shortcutKeys={primaryStops ? stopKeys : undefined} side="top" delayMs={500} disabled={primaryDisabled} portal>
                {renderComposerPrimary({
                  label: primaryLabel, stop: primaryStops, retry: primaryRetries, sending,
                  disabled: primaryDisabled, keepFocus, onClick: onPrimary,
                })}
              </Tooltip>
            )}
          </div>
        </div>
      </div>
      <div className={css.dock} data-composer-dock>
        {variant === 'composer' && input !== undefined && sessionId !== undefined
          ? renderSlot('conversation.composer.dock', {})
          : null}
        {activity ? null : <ContextMeter useProjection={useProjection} t={t} Portal={Portal} />}
      </div>
    </div>
  )
})

/** Return a real button so Tooltip can attach its focus, pointer and ref bindings. */
export function renderComposerPrimary({ label, disabled, stop, sending, retry, keepFocus, onClick }: {
  label: string
  disabled: boolean
  stop: boolean
  sending?: boolean
  retry?: boolean
  keepFocus: (event: MouseEvent<HTMLButtonElement>) => void
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className={css.primary}
      aria-label={label}
      aria-busy={sending}
      data-sending={sending ? '' : undefined}
      disabled={disabled}
      onMouseDown={keepFocus}
      onClick={onClick}
    >
      {stop ? (
        <PrimaryIcon stop />
      ) : sending ? (
        <svg className={css.sendingSpinner} viewBox="0 0 16 16" width="16" height="16" aria-hidden>
          <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeOpacity="0.35" strokeWidth="2" />
          <path d="M8 2a6 6 0 0 1 6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      ) : retry ? (
        <IconTriangleRightFillRegular size={16} className={css.continueIcon} />
      ) : (
        <PrimaryIcon />
      )}
    </button>
  )
}

function PrimaryIcon({ stop }: { stop?: boolean }) {
  return stop ? (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
      <rect x="3" y="3" width="10" height="10" rx="3" fill="currentColor" />
    </svg>
  ) : (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
      <path d="M8.3125 0.980183C8.66767 1.0531 8.97902 1.20418 9.2627 1.43233C9.48724 1.61297 9.73029 1.85793 9.97949 2.10714L14.707 6.83468L13.293 8.24874L9 3.95577V15.0417H7V3.95577L2.70703 8.24874L1.29297 6.83468L6.02051 2.10714C6.26971 1.85793 6.51277 1.61297 6.7373 1.43233C6.97662 1.23986 7.28445 1.04402 7.6875 0.980183C7.8973 0.947006 8.1031 0.95516 8.3125 0.980183Z" fill="currentColor" />
    </svg>
  )
}
