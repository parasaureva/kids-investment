import CronJobs from './CronJobs'

export const metadata = { title: 'Cron Jobs' }

// Admin tab: the scheduled jobs and their runs. Behind the console password in production (src/proxy.ts).
export default function Page() {
  return <CronJobs />
}
