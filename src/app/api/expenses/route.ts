import { NextRequest, NextResponse } from 'next/server';
import { parseEditionIds } from '@/lib/auth-core';
import { NO_STORE, currentUser, rejectUnsafeWrite, unauthorized } from '@/lib/auth-request';
import { addExpense, removeExpense, updateExpense } from '@/lib/expenses';
import { NOTE_MAX, isCurrency, isExpenseCategory, parseAmount } from '@/lib/expenses-core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Public endpoint (allow-listed in src/middleware.ts), signed-in only: the
// player's own trip expenses.
//   POST   <- { editionId, category, amount, currency, note? }
//   PATCH  <- { id, category, amount, currency, note? }
//   DELETE <- { id }

const bad = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status });

async function readBody(request: NextRequest): Promise<Record<string, unknown>> {
  return ((await request.json().catch(() => null)) as Record<string, unknown> | null) ?? {};
}

// The editable fields, checked; a string is the reason they were refused.
function readFields(body: Record<string, unknown>) {
  if (!isExpenseCategory(body.category)) return 'Pick a category.';
  const amountCents = parseAmount(body.amount);
  if (amountCents === null) return 'Enter an amount, like 45 or 45.50.';
  if (!isCurrency(body.currency)) return 'Pick a currency.';
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, NOTE_MAX) || null : null;
  return { category: body.category, amountCents, currency: body.currency, note };
}

export async function POST(request: NextRequest) {
  const blocked = rejectUnsafeWrite(request);
  if (blocked) return blocked;
  const user = await currentUser(request);
  if (!user) return unauthorized();

  const body = await readBody(request);
  const [editionId] = parseEditionIds([body.editionId]);
  if (!editionId) return bad('Which tournament?');
  const fields = readFields(body);
  if (typeof fields === 'string') return bad(fields);

  const expense = await addExpense(user.id, { editionId, ...fields });
  if (!expense) return bad('That tournament no longer exists.', 404);
  return NextResponse.json({ ok: true, expense }, { headers: NO_STORE });
}

export async function PATCH(request: NextRequest) {
  const blocked = rejectUnsafeWrite(request);
  if (blocked) return blocked;
  const user = await currentUser(request);
  if (!user) return unauthorized();

  const body = await readBody(request);
  const [id] = parseEditionIds([body.id]); // same uuid check
  if (!id) return bad('Which expense?');
  const fields = readFields(body);
  if (typeof fields === 'string') return bad(fields);

  const expense = await updateExpense(user.id, id, fields);
  if (!expense) return bad('That expense is gone.', 404);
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
