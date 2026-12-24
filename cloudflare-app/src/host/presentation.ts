import { native } from './bridge'
import styles from './ios.css?inline'

// Host detection runs once per document, before the first React render. Keep
// the browser viewport and stylesheet unchanged, even with a partial bridge.
if (native) {
  const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')!
  viewport.content += ', minimum-scale=1, viewport-fit=cover'
  const style = document.createElement('style')
  style.textContent = styles
  document.head.append(style)

  // WebKit can pan the visible viewport as well as shrink it when editing.
  // Count only the part below that viewport, not the pan above it.
  const visible = window.visualViewport
  if (visible) {
    const update = () => {
      const bottom = Math.max(0, window.innerHeight - visible.height - visible.offsetTop)
      const root = document.documentElement.style
      root.setProperty('--pan', visible.offsetTop + 'px')
      root.setProperty('--keyboard', bottom + 'px')
    }
    visible.addEventListener('resize', update)
    visible.addEventListener('scroll', update)
    update()
  }
}
