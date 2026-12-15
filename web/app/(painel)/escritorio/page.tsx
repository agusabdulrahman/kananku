import { redirect } from 'next/navigation';

// Virtual office is hidden for now. The full page lives on branch
// `feature/virtual-office` (restore it from there with `git checkout feature/virtual-office -- <path>`).
export default function EscritorioPage() {
  redirect('/');
}
