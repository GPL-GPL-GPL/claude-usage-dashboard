// Three small tooltip primitives sharing one portal-based card renderer.
//
//   <HoverLabel tip="short copy">Label</HoverLabel>
//     Wraps children in a span with a dotted underline. Shows a compact
//     text tooltip on hover/focus.
//
//   <InfoTooltip title="..." short="..." body="..." />
//     14px "i" glyph. Shows a card with title + paragraphs on hover.
//
//   <HoverCard content={<RichNode/>}>Trigger</HoverCard>
//     Wraps children with the dotted-underline affordance. Shows
//     arbitrary React content on hover. Card is interactive (cursor can
//     enter it to read without it vanishing) and has a short grace
//     period on hide so moving between trigger and card doesn't flicker.
//
// Cards always render in a portal at document.body with fixed
// coordinates so they can't be clipped by any parent overflow.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode
} from 'react'
import { createPortal } from 'react-dom'
import styles from './InfoTooltip.module.css'

// ---------------------------------------------------------------------------
// Positioning primitive (portal + fixed coords, measured after first paint)
// ---------------------------------------------------------------------------

interface PortalCardProps {
  anchor: HTMLElement | null
  children: ReactNode
  interactive?: boolean
  wide?: boolean
  onHoverEnter?: () => void
  onHoverLeave?: () => void
}

function PortalCard({
  anchor,
  children,
  interactive,
  wide,
  onHoverEnter,
  onHoverLeave
}: PortalCardProps): JSX.Element | null {
  const cardRef = useRef<HTMLDivElement>(null)
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null)

  useLayoutEffect(() => {
    if (!anchor || !cardRef.current) return
    const a = anchor.getBoundingClientRect()
    const c = cardRef.current.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const margin = 8

    // Prefer above; fall back below if there isn't room. Clamp to viewport.
    let top = a.top - c.height - margin
    if (top < margin) top = a.bottom + margin
    if (top + c.height > vh - margin) top = Math.max(margin, vh - margin - c.height)

    // Wide cards center to the viewport (the anchor cell is too narrow to be
    // a useful pivot at this width). Normal cards center on the anchor.
    let left = wide
      ? (vw - c.width) / 2
      : a.left + a.width / 2 - c.width / 2
    if (left < margin) left = margin
    if (left + c.width > vw - margin) left = vw - margin - c.width

    setCoords({ top, left })
  }, [anchor, wide])

  if (typeof document === 'undefined') return null

  return createPortal(
    <div
      ref={cardRef}
      role="tooltip"
      className={`${styles.card} ${coords ? styles.cardShown : ''} ${
        interactive ? styles.cardInteractive : ''
      } ${wide ? styles.cardWide : ''}`}
      style={{
        top: coords?.top ?? 0,
        left: coords?.left ?? 0,
        visibility: coords ? 'visible' : 'hidden'
      }}
      onMouseEnter={onHoverEnter}
      onMouseLeave={onHoverLeave}
    >
      {children}
    </div>,
    document.body
  )
}

// Shared dismissal: Escape key + any scroll.
function useDismiss(open: boolean, hide: () => void): void {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') hide()
    }
    const onScroll = (): void => hide()
    window.addEventListener('keydown', onKey)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [open, hide])
}

// Open/close controller with a short grace period so the cursor can move
// from the trigger into the card (or back) without the card flickering.
function useHoverOpen(delayMs = 120): {
  open: boolean
  show: () => void
  hide: () => void
} {
  const [open, setOpen] = useState(false)
  const timer = useRef<number | null>(null)

  const show = useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
    setOpen(true)
  }, [])

  const hide = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      setOpen(false)
      timer.current = null
    }, delayMs)
  }, [delayMs])

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
    },
    []
  )

  return { open, show, hide }
}

// ---------------------------------------------------------------------------
// HoverLabel — wraps label content with a dotted underline
// ---------------------------------------------------------------------------

interface HoverLabelProps {
  tip: string
  children: ReactNode
  style?: CSSProperties
}

export function HoverLabel({ tip, children, style }: HoverLabelProps): JSX.Element {
  const anchorRef = useRef<HTMLSpanElement>(null)
  const { open, show, hide } = useHoverOpen()
  useDismiss(open, hide)

  return (
    <span className={styles.wrap} style={style}>
      <span
        ref={anchorRef}
        className={styles.hoverLabel}
        tabIndex={0}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
      >
        {children}
      </span>
      {open && anchorRef.current && (
        <PortalCard anchor={anchorRef.current}>
          <span className={styles.short}>{tip}</span>
        </PortalCard>
      )}
    </span>
  )
}

// ---------------------------------------------------------------------------
// InfoTooltip — standalone (i) icon with title + body
// ---------------------------------------------------------------------------

interface InfoTooltipProps {
  title?: string
  short?: string
  body?: string
  ariaLabel?: string
}

export function InfoTooltip({
  title,
  short,
  body,
  ariaLabel
}: InfoTooltipProps): JSX.Element {
  const anchorRef = useRef<HTMLButtonElement>(null)
  const { open, show, hide } = useHoverOpen()
  useDismiss(open, hide)

  return (
    <span className={styles.wrap}>
      <button
        ref={anchorRef}
        type="button"
        className={styles.infoIcon}
        aria-label={ariaLabel ?? title ?? 'more info'}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
      >
        i
      </button>
      {open && anchorRef.current && (
        <PortalCard anchor={anchorRef.current}>
          {title && <p className={styles.title}>{title}</p>}
          {short && <p className={styles.short}>{short}</p>}
          {body && (
            <p className={styles.body} style={short ? { marginTop: 8 } : undefined}>
              {body}
            </p>
          )}
        </PortalCard>
      )}
    </span>
  )
}

// ---------------------------------------------------------------------------
// HoverCard — dotted-underline trigger + arbitrary React content card
// ---------------------------------------------------------------------------

interface HoverCardProps {
  content: ReactNode
  children: ReactNode
  className?: string
  style?: CSSProperties
  wide?: boolean
}

export function HoverCard({
  content,
  children,
  className,
  style,
  wide
}: HoverCardProps): JSX.Element {
  const anchorRef = useRef<HTMLSpanElement>(null)
  const { open, show, hide } = useHoverOpen()
  useDismiss(open, hide)

  return (
    <span className={styles.wrap} style={style}>
      <span
        ref={anchorRef}
        className={`${styles.hoverLabel} ${className ?? ''}`}
        tabIndex={0}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
      >
        {children}
      </span>
      {open && anchorRef.current && (
        <PortalCard
          anchor={anchorRef.current}
          interactive
          wide={wide}
          onHoverEnter={show}
          onHoverLeave={hide}
        >
          {content}
        </PortalCard>
      )}
    </span>
  )
}
