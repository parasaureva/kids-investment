import KnowledgeShell from '@/components/knowledge/KnowledgeShell'

export default function Layout({ children }: { children: React.ReactNode }) {
  return <KnowledgeShell>{children}</KnowledgeShell>
}
