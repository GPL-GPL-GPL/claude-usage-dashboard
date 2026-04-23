import { useEffect } from 'react'
import { useAppStore } from './state/store'
import Shell from './components/Shell'

export default function App(): JSX.Element {
  const refresh = useAppStore((s) => s.refresh)

  useEffect(() => {
    refresh()
  }, [refresh])

  return <Shell />
}
