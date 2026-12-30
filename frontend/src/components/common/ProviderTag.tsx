import { Tag } from '@carbon/react'

const COLORS: Record<string, 'cyan' | 'purple' | 'teal'> = { quake: 'cyan', zoomeye: 'purple', fofa: 'teal' }

/** The engine a row came from, colour-coded the same way everywhere. */
export function ProviderTag({ provider, label }: { provider: string; label?: string }) {
  return (
    <Tag type={COLORS[provider] ?? 'gray'} size="sm">
      {label ?? provider}
    </Tag>
  )
}
