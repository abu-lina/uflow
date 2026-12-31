import { redirect } from 'next/navigation';

// No dashboard home page; the review queue is where admins start (#1376). The layout gates access.
export default function DashboardPage() {
  redirect('/dashboard/providers/review');
}
