import { NextRequest, NextResponse } from 'next/server';
import { parseEditionIds } from '@/lib/auth-core';
import { NO_STORE, currentUser, rejectUnsafeWrite, unauthorized } from '@/lib/auth-request';
import { addExpense, removeExpense } from '@/lib/expenses';
import { NOTE_MAX, isCurrency, isExpenseCategory, parseAmount } from '@/lib/expenses-core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Public endpoint (allow-listed in src/middleware.ts), signed-in only: the
// player's own trip expenses.
//   POST   <- { editionId, category, amount, currency, note? }
//   DELETE <- { id }

const bad = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status });

async function readBody(request: NextRequest): Promise<Record<string, unknown>> {
  return ((await request.json().catch(() => null)) as Record<string, unknown> | null) ?? {};
}

export async function POST(request: NextRequest) {
  const blocked = rejectUnsafeWrite(request);
  if (blocked) return blocked;
  const user = await currentUser(request);
  if (!user) return unauthorized();

  const body = await readBody(request);
  const [editionId] = parseEditionIds([body.editionId]);
  if (!editionId) return bad('Which tournament?');
  if (!isExpenseCategory(body.category)) return bad('Pick a category.');
  const amountCents = parseAmount(body.amount);
  if (amountCents === null) return bad('Enter an amount, like 45 or 45.50.');
  if (!isCurrency(body.currency)) return bad('Pick a currency.');
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, NOTE_MAX) || null : null;

  const expense = await addExpense(user.id, { editionId, category: body.category, amountCents, currency: body.currency, note });
  if (!expense) return bad('That tournament no longer exists.', 404);
  return NextResponse.json({ ok: true, expense }, { headers: NO_STORE });
}

export async function DELETE(request: NextRequest) {
  const blocked = rejectUnsafeWrite(request);
  if (blocked) return blocked;
  const user = await currentUser(request);
  if (!user) return unauthorized();

  const [id] = parseEditionIds([(await readBody(request)).id]); // same uuid check
  if (!id) return bad('Which expense?');
  if (!(await removeExpense(user.id, id))) return bad('That expense is already gone.', 404);
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
