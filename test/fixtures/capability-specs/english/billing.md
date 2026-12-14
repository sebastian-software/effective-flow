# Billing

Invoices and payment reminders for business customers. This introduction is not part of any
requirement.

## BILL-001: Invoice numbers are sequential

Every issued invoice carries the next number of its series, with no gap and no reuse. A cancelled
invoice keeps its number; the correction is a new invoice with `type: credit-note`.

### Scenario: Two invoices in a row

WHEN an invoice is issued with number `2026-0041`
AND a second invoice is issued in the same series
THEN the second invoice carries number `2026-0042`

Tests: test/billing/numbering.test.mjs

### Scenario: Cancellation keeps the number

WHEN invoice `2026-0041` is cancelled
THEN its number stays assigned
AND the credit note receives the next free number

## BILL-002: Payment reminders follow the due date

A reminder is sent seven days after the due date at the earliest.

```markdown
## BILL-999: A fenced example requirement

### Scenario: Ignored

WHEN this block is read
THEN it yields no ID
```

### Scenario: Overdue invoice

WHEN an invoice is eight days past its due date
THEN one reminder is queued

## Retired

- BILL-000
