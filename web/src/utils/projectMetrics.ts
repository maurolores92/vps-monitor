import type { ContainerMetric, HostSummary } from '../types/monitor'

export interface ProjectConsumptionSummary {
  project: string
  containersTotal: number
  containersRunning: number
  containersStopped: number
  cpuPercent: number
  cpuShareOfHostPercent: number
  ramUsedMb: number
  ramShareOfHostPercent: number
  netRxMb: number
  netTxMb: number
  blockReadMb: number
  blockWriteMb: number
  pids: number
}

function round2(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.round((value + Number.EPSILON) * 100) / 100
}

export function formatMbOrGb(mb: number): string {
  if (mb >= 1024) {
    return `${(mb / 1024).toFixed(2)} GB`
  }
  return `${mb.toFixed(0)} MB`
}

export function getUsageColor(percent: number): 'success' | 'warning' | 'error' {
  if (percent >= 85) return 'error'
  if (percent >= 65) return 'warning'
  return 'success'
}

export function formatContainerImage(image?: string | null): string | null {
  const clean = String(image || '').trim()
  if (!clean) return null
  if (/^sha256:[a-f0-9]{16,}$/i.test(clean)) {
    return null
  }
  return clean
}

export function summarizeProjects(
  containers: ContainerMetric[],
  host: HostSummary,
): ProjectConsumptionSummary[] {
  const byProject = new Map<
    string,
    {
      containersTotal: number
      containersRunning: number
      containersStopped: number
      cpuPercent: number
      ramUsedMb: number
      netRxMb: number
      netTxMb: number
      blockReadMb: number
      blockWriteMb: number
      pids: number
    }
  >()

  for (const c of containers) {
    const key = c.project || 'General'
    const current = byProject.get(key) || {
      containersTotal: 0,
      containersRunning: 0,
      containersStopped: 0,
      cpuPercent: 0,
      ramUsedMb: 0,
      netRxMb: 0,
      netTxMb: 0,
      blockReadMb: 0,
      blockWriteMb: 0,
      pids: 0,
    }

    current.containersTotal += 1
    if (c.state === 'running') {
      current.containersRunning += 1
    } else {
      current.containersStopped += 1
    }
    current.cpuPercent += c.cpuPercent
    current.ramUsedMb += c.ramUsedMb
    current.netRxMb += c.netRxMb
    current.netTxMb += c.netTxMb
    current.blockReadMb += c.blockReadMb
    current.blockWriteMb += c.blockWriteMb
    current.pids += c.pids

    byProject.set(key, current)
  }

  const summaries: ProjectConsumptionSummary[] = []
  for (const [project, agg] of byProject.entries()) {
    const cpuPercent = Math.min(100, round2(agg.cpuPercent))
    const ramUsedMb = round2(agg.ramUsedMb)
    const cpuShareOfHostPercent = cpuPercent
    const ramShareOfHostPercent =
      host.ramTotalMb > 0 ? Math.min(100, round2((ramUsedMb / host.ramTotalMb) * 100)) : 0

    summaries.push({
      project,
      containersTotal: agg.containersTotal,
      containersRunning: agg.containersRunning,
      containersStopped: agg.containersStopped,
      cpuPercent,
      cpuShareOfHostPercent,
      ramUsedMb,
      ramShareOfHostPercent,
      netRxMb: round2(agg.netRxMb),
      netTxMb: round2(agg.netTxMb),
      blockReadMb: round2(agg.blockReadMb),
      blockWriteMb: round2(agg.blockWriteMb),
      pids: agg.pids,
    })
  }

  return summaries.sort((a, b) => b.ramUsedMb - a.ramUsedMb)
}
