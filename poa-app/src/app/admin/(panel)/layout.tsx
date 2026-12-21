import AdminShell from '@/components/admin/AdminShell'

// Cron Jobs and Reports share the admin sidebar. (The FinPrim console at /admin/finprim keeps its own frame.)
export default function Layout({ children }: { children: React.ReactNode }) {
  return <AdminShell>{children}</AdminShell>
}
