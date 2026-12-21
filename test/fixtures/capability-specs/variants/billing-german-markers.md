# Billing

Invoices and payment reminders for business customers. This introduction is not part of any
requirement.

## BILL-001: Invoice numbers are sequential

Every issued invoice carries the next number of its series, with no gap and no reuse. A cancelled
invoice keeps its number; the correction is a new invoice with `type: credit-note`.

### Szenario: Two invoices in a row

WENN an invoice is issued with number `2026-0041`
UND a second invoice is issued in the same series
DANN the second invoice carries number `2026-0042`

Tests: test/billing/other.test.mjs

### Szenario: Cancellation keeps the number

WENN invoice `2026-0041` is cancelled
DANN its number stays assigned
UND the credit note receives the next free number

## BILL-002: Payment reminders follow the due date

A reminder is sent seven days after the due date at the earliest.

### Szenario: Overdue invoice

WENN an invoice is eight days past its due date
DANN one reminder is queued

## Ausgemustert

- BILL-000
