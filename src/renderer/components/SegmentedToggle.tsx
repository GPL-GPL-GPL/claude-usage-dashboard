// Generic segmented control. Used for the source filter, the global
// descriptions verbosity, and per-chart metric pickers. Keeps the same
// visual language everywhere a multi-state toggle appears.

import styles from './SegmentedToggle.module.css'

export interface SegmentedOption<K extends string> {
  key: K
  label: string
  disabled?: boolean
  title?: string
}

interface Props<K extends string> {
  options: ReadonlyArray<SegmentedOption<K>>
  active: K
  onChange: (key: K) => void
  ariaLabel?: string
  size?: 'normal' | 'small'
}

export default function SegmentedToggle<K extends string>({
  options,
  active,
  onChange,
  ariaLabel,
  size = 'normal'
}: Props<K>): JSX.Element {
  return (
    <div
      className={size === 'small' ? `${styles.toggle} ${styles.toggleSmall}` : styles.toggle}
      role="tablist"
      aria-label={ariaLabel}
    >
      {options.map(({ key, label, disabled, title }) => {
        const isActive = active === key
        return (
          <button
            key={key}
            role="tab"
            aria-selected={isActive}
            disabled={disabled}
            title={title}
            className={
              isActive
                ? `${styles.toggleButton} ${styles.toggleButtonActive}`
                : styles.toggleButton
            }
            onClick={() => onChange(key)}
          >
            {label}
          </button>
        )
      })}
    </div>
  )
}
