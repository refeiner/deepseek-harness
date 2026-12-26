import { useCallback, useState } from 'react'
import type { TextNavigation } from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { MarqueeText, Menu, Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { RenameForm } from '../session-actions/RenameSession.tsx'
import { useSessionRow } from './Rows.tsx'
import row from './Rows.module.css'
import css from './WorkspaceBrowser.module.css'

type Props = PropsRuntime<'sidebar.workspaces'> & PropsLocale<'workspace'> & InjectFace<{
  hooks: { history: TextNavigation['history'] }
  actions: TextNavigation['actions']
}>

function TextRow({ id, title, temporary, selected, actions, t }: Pick<Props, 'actions' | 't'> & {
  id: string
  title: string
  temporary: boolean
  selected: boolean
}) {
  const [menu, setMenu] = useState(false)
  const [rename, setRename] = useState(false)
  const showMenu = useCallback(() => { setMenu(true) }, [])
  const closeMenu = useCallback(() => { setMenu(false) }, [])
  const startRename = useCallback(() => { setMenu(false); setRename(true) }, [])
  const closeRename = useCallback(() => { setRename(false) }, [])
  const remove = useCallback(() => {
    setMenu(false)
    if (window.confirm(actions.removeLabel + ' “' + title + '” ?')) actions.remove(id)
  }, [actions, id, title])
  const renameSession = useCallback((key: string, value: string) => actions.rename(key, value), [actions])
  const { rowProps, titleProps, onKeyDown } = useSessionRow({
    selected, menuOpen: menu, open: () => { actions.select(id) }, rename: temporary ? undefined : startRename,
  })
  return <>
    <div {...rowProps} aria-label={title} onKeyDown={onKeyDown}>
      <span className={row.slot} />
      <MarqueeText {...titleProps}>{title}</MarqueeText>
      {!temporary && <span className={row.rowActions} onClick={(event) => { event.stopPropagation() }}>
        <Menu open={menu} onClose={closeMenu} portal autoFocus
          anchor={<Button aria-haspopup="menu" aria-expanded={menu} aria-label={t('actions.session.aria', { name: title })}
            onClick={showMenu}>…</Button>}>
          <Button onClick={startRename}>{t('rename')}</Button>
          <Button onClick={remove}>{actions.removeLabel}</Button>
        </Menu>
      </span>}
    </div>
    {rename && <RenameForm request={{ sessionId: id, currentTitle: title }} renameSession={renameSession}
      onSettle={closeRename} t={t} />}
  </>
}

/** Text-only projection in the workspace browser's original scrolling seat. */
export function TextList({ useHistory, usePanelInfo, wide, useSectionScroller, actions, t }: Props) {
  const { items, active } = useHistory(value => value)
  const visible = usePanelInfo(info => info.activePanelId === null)
  const { bindScrollerRef } = useSectionScroller()
  if (!wide) return null
  return <div className={css.root}>
    <div ref={bindScrollerRef} className={css.listArea} data-sidebar-list-area="">
      <div className={css.list} role="tree">
        {items.map(({ id, title, group, temporary }, index) => <div key={id} role="none">
          {items[index - 1]?.group !== group && <div className={css.historyGroup}>{group}</div>}
          <TextRow {...{ id, title, actions, t }} selected={visible && id === active} temporary={!!temporary} />
        </div>)}
      </div>
    </div>
  </div>
}
