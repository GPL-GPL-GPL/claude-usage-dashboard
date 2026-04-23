import { useMemo, useState, type ReactNode } from 'react'
import styles from './DataTable.module.css'
import { HoverLabel, InfoTooltip } from './InfoTooltip'

export interface Column<T> {
  key: string
  label: string
  align?: 'left' | 'right'
  width?: number
  render: (row: T) => ReactNode
  sort?: (a: T, b: T) => number
  // Short hover copy for the column header (dotted underline + tooltip).
  tip?: string
  // Optional long-form copy; renders an (i) icon next to the header.
  tipBody?: string
}

interface Props<T> {
  rows: T[]
  columns: Column<T>[]
  defaultSortKey?: string
  rowKey: (row: T) => string
  emptyText?: string
}

export default function SortableTable<T>({
  rows,
  columns,
  defaultSortKey,
  rowKey,
  emptyText = 'No data'
}: Props<T>): JSX.Element {
  const [sortKey, setSortKey] = useState<string | null>(defaultSortKey ?? null)
  const [sortAsc, setSortAsc] = useState(false)

  const sortedRows = useMemo(() => {
    if (!sortKey) return rows
    const col = columns.find((c) => c.key === sortKey)
    if (!col?.sort) return rows
    const copy = [...rows]
    copy.sort(col.sort)
    return sortAsc ? copy : copy.reverse()
  }, [rows, columns, sortKey, sortAsc])

  const handleSort = (key: string): void => {
    const col = columns.find((c) => c.key === key)
    if (!col?.sort) return
    if (sortKey === key) {
      setSortAsc(!sortAsc)
    } else {
      setSortKey(key)
      setSortAsc(false)
    }
  }

  return (
    <div className={styles.wrapper}>
      <table className={styles.table}>
        <colgroup>
          {columns.map((col) => (
            <col key={col.key} style={col.width ? { width: col.width } : undefined} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {columns.map((col) => {
              const isActive = col.key === sortKey
              const alignClass = col.align === 'right' ? styles.num : undefined
              const classes = [
                alignClass,
                col.sort ? styles.sortable : undefined,
                isActive ? styles.sortActive : undefined
              ]
                .filter(Boolean)
                .join(' ')
              const labelNode = col.tip ? (
                <HoverLabel tip={col.tip}>{col.label}</HoverLabel>
              ) : (
                <span>{col.label}</span>
              )
              return (
                <th
                  key={col.key}
                  className={classes || undefined}
                  onClick={() => handleSort(col.key)}
                >
                  {labelNode}
                  {col.tipBody ? (
                    <InfoTooltip title={col.label} body={col.tipBody} />
                  ) : null}
                  {isActive ? (
                    <span className={styles.sortArrow}>{sortAsc ? '▲' : '▼'}</span>
                  ) : null}
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {sortedRows.length === 0 ? (
            <tr>
              <td className={styles.emptyRow} colSpan={columns.length}>
                {emptyText}
              </td>
            </tr>
          ) : (
            sortedRows.map((row) => (
              <tr key={rowKey(row)}>
                {columns.map((col) => (
                  <td key={col.key} className={col.align === 'right' ? styles.num : undefined}>
                    {col.render(row)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  )
}
