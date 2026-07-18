# Payout Management System

A Low-Level Design implementation of a user payout management system for affiliate sales, supporting advance payouts, reconciliation-based final payout calculation, and failed payout recovery.

## Tech Stack
- Node.js + Express
- MongoDB + Mongoose
- Layered architecture: Models → Services → Controllers → Routes

## Setup

\`\`\`bash
npm install
\`\`\`

Create a `.env` file:
\`\`\`
PORT=5000
MONGO_URI=mongodb://localhost:27017/payout_management_system
\`\`\`

Run the server:
\`\`\`bash
npm run dev
\`\`\`

Run the seed script (reproduces the PDF's worked example):
\`\`\`bash
npm run seed
\`\`\`

## Database Schema

### Entities

**User**
| Field | Type | Notes |
|---|---|---|
| userId | String (unique) | Business identifier |
| name | String | |
| email | String (unique) | |
| withdrawableBalance | Number | Denormalized cache, always derived from LedgerEntry sum |
| lastWithdrawalAt | Date | Drives the 24h withdrawal cooldown |

**Sale**
| Field | Type | Notes |
|---|---|---|
| userId | String | References User.userId |
| brand | String | |
| earning | Number | |
| status | Enum: pending / approved / rejected | |
| advancePaid | Boolean | Idempotency guard for advance payout |
| advanceAmount | Number | Frozen at time of advance payment |
| advancePaidAt | Date | |
| reconciledAt | Date | null until reconciled |
| finalAdjustment | Number | null until reconciled; can be positive or negative |

**LedgerEntry** (append-only audit trail)
| Field | Type | Notes |
|---|---|---|
| userId | String | |
| type | Enum: ADVANCE_PAYOUT / RECONCILIATION_APPROVED / RECONCILIATION_REJECTED / WITHDRAWAL / WITHDRAWAL_REVERSAL | |
| amount | Number (signed) | Positive = credit, negative = debit |
| saleId | ObjectId (ref Sale) | nullable |
| withdrawalId | ObjectId (ref Withdrawal) | nullable |
| balanceAfter | Number | Snapshot for fast history display |
| description | String | |

**Withdrawal**
| Field | Type | Notes |
|---|---|---|
| userId | String | |
| amount | Number | |
| status | Enum: initiated / success / failed / cancelled / rejected | |
| initiatedAt | Date | Used for the 24h lock |
| resolvedAt | Date | |
| reversed | Boolean | Idempotency guard for failure recovery |
| reversalLedgerEntryId | ObjectId (ref LedgerEntry) | |
| failureReason | String | |

### Relationships

\`\`\`
User (1) ──── (many) Sale
User (1) ──── (many) Withdrawal
User (1) ──── (many) LedgerEntry
Sale (1) ──── (0..1) LedgerEntry  [via saleId, per event]
Withdrawal (1) ──── (0..many) LedgerEntry  [via withdrawalId]
\`\`\`

### Why a separate LedgerEntry table instead of just mutating User.withdrawableBalance directly?

Three reasons:
1. **Auditability** — every balance change is traceable to a specific cause (which sale, which withdrawal, what type of event).
2. **Correctness verification** — `withdrawableBalance` should always equal the sum of a user's LedgerEntry amounts. If they ever diverge, it signals a bug, and the ledger can be used to recompute/repair the cached balance.
3. **Question 2's requirement** — "credit the failed payout amount back" is naturally modeled as a new ledger entry (WITHDRAWAL_REVERSAL) rather than an ad-hoc balance mutation, keeping the pattern consistent across every type of balance change in the system.

This is an **event-sourcing-lite** pattern: not fully event-sourced (User.withdrawableBalance is still the source of truth for reads, updated eagerly), but it borrows the append-only audit trail for traceability and recovery.

## API Endpoints

### Users
| Method | Endpoint | Description |
|---|---|---|
| POST | /api/users | Create a user |
| GET | /api/users/:userId | Get user details + balance |
| GET | /api/users/:userId/ledger | Get full ledger history for a user |

### Sales
| Method | Endpoint | Description |
|---|---|---|
| POST | /api/sales | Create a new sale (defaults to `pending`) |
| GET | /api/sales/:userId | List all sales for a user |
| POST | /api/sales/advance-payout-job | Run advance payout job across all eligible pending sales |
| POST | /api/sales/:saleId/reconcile | Reconcile a single sale (`{ status: "approved" \| "rejected" }`) |
| POST | /api/sales/reconcile-bulk | Reconcile multiple sales at once (`{ reconciliations: [{ saleId, status }] }`) |

### Withdrawals
| Method | Endpoint | Description |
|---|---|---|
| POST | /api/withdrawals | Initiate a withdrawal (`{ userId, amount }`). Enforces 24h cooldown + balance check. |
| POST | /api/withdrawals/:id/success | Mark a withdrawal as successfully completed |
| POST | /api/withdrawals/:id/fail | Mark a withdrawal as failed/cancelled/rejected (`{ status, reason }`). Credits amount back and clears the 24h lock. |

### Example Requests

**Create a sale:**
\`\`\`json
POST /api/sales
{
  "userId": "john_doe",
  "brand": "brand_1",
  "earning": 40
}
\`\`\`

**Reconcile a sale:**
\`\`\`json
POST /api/sales/:saleId/reconcile
{
  "status": "approved"
}
\`\`\`

**Initiate a withdrawal:**
\`\`\`json
POST /api/withdrawals
{
  "userId": "john_doe",
  "amount": 30
}
\`\`\`

**Report a failed payout:**
\`\`\`json
POST /api/withdrawals/:id/fail
{
  "status": "failed",
  "reason": "Bank transfer bounced"
}
\`\`\`

## Key Business Logic

### 1. Advance Payout (10% of pending sale earnings)

Every `pending` sale is eligible for a 10% advance. The advance is computed and frozen (`advanceAmount`) at the moment it's paid — it is **not** recomputed later from `earning`, so that if a sale's earning value is ever corrected, historical advances stay consistent with what the user actually received.

**Idempotency guarantee:** The advance payout job can be run repeatedly (e.g. as a cron job that fires every hour) without ever double-paying a sale. This is enforced with a single atomic MongoDB operation:

\`\`\`js
Sale.findOneAndUpdate(
  { _id: saleId, advancePaid: false, status: 'pending' },
  { $set: { advancePaid: true, ... } }
)
\`\`\`

The guard (`advancePaid: false`) lives **inside the query filter itself**, not in a separate JS `if` check before the write. This matters under concurrency: if two instances of the job run at the same time on the same sale, only one `findOneAndUpdate` call can match the filter and succeed — the second returns `null` and is treated as a safe no-op. A read-then-write pattern (`if (!sale.advancePaid) { ...write... }`) would have a race window where both calls pass the check before either writes, causing a double payout.

### 2. Reconciliation & Final Payout Calculation

When a sale moves from `pending` to `approved` or `rejected`:

- **Approved:** `finalAdjustment = earning − advanceAlreadyPaid` (user receives the remainder)
- **Rejected:** `finalAdjustment = −advanceAlreadyPaid` (unearned advance is clawed back)

Same atomic-guard pattern as advance payout is used here (`status: 'pending'` in the filter), so a sale can never be reconciled twice.

**Important distinction:** `withdrawableBalance` (total money the user has ever been credited) is different from the "final payout" figure in the PDF's worked example (which is the sum of *reconciliation-step adjustments only*, not including the advance already paid earlier). Both are independently correct — they answer different questions. This system tracks the former as the source of truth for what a user can withdraw, and the latter can be derived by summing `RECONCILIATION_APPROVED`/`RECONCILIATION_REJECTED` ledger entries over any given period.

### 3. Withdrawal — 24 Hour Restriction

A user can only initiate one withdrawal every 24 hours, tracked via `User.lastWithdrawalAt`. This is set **at withdrawal initiation**, not at success confirmation — deliberately, so a user can't fire off multiple withdrawal requests while an earlier one is still pending external confirmation (e.g. waiting on a bank transfer).

Balance is also deducted at initiation time (not at success), for the same reason — money is "locked" the moment a withdrawal begins, preventing over-withdrawal from concurrent requests. The balance check and deduction happen atomically:

\`\`\`js
User.findOneAndUpdate(
  { userId, withdrawableBalance: { $gte: amount } },
  { $inc: { withdrawableBalance: -amount }, $set: { lastWithdrawalAt: new Date() } }
)
\`\`\`

### 4. Failed Payout Recovery (Question 2)

If a withdrawal later becomes `failed`, `cancelled`, or `rejected`:
- The amount is credited back to `withdrawableBalance` via a `WITHDRAWAL_REVERSAL` ledger entry.
- **`lastWithdrawalAt` is reset to `null`**, allowing the user to immediately retry — this was a deliberate design decision: the PDF states the user should be able to "initiate another withdrawal for that amount," and since this is the *same* money being recovered rather than a fresh withdrawal, it shouldn't be subject to a new 24h wait.
- Idempotency is guarded via the `reversed` boolean flag on `Withdrawal`, using the same atomic-filter pattern as the other two idempotency guards — so a duplicate webhook/retry calling "mark as failed" twice can't double-credit the user.

## Edge Cases Handled
- Advance payout job run multiple times on the same sale → no double payment (proven via manual test)
- Sale reconciled multiple times → no double adjustment (proven via manual test)
- Withdrawal requested before 24h has elapsed → rejected with remaining-time message
- Withdrawal amount exceeds available balance → rejected atomically, even under concurrent requests
- Withdrawal marked failed twice → reversal only applied once (guarded by `reversed` flag)
- Sale rejected with no prior advance paid → adjustment is 0, no ledger entry written (avoids clutter), but `finalAdjustment: 0` is still stored on the Sale for audit purposes

## Trade-offs & Future Improvements

- **Denormalized balance vs. always summing the ledger:** `User.withdrawableBalance` is a cached value updated eagerly alongside every ledger write, rather than being computed on-the-fly by summing `LedgerEntry` each time. This trades a small consistency risk (if a write to User and LedgerEntry were ever not atomic) for much faster reads on the hot path (checking balance before a withdrawal). A production system would likely wrap the User update and LedgerEntry creation in a MongoDB transaction (`session.withTransaction`) for full atomicity — this was not implemented here to keep the local MongoDB setup simple, but is flagged as the natural next step for production readiness.

- **24h lock bypass on reversal:** Choosing to reset `lastWithdrawalAt` on a failed/reversed withdrawal was a judgment call based on the PDF's wording ("allow the user to initiate another withdrawal for that amount"). An alternative, stricter interpretation would still enforce the 24h window even on retries — this trade-off is worth confirming with a product owner in a real system.

- **No authentication/authorization layer:** Endpoints like `/reconcile` (admin-only in a real system) are not protected by role-based access control here, since the assignment scope is the payout logic itself, not auth. In production, these would be gated behind an admin role check.

- **No pagination on ledger/sales list endpoints:** Fine for the assignment's scale, but would need cursor-based pagination for users with large transaction histories.

- **Advance payout job is a manually-triggered endpoint, not a scheduled cron job:** Wired as a POST endpoint (`/api/sales/advance-payout-job`) for easy manual testing here. In production, this would run on a schedule (e.g. `node-cron` or a queue-based worker), with the same idempotency guarantees applying regardless of trigger source.