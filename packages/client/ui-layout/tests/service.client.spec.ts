import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { describe, expect, it, vi } from 'vitest'
import { LayoutController } from '../src/client/service.ts'
import type { MainPanelId, PanelActions } from '../src/client/service.ts'

function fakePanels(): PanelActions {
  return {
    selectPanel: vi.fn(),
    retainMainPanels: vi.fn(),
    setSidebar: vi.fn(),
    toggleSidebar: vi.fn(),
    setViewportWidth: vi.fn(),
    setRightbar: vi.fn(),
    openRightbar: vi.fn(),
    closeRightbar: vi.fn(),
  }
}

const settle = () => new Promise(resolve => setTimeout(resolve))

describe('LayoutController', () => {
  it('forwards right column transitions to the constructor-supplied actions', () => {
    const panels = fakePanels()
    const service = new LayoutController(panels, () => true, createSnapshotStore({ activePanelId: null }))

    service.openRightbar(true, false, false)
    service.openRightbar(true, true, false)
    service.openRightbar(false, true, true)
    service.closeRightbar(true)

    expect(panels.openRightbar).toHaveBeenNthCalledWith(1, true, false, false)
    expect(panels.openRightbar).toHaveBeenNthCalledWith(2, true, true, false)
    expect(panels.openRightbar).toHaveBeenNthCalledWith(3, false, true, true)
    expect(panels.closeRightbar).toHaveBeenCalledExactlyOnceWith(true)
    // The drag width stays the frame's own business, never the caller's.
    expect(panels.setRightbar).not.toHaveBeenCalled()
  })

  it('can toggle the sidebar immediately after construction', () => {
    const panels = fakePanels()
    const service = new LayoutController(panels, () => true, createSnapshotStore({ activePanelId: null }))

    service.toggleSidebar()

    expect(panels.toggleSidebar).toHaveBeenCalledTimes(1)
    expect(panels.setSidebar).not.toHaveBeenCalled()
  })

  it('forwards panel selection and returning to the Conversation without changing geometry', () => {
    const panels = fakePanels()
    const service = new LayoutController(panels, () => true, createSnapshotStore({ activePanelId: null }))
    const panelId = 'panel-a' as MainPanelId
    service.selectPanel(panelId)
    service.selectPanel(panelId)
    service.selectPanel(null)
    expect(panels.selectPanel).toHaveBeenNthCalledWith(1, panelId)
    expect(panels.selectPanel).toHaveBeenNthCalledWith(2, panelId)
    expect(panels.selectPanel).toHaveBeenNthCalledWith(3, null)
    expect(panels.toggleSidebar).not.toHaveBeenCalled()
    expect(panels.openRightbar).not.toHaveBeenCalled()
    expect(panels.closeRightbar).not.toHaveBeenCalled()
  })

  it('keeps separately constructed controllers bound to their own instances', () => {
    const first = fakePanels()
    const second = fakePanels()
    const firstService = new LayoutController(first, () => true, createSnapshotStore({ activePanelId: null }))
    const secondService = new LayoutController(second, () => true, createSnapshotStore({ activePanelId: null }))
    firstService.toggleSidebar()
    expect(first.toggleSidebar).toHaveBeenCalledTimes(1)
    expect(second.toggleSidebar).not.toHaveBeenCalled()
    secondService.closeRightbar()
    expect(first.closeRightbar).not.toHaveBeenCalled()
    expect(second.closeRightbar).toHaveBeenCalledTimes(1)
  })

  it('rejects an absent main entry without changing selection or cancelling pending navigation', () => {
    const panels = fakePanels()
    const present = new Set(['panel-a'])
    const service = new LayoutController(panels, id => present.has(id), createSnapshotStore({ activePanelId: null }))
    service.selectPanel('panel-a' as MainPanelId)
    const navigation = service.beginNavigation()
    present.delete('panel-a')
    expect(() => { service.selectPanel('panel-a' as MainPanelId) }).toThrow('main panel "panel-a" is not registered')
    expect(panels.selectPanel).toHaveBeenCalledOnce()
    expect(navigation.aborted).toBe(false)
    service.selectPanel(null)
    expect(navigation.aborted).toBe(true)
  })

  it('supersedes asynchronous navigation on another request, any valid selection, and disposal', () => {
    const service = new LayoutController(fakePanels(), () => true, createSnapshotStore({ activePanelId: null }))
    const first = service.beginNavigation()
    const second = service.beginNavigation()
    expect(first.aborted).toBe(true)
    expect(second.aborted).toBe(false)
    service.selectPanel('panel-a' as MainPanelId)
    expect(second.aborted).toBe(true)
    const repeated = service.beginNavigation()
    service.selectPanel('panel-a' as MainPanelId)
    expect(repeated.aborted).toBe(true)
    const pending = service.beginNavigation()
    service.dispose()
    expect(pending.aborted).toBe(true)
    service.dispose()
  })

  it('asks the active panel guard before leaving and keeps unguarded panels immediate', async () => {
    const panels = fakePanels()
    const info = createSnapshotStore<{ activePanelId: MainPanelId | null }>({ activePanelId: null })
    vi.mocked(panels.selectPanel).mockImplementation((activePanelId) => { info.set({ activePanelId }) })
    const service = new LayoutController(panels, () => true, info)
    const guarded = 'guarded' as MainPanelId
    const other = 'other' as MainPanelId
    let answer!: (leave: boolean) => void
    const guard = vi.fn(() => new Promise<boolean>((resolve) => { answer = resolve }))
    const dispose = service.guardPanel(guarded, guard)
    expect(() => service.guardPanel(guarded, guard)).toThrow()

    service.selectPanel(guarded)
    expect(info.getSnapshot().activePanelId).toBe(guarded)
    service.selectPanel(guarded)
    expect(guard).not.toHaveBeenCalled()

    service.selectPanel(other)
    service.selectPanel(null)
    expect(guard).toHaveBeenCalledTimes(1)
    answer(false)
    await settle()
    expect(info.getSnapshot().activePanelId).toBe(guarded)
    service.selectPanel(other)
    expect(guard).toHaveBeenCalledTimes(2)
    answer(true)
    await settle()
    expect(info.getSnapshot().activePanelId).toBe(other)

    service.selectPanel(guarded)
    dispose()
    service.selectPanel(null)
    expect(info.getSnapshot().activePanelId).toBeNull()
    expect(guard).toHaveBeenCalledTimes(2)
  })

  it('keeps the panel and reports a failing guard', async () => {
    const panels = fakePanels()
    const info = createSnapshotStore<{ activePanelId: MainPanelId | null }>({ activePanelId: 'guarded' as MainPanelId })
    const service = new LayoutController(panels, () => true, info)
    const failure = new Error('guard failed')
    const reported = vi.fn()
    vi.stubGlobal('reportError', reported)
    service.guardPanel('guarded' as MainPanelId, () => Promise.reject(failure))
    service.selectPanel(null)
    await settle()
    expect(reported).toHaveBeenCalledWith(failure)
    expect(panels.selectPanel).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
})
