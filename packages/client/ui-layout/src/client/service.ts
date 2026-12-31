/**
 * Exposes root store actions for panel selection and geometry. Session selection stays with the sessions
 * service.
 * @see [Understand the implementation](../../README.md#understand-the-implementation)
 */
import type { BoundActions, HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { createLayoutStore } from './stores.ts'

/** Identity shared by a sidebar panel entry and its main-slot occupant. */
export type MainPanelId = Branded<'MainPanelId'>

/** Root-scoped navigation state exposed to panel-aware components. */
export interface PanelInfo {
  /** Selected global panel; null displays the current Conversation. */
  readonly activePanelId: MainPanelId | null
}

/** The layout store's bound action set (framework-baked, draft params peeled). */
export type PanelActions = BoundActions<ReturnType<typeof createLayoutStore>>

/**
 * Decides whether the active panel may be left; resolving false keeps it.
 * Rejection also keeps the panel and is reported as an uncaught error.
 */
export type PanelLeaveGuard = () => Promise<boolean>

/** Panel navigation and geometry actions exposed through ctx.layout. */
export interface ILayout {
  /** Selected central panel from the same root store used by `usePanelInfo`. */
  readonly panelInfo: HostObservable<PanelInfo>
  /**
   * Select a global central panel without changing the current Session.
   * @param panelId - registered main key, or null to show the Conversation.
   * @throws if the selected main key is not registered; preserves the current selection.
   */
  selectPanel(panelId: MainPanelId | null): void
  /**
   * Ask a main panel's owner before another panel or the Conversation replaces it.
   * Panels without a guard switch immediately as before. While a guarded switch is
   * pending, later selections only replace its target.
   * @param panelId - the guarded main key.
   * @param guard - resolves true to leave the panel.
   * @returns a disposer that removes this guard.
   * @throws if the panel already has a guard.
   */
  guardPanel(panelId: MainPanelId, guard: PanelLeaveGuard): () => void
  /**
   * Start an asynchronous navigation, superseding any earlier pending navigation.
   * @returns a signal aborted by the next navigation or layout disposal; check it before committing UI state.
   */
  beginNavigation(): AbortSignal
  /** Toggle the sidebar panel (closed ⟷ contract default width). */
  toggleSidebar(): void
  /**
   * Report the right panel's presentation without changing its expanded state.
   * @param track - whether the normal panel width reserves a grid track,
   *   including beneath a fullscreen overlay.
   * @param fullscreen - whether the panel covers the frame and hides its outer
   *   resize handle; independent of the underlying grid track.
   * @param instant - true drops the frame's track transition, including one in
   *   progress, for a report that replaces the layout without the panel
   *   opening; omitted or false leaves the choice to the frame, which still
   *   installs a fullscreen exit at once.
   */
  openRightbar(track: boolean, fullscreen: boolean, instant?: boolean): void
  /**
   * Report the right panel as hidden: no track, no handle.
   * @param instant - true drops the frame's track transition, including one in
   *   progress, for a report that replaces the layout without the panel
   *   closing; omitted or false leaves the choice to the frame, which still
   *   installs a fullscreen exit at once.
   */
  closeRightbar(instant?: boolean): void
}

/** Cross-plugin panel-action face (ctx.layout). */
export class LayoutController implements ILayout {
  private navigation = new AbortController()
  private readonly guards = new Map<MainPanelId, PanelLeaveGuard>()
  private pendingLeave: { target: MainPanelId | null } | undefined

  /**
   * @param panels - actions of the instance shared with the root entry.
   * @param hasMainPanel - checks the live main-slot registry for a panel id.
   * @param panelInfo - root store's shared central-panel selection source.
   */
  constructor(
    private readonly panels: PanelActions,
    private readonly hasMainPanel: (id: MainPanelId) => boolean,
    readonly panelInfo: HostObservable<PanelInfo>,
  ) {}

  /** Select a global panel or return to the Conversation. */
  selectPanel(panelId: MainPanelId | null): void {
    if (panelId !== null && !this.hasMainPanel(panelId)) {
      throw new Error(`layout.selectPanel: main panel "${panelId}" is not registered`)
    }
    if (this.pendingLeave) {
      this.pendingLeave.target = panelId
      return
    }
    const active = this.panelInfo.getSnapshot().activePanelId
    const guard = active === null || active === panelId ? undefined : this.guards.get(active)
    if (!guard) {
      this.navigation.abort()
      this.panels.selectPanel(panelId)
      return
    }
    const pending = { target: panelId }
    this.pendingLeave = pending
    void guard().catch((error: unknown) => {
      globalThis.reportError(error)
      return false
    }).then((leave) => {
      this.pendingLeave = undefined
      // The guard may outlive a disposal or a selection made by the store's own owner.
      if (!leave || this.panelInfo.getSnapshot().activePanelId !== active) return
      if (pending.target !== null && !this.hasMainPanel(pending.target)) return
      this.navigation.abort()
      this.panels.selectPanel(pending.target)
    })
  }

  /** Register the active panel owner's leave check. */
  guardPanel(panelId: MainPanelId, guard: PanelLeaveGuard): () => void {
    if (this.guards.has(panelId)) throw new Error(`layout.guardPanel: main panel "${panelId}" already has a guard`)
    this.guards.set(panelId, guard)
    return () => {
      if (this.guards.get(panelId) === guard) this.guards.delete(panelId)
    }
  }

  /** @returns the new pending navigation's cancellation signal. */
  beginNavigation(): AbortSignal {
    this.navigation.abort()
    this.navigation = new AbortController()
    return this.navigation.signal
  }

  /** Invalidate pending navigations when the layout owner is unloaded. */
  dispose(): void {
    this.navigation.abort()
  }

  /** Toggle the sidebar panel (closed ⟷ contract default width). */
  toggleSidebar(): void {
    this.panels.toggleSidebar()
  }

  /** Report the right panel's track and fullscreen presentation. */
  openRightbar(track: boolean, fullscreen: boolean, instant?: boolean): void {
    this.panels.openRightbar(track, fullscreen, instant)
  }

  /** Report the right panel as hidden: no track, no handle. */
  closeRightbar(instant?: boolean): void {
    this.panels.closeRightbar(instant)
  }
}
