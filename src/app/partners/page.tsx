import type { Metadata } from 'next';
import Partners from '@/components/partners/Partners';

export const metadata: Metadata = {
  title: 'Find partner',
  description: 'Find a doubles partner for ATP and Challenger weeks, and see whether your team would have got in.',
};

export default function PartnersPage() {
  return (
    <main className="page page--tight">
      <h1 className="page-title partners-title" style={{ marginBottom: 12 }}>
        Find partner
      </h1>
      <Partners />
    </main>
  );
}
