import { useMemo } from 'react'
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts'
import type { UsageReport } from '@shared/types'
import { formatTokens } from '../lib/format'

interface Props {
  report: UsageReport
}

const COLORS = [
  'var(--color-chart-1)',
  'var(--color-chart-2)',
  'var(--color-chart-3)',
  'var(--color-chart-4)'
]

export default function TokenMixChart({ report }: Props): JSX.Element {
  const t = report.totals
  const data = useMemo(
    () => [
      { name: 'Cache read', value: t.cache_read_tokens },
      { name: 'Cache write', value: t.cache_write_tokens },
      { name: 'Output', value: t.output_tokens },
      { name: 'Input (fresh)', value: t.input_tokens }
    ],
    [t]
  )
  const total = data.reduce((sum, d) => sum + d.value, 0)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ width: '100%', height: 200 }}>
        <ResponsiveContainer>
          <PieChart>
            <Pie
              data={data}
              dataKey="value"
              nameKey="name"
              cx="50%"
              cy="50%"
              innerRadius={60}
              outerRadius={86}
              stroke="var(--color-bg-1)"
              strokeWidth={2}
              paddingAngle={1}
            >
              {data.map((_, i) => (
                <Cell key={i} fill={COLORS[i % COLORS.length]} />
              ))}
            </Pie>
            <Tooltip
              formatter={(v: number, name: string) => [formatTokens(v), name]}
            />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <ul
        style={{
          listStyle: 'none',
          padding: 0,
          margin: 0,
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: '8px 16px',
          fontSize: 12
        }}
      >
        {data.map((d, i) => {
          const pct = total > 0 ? ((d.value / total) * 100).toFixed(1) : '0.0'
          return (
            <li
              key={d.name}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                color: 'var(--color-text-muted)'
              }}
            >
              <span
                style={{
                  display: 'inline-block',
                  width: 8,
                  height: 8,
                  borderRadius: 2,
                  background: COLORS[i]
                }}
              />
              <span style={{ flex: 1 }}>{d.name}</span>
              <span
                style={{
                  color: 'var(--color-text)',
                  fontVariantNumeric: 'tabular-nums'
                }}
              >
                {pct}%
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
