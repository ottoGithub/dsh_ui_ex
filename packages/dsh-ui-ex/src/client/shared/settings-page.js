/**
 * Plugin-page switches shown above the component list. The page stays
 * available even when every feature is off; each change is written through the
 * Host's live settings form.
 */
function registerUiExSettings(ctx, React) {
  const NS = 'ui-ex.settings'
  const h = React.createElement
  const PACKAGE_NAME = '@local/dsh-ui-ex'
  const locales = {
    zh: {
      summary: '管理工作区排序置顶、资源管理器入口和新窗口打开。',
      title: '功能开关',
      intro: '选择要启用的功能。修改会立即保存并生效。',
      loading: '正在读取配置…',
      unavailable: '当前配置暂不可用，请确认插件已启用并重新打开此页面。',
      readonly: '当前配置不可写，请检查是否有更高优先级配置覆盖。',
      failed: '保存失败，配置未修改。请稍后重试。',
      on: '已开启',
      off: '已关闭',
      windowsOnly: '仅 Windows 可用',
      autoInstall: '首次使用时自动注册资源管理器右键菜单',
      autoInstallHint: '关闭后，仍可在启用该功能时手动运行安装脚本。',
      'feature.workspace-recency.title': '工作区排序与置顶',
      'feature.workspace-recency.description': '按最近会话活动自动排序工作区，并允许在右键菜单或「⋯」菜单中置顶。',
      'feature.open-in-dsh.title': '资源管理器右键打开文件夹',
      'feature.open-in-dsh.description': '在 Windows 资源管理器右键菜单中打开当前 DSH 的工作区。',
      'feature.open-in-new-window.title': '在新窗口打开',
      'feature.open-in-new-window.description': '在独立的本机应用窗口中打开工作区或会话，并与原窗口共用 DSH 后端。',
    },
    en: {
      summary: 'Choose which DSH UI enhancements are active.',
      title: 'Feature switches',
      intro: 'Choose which features to enable. Changes save and apply immediately.',
      loading: 'Reading configuration…',
      unavailable: 'Configuration is unavailable. Make sure the plugin is enabled, then reopen this page.',
      readonly: 'This configuration is read-only because a higher-priority layer overrides it.',
      failed: 'Could not save. The configuration was not changed. Try again.',
      on: 'On',
      off: 'Off',
      windowsOnly: 'Windows only',
      autoInstall: 'Register the Explorer context menu automatically on first use',
      autoInstallHint: 'When off, you can still run the installer manually while the feature is enabled.',
      'feature.workspace-recency.title': 'Workspace sorting and pinning',
      'feature.workspace-recency.description': 'Sort workspaces by recent session activity and pin them from the context or more menu.',
      'feature.open-in-dsh.title': 'Open folders from Explorer',
      'feature.open-in-dsh.description': 'Open a folder as a DSH workspace from the Windows Explorer context menu.',
      'feature.open-in-new-window.title': 'Open in new window',
      'feature.open-in-new-window.description': 'Open a workspace or session in a separate local app window connected to the same DSH Host.',
    },
  }
  const featureRows = {
    'workspace-recency': { windowsOnly: false },
    'open-in-dsh': { windowsOnly: true },
    'open-in-new-window': { windowsOnly: true },
  }
  let formController
  const unavailableController = {
    getSnapshot: () => ({ status: 'unavailable', value: undefined, revision: undefined, writable: false }),
    subscribe: () => () => {},
    mutate: async () => false,
  }
  const platform = typeof navigator === 'undefined' ? '' : navigator.userAgentData?.platform || navigator.platform || navigator.userAgent || ''
  const windows = /^Win/u.test(platform) || /Windows/u.test(platform)

  for (const [locale, dict] of Object.entries(locales)) {
    ctx.effect(() => ctx.locale.register(NS, locale, dict), `ui-ex: settings ${locale}`)
  }
  const t = ctx.locale.bind(NS)

  const style = [
    '.ui-ex-settings { color: var(--dsw-alias-label-primary); max-width: 680px; padding: 4px 0 12px; }',
    '.ui-ex-settings h4 { font-size: 15px; font-weight: 600; line-height: 22px; margin: 0 0 4px; }',
    '.ui-ex-settings__intro, .ui-ex-settings__hint { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; margin: 0; }',
    '.ui-ex-settings__list { margin-top: 16px; border-top: 1px solid var(--dsw-alias-border-l1); }',
    '.ui-ex-settings__row { display: flex; align-items: flex-start; justify-content: space-between; gap: 24px; padding: 14px 0; border-bottom: 1px solid var(--dsw-alias-border-l1); }',
    '.ui-ex-settings__copy { min-width: 0; }',
    '.ui-ex-settings__title { display: block; font-size: 13px; font-weight: 600; line-height: 20px; }',
    '.ui-ex-settings__desc { display: block; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; margin-top: 3px; }',
    '.ui-ex-settings__meta { color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; margin-top: 4px; display: block; }',
    '.ui-ex-settings__sub { padding: 10px 0 12px 18px; border-bottom: 1px solid var(--dsw-alias-border-l1); }',
    '.ui-ex-settings__sub .ui-ex-settings__title { font-weight: 500; }',
    '.ui-ex-settings__switch { position: relative; flex: 0 0 auto; width: 36px; height: 20px; border: 0; border-radius: 10px; padding: 0; margin-top: 1px; background: var(--dsw-alias-border-l2); cursor: pointer; transition: background .15s ease; }',
    '.ui-ex-settings__switch[aria-checked="true"] { background: var(--dsw-alias-brand-primary); }',
    '.ui-ex-settings__switch:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }',
    '.ui-ex-settings__switch:disabled { opacity: .5; cursor: default; }',
    '.ui-ex-settings__thumb { position: absolute; top: 3px; left: 3px; width: 14px; height: 14px; border-radius: 50%; background: var(--dsw-alias-bg-base); transition: transform .15s ease; }',
    '.ui-ex-settings__switch[aria-checked="true"] .ui-ex-settings__thumb { transform: translateX(16px); }',
    '.ui-ex-settings__status { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; margin: 12px 0 0; }',
    '.ui-ex-settings__error { color: var(--dsw-alias-state-error-primary); font-size: 12px; line-height: 18px; margin: 12px 0 0; }',
    '.ui-ex-settings__sub .ui-ex-settings__switch { width: 30px; height: 18px; margin-top: 0; }',
    '.ui-ex-settings__sub .ui-ex-settings__thumb { width: 12px; height: 12px; }',
    '.ui-ex-settings__sub .ui-ex-settings__switch[aria-checked="true"] .ui-ex-settings__thumb { transform: translateX(12px); }',
    '@media (prefers-reduced-motion: reduce) { .ui-ex-settings__switch, .ui-ex-settings__thumb { transition: none; } }',
  ].join('\n')

  function featureValue(value, id) {
    const entries = value?.features
    const entry = entries?.[id]
    return entry === undefined ? true : entry
  }

  function enabledOf(value) {
    return typeof value === 'boolean' ? value : value && typeof value === 'object' ? value.enabled !== false : true
  }

  function autoInstallOf(value) {
    return value && typeof value === 'object' && typeof value.autoInstall === 'boolean' ? value.autoInstall : true
  }

  function Switch({ checked, disabled, label, onToggle }) {
    return h('button', {
      type: 'button', role: 'switch', className: 'ui-ex-settings__switch',
      'aria-checked': checked, 'aria-label': label, disabled, onClick: () => onToggle(!checked),
    }, h('span', { className: 'ui-ex-settings__thumb', 'aria-hidden': true }))
  }

  function SettingsForm({ state, mutate: send }) {
    const [busy, setBusy] = React.useState(null)
    const [error, setError] = React.useState(false)
    const ready = state?.status === 'ready' && state.value !== undefined
    const writable = ready && state.writable === true && typeof state.revision === 'number'
    const featureIds = ready
      ? [
          ...Object.keys(featureRows),
          ...Object.keys(state.value.features ?? {}).filter(id => !Object.hasOwn(featureRows, id)),
        ].filter(id => Object.hasOwn(state.value.features ?? {}, id))
      : []

    const mutate = async (id, next) => {
      if (!writable || busy !== null) return
      setBusy(id)
      setError(false)
      try {
        const accepted = await send([{ op: 'set', path: ['features', id], value: next }], state.revision)
        if (!accepted) {
          setError(true)
          return
        }
        if (typeof window !== 'undefined') window.dispatchEvent(new Event('ui-ex:config-changed'))
      } catch {
        setError(true)
      } finally {
        setBusy(null)
      }
    }

    const toggleFeature = (id, enabled) => {
      const current = featureValue(state.value, id)
      const next = current !== null && typeof current === 'object' && !Array.isArray(current)
        ? { ...current, enabled }
        : enabled
      return mutate(id, next)
    }

    const toggleAutoInstall = (enabled) => {
      const current = featureValue(state.value, 'open-in-dsh')
      const next = current !== null && typeof current === 'object' && !Array.isArray(current)
        ? { ...current, enabled: true, autoInstall: enabled }
        : { enabled: true, autoInstall: enabled }
      return mutate('open-in-dsh', next)
    }

    let status = null
    if (!ready) status = t(state?.status === 'unavailable' ? 'unavailable' : 'loading')
    else if (!writable) status = t('readonly')

    return h('section', { className: 'ui-ex-settings', 'aria-labelledby': 'ui-ex-settings-title' },
      h('style', null, style),
      h('h4', { id: 'ui-ex-settings-title' }, t('title')),
      h('p', { className: 'ui-ex-settings__intro' }, t('intro')),
      ready && h('div', { className: 'ui-ex-settings__list' }, featureIds.map((id) => {
        const row = { id, windowsOnly: featureRows[id]?.windowsOnly === true, known: Object.hasOwn(featureRows, id) }
        const raw = featureValue(state.value, row.id)
        const enabled = enabledOf(raw)
        const supported = !row.windowsOnly || windows
        const disabled = !writable || busy !== null || !supported
        const title = row.known ? t(`feature.${row.id}.title`) : row.id
        const description = row.known ? t(`feature.${row.id}.description`) : ''
        const sub = row.id === 'open-in-dsh' && enabled && supported
        const nodes = [
          h('div', { className: 'ui-ex-settings__row', key: row.id },
            h('div', { className: 'ui-ex-settings__copy' },
              h('span', { className: 'ui-ex-settings__title' }, title),
              description !== '' && h('span', { className: 'ui-ex-settings__desc' }, description),
              !supported && h('span', { className: 'ui-ex-settings__meta' }, t('windowsOnly')),
            ),
            h(Switch, {
              checked: enabled, disabled, label: `${title} (${t(enabled ? 'on' : 'off')})`,
              onToggle: value => { void toggleFeature(row.id, value) },
            }),
          ),
        ]
        if (sub) {
          const auto = autoInstallOf(raw)
          nodes.push(h('div', { className: 'ui-ex-settings__sub', key: `${row.id}-auto` },
            h('div', { className: 'ui-ex-settings__row', style: { borderBottom: 0, paddingBottom: 0 } },
              h('div', { className: 'ui-ex-settings__copy' },
                h('span', { className: 'ui-ex-settings__title' }, t('autoInstall')),
                h('span', { className: 'ui-ex-settings__hint' }, t('autoInstallHint')),
              ),
              h(Switch, {
                checked: auto, disabled: !writable || busy !== null,
                label: `${t('autoInstall')} (${t(auto ? 'on' : 'off')})`,
                onToggle: value => { void toggleAutoInstall(value) },
              }),
            ),
          ))
        }
        return nodes
      })),
      status !== null && h('p', { className: 'ui-ex-settings__status', role: 'status' }, status),
      error && h('p', { className: 'ui-ex-settings__error', role: 'alert' }, t('failed')),
    )
  }

  function SettingsView({ t: translate, view }) {
    const controller = formController ?? unavailableController
    const [state, setState] = React.useState(() => controller.getSnapshot())
    React.useEffect(() => controller.subscribe(() => { setState(controller.getSnapshot()) }), [])
    if (view === 'summary') return translate('summary')
    return h(SettingsForm, {
      state,
      mutate: (ops, revision) => controller.mutate(ops, revision),
      t: translate,
    })
  }

  ctx.inject(['configForms'], (inner) => {
    const controller = inner.configForms.get('ui-ex')
    formController = controller
    inner.slots.inject('plugins.bundle.config', () => inner.slots.register({
      name: 'plugins.bundle.config', key: PACKAGE_NAME, locale: NS,
      inject: () => ({ t }),
    }, SettingsView))
  })
}
