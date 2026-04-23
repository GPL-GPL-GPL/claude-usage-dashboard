import type { ReactNode } from 'react'
import styles from './Card.module.css'
import { InfoTooltip } from './InfoTooltip'

interface Props {
  title: string
  subtitle?: string
  children: ReactNode
  className?: string
  // When set, adds an (i) icon next to the title with a tooltip card.
  titleTipShort?: string
  titleTipBody?: string
}

export default function Card({
  title,
  subtitle,
  children,
  className,
  titleTipShort,
  titleTipBody
}: Props): JSX.Element {
  return (
    <section className={className ? `${styles.card} ${className}` : styles.card}>
      <div className={styles.header}>
        <h2 className={styles.title}>
          {title}
          {(titleTipShort || titleTipBody) && (
            <span style={{ marginLeft: 6 }}>
              <InfoTooltip title={title} short={titleTipShort} body={titleTipBody} />
            </span>
          )}
        </h2>
        {subtitle ? <span className={styles.subtitle}>{subtitle}</span> : null}
      </div>
      <div className={styles.body}>{children}</div>
    </section>
  )
}
