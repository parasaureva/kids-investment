import AdminShell from '@/components/admin/AdminShell'

// Cron Jobs and Reports share the admin sidebar.
export default function Layout({ children }: { children: React.ReactNode }) {
  return <AdminShell>{children}</AdminShell>
}
