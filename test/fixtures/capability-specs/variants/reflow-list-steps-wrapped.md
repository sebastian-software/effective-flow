# Reflow

## REF-001: Notifications respect the quiet hours of the recipient in every time zone that the account has configured

A notification created during the recipient's quiet hours is held back until the quiet hours end,
and it is never dropped silently.

### Scenario: A notification created at night is held back until the morning

- WHEN a notification for a recipient in the Europe/Berlin time zone is created at 23:30 local time
  on a weekday
- AND the recipient's quiet hours run from 22:00 to 07:00 local time
- THEN the notification is delivered at 07:00 local time on the following morning and not before

Tests: test/notifications/quiet-hours.test.mjs
