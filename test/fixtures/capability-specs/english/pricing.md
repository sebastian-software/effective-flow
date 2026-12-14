# Pricing

## PRICE-001: Totals are _always_ rounded **half up**

Amounts are rounded _per line_ and **never** per invoice, with _**both**_ markers kept. A literal \* star, a \_ underscore, snake_case_name, 2*3*4 and a * lone star stay as written. The `*code*` span stays verbatim.
Rounding applies to:

- net amounts

* tax amounts

1. the first ordered rule
2. the second ordered rule

### Scenario: _Rounded_ line total

- WHEN a line totals _12.345_ EUR
- AND the invoice has **two** lines
- THEN the line shows **12.35** EUR
  Tests: test/pricing/rounding.test.mjs
