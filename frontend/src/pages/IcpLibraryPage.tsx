import { Link } from 'react-router-dom'
import { Button } from '@carbon/react'
import { ArrowLeft } from '@carbon/icons-react'
import { IcpRecords } from '@/components/targets/IcpRecords'

export function IcpLibraryPage() {
  return (
    <div className="vl-page">
      <div className="vl-page-header">
        <h1 className="vl-title">ICP 备案库</h1>
        <Button as={Link} to="/targets" kind="ghost" size="md" renderIcon={ArrowLeft}>
          返回目标企业
        </Button>
      </div>
      <IcpRecords />
    </div>
  )
}
