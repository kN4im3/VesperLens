import { Select, SelectItem } from '@carbon/react'
import { CheckmarkFilled, PendingFilled, SubtractAlt, WarningFilled } from '@carbon/icons-react'
import type { ProjectAsset } from '@/types'

export const STATUS_OPTIONS = [
  { value: 'pending', label: '待核查', icon: PendingFilled, tone: 'info' },
  { value: 'critical', label: '高危暴露', icon: WarningFilled, tone: 'error' },
  { value: 'resolved', label: '已处置', icon: CheckmarkFilled, tone: 'success' },
  { value: 'ignored', label: '已加白', icon: SubtractAlt, tone: 'muted' },
]

/** The disposition of an asset: shape, colour and words; a select for those who may change it. */
export function StatusField({
  asset,
  id,
  editable,
  pending = false,
  onChange,
}: {
  asset: ProjectAsset
  id: string
  editable: boolean
  pending?: boolean
  onChange: (status: string) => void
}) {
  const option = STATUS_OPTIONS.find((o) => o.value === asset.status)
  const Icon = option?.icon ?? SubtractAlt
  return (
    <div className={`vl-status vl-status--${option?.tone ?? 'muted'}`}>
      <Icon size={16} aria-hidden />
      {editable ? (
        <Select
          id={id}
          size="sm"
          labelText={`${asset.ip}:${asset.port} 的处置状态`}
          hideLabel
          value={asset.status}
          disabled={pending}
          onChange={(e: React.ChangeEvent<HTMLSelectElement>) => onChange(e.target.value)}
        >
          {STATUS_OPTIONS.map((o) => (
            <SelectItem key={o.value} value={o.value} text={o.label} />
          ))}
        </Select>
      ) : (
        <span>{option?.label ?? asset.status}</span>
      )}
    </div>
  )
}
