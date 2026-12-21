# Report and retract messages

Draft 0.1, for discussion. It covers two messages for the first shadow pilot, reporting a suspected mule account and withdrawing that report.

MUST and MUST NOT mark requirements. The schemas in [`schemas/`](../schemas) define the exact format. The cases in [`tests/cases.json`](../tests/cases.json) show the expected behaviour.

**A signal is a lead. It MUST NOT block a payment on its own.**

## Report

| Field | Meaning |
|---|---|
| `spec_version` | `0.1` |
| `type` | `report` |
| `signal_id` | Random UUID (version 4). MUST NOT be derived from the account |
| `reporter` | Participant ID of the sender |
| `subject` | The account, as `scheme`, `key_id` and `value`. MUST NOT contain a raw account number |
| `reason` | `suspected_mule_account` |
| `evidence_origin` | `own_records`, or `relayed` with the original signal's `reporter` and `signal_id` |
| `issued_at`, `expires_at` | UTC, in whole seconds. Expiry MUST be later than issue |

`scheme` names the matching method and `key_id` names the key it used, so the method can be replaced. This draft does not choose one.

## Retract

| Field | Meaning |
|---|---|
| `spec_version` | `0.1` |
| `type` | `retract` |
| `retraction_id` | Random UUID (version 4), for tracing |
| `signal_id` | The signal being withdrawn |
| `reporter` | Participant ID of the sender |
| `reason` | `reported_in_error` or `cleared_after_review` |
| `issued_at` | UTC, in whole seconds |

Neither message has a free-text field, because people would put personal data in it. Extra fields are rejected.

## Sender rules

1. Only the original reporter can retract a signal.
2. The reporter MUST send a retraction to everyone who received the signal, even after it expires. Someone may have acted on it.
3. A participant that relays a signal sends a new report with its own `signal_id`. It MUST name the original signal, not another relay. It MUST use the same `subject` and MUST NOT set a later expiry.
4. When the original is retracted, the relayer MUST retract its relays too.

## Receiver rules

A signal is identified by `reporter` and `signal_id` together. Two participants using the same `signal_id` have two separate signals, so neither can change the other's.

Check each message in this order and stop at the first failure:

| Check | Rejection reason |
|---|---|
| `spec_version` is present and supported | `unsupported_version` |
| The message fits its schema, its dates exist and expiry is later than issue | `invalid_message` |
| `reporter` is the authenticated sender | `sender_mismatch` |

Then, for a **report**:

1. If the current time is at or after `expires_at`, reject it as `expired`.
2. If the signal was already retracted, the outcome is `withdrawn`. A replay never restores it.
3. If the signal is already held, identical content is a `duplicate` and changes nothing. Different content is rejected as `conflicting_report`, and the first report stands. Compare the parsed values, not the bytes.
4. If it is a relay and the signal it names is held, check sender rule 3. Reject a relay that breaks it as `invalid_relay`.
5. Otherwise store it. The outcome is `accepted`, or `withdrawn` if it relays a signal that was retracted.

For a **retraction**:

1. If the signal was already retracted, the outcome is `duplicate`.
2. Otherwise record it for that `reporter` and `signal_id`, even if the signal has expired or has not arrived yet. The outcome is `accepted`. It has no effect on a signal from another reporter. Any decision that relied on the withdrawn signal should be reviewed.

Keep each retraction until no report with that `reporter` and `signal_id` could still be accepted. That needs a maximum signal lifetime, so until one is agreed, do not delete retractions.

### Signal status

| Status | Meaning |
|---|---|
| `withdrawn` | The signal, or the original it relays, was retracted. This takes priority over the others |
| `expired` | The current time is at or after `expires_at` |
| `unmatched` | The receiver does not support this `scheme` and `key_id`, so it could not compare the account. This MUST NOT be shown as clear |
| `active` | None of the above |

### Independent reporters

For one `subject`, count the different reporters with an `active` signal from their `own_records`. Relayed reports do not count. `evidence_origin` is the reporter's own claim, and a receiver cannot verify it from the message.

## Running the tests

With Node 18 or later:

```
npm ci
npm test
```

All data is synthetic. To test another receiver, read `tests/cases.json`:

- `receiver.known_keys` lists the schemes and keys the receiver supports.
- `messages` holds each message by name. Every case starts with an empty receiver.
- `sent_relays`, where present, lists relays the receiver has already sent: the relay's own `signal_id`, and the `origin_reporter` and `origin_signal_id` it relayed.
- Each step gives the current time (`at`), the authenticated `sender`, the message and the expected result (`expect`).
- `expect` holds the `outcome`. A rejection adds its `reason`. An accepted retraction adds `must_retract`, the `signal_id` of each relay the receiver must now retract, which may be empty.
- `final` gives the time (`at`) and the status of every signal held or retracted, written as `reporter/signal_id`, and the number of independent reporters for the top-level `subject`.

The receiver in `tests/` is for checking the cases, not for production.

## Open questions

1. **Identifier scheme.** How do participants match an account without exposing it? See [issue #1](https://github.com/middlefourhq/danda/issues/1).
2. **Signatures.** How is the sender authenticated? An existing standard such as JWS would avoid inventing one.
3. **Maximum signal lifetime.** This also sets how long to keep early retractions and records of relays.
4. **Clock differences.** How far ahead of the receiver's clock may `issued_at` be?
5. **Relays of withdrawn signals.** This draft treats them as withdrawn. Is that right if the relayer later finds its own evidence, or should it send a new `own_records` report?
6. **Relays that cannot be checked.** A receiver can only check a relay against a signal it holds. Should relays carry proof, such as the original signed report?
7. **Honest evidence claims.** What stops a participant from presenting a relayed lead as its own evidence?
8. **Still to be designed.** Corroboration messages, transport, participant admission and governance.
