// In-memory receiver used only to check the cases. Not for production.
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import Ajv from "ajv/dist/2020.js";

const load = (name) =>
  JSON.parse(readFileSync(new URL(`../schemas/${name}.schema.json`, import.meta.url)));
const ajv = new Ajv({ strict: true });
const validators = {
  report: ajv.compile(load("report")),
  retract: ajv.compile(load("retract")),
};

const key = (reporter, signalId) => `${reporter}/${signalId}`;
const rejected = (reason) => ({ outcome: "rejected", reason });

// The schemas check the shape of a timestamp. This also rejects dates like 30 February.
function isRealTime(text) {
  const time = new Date(text);
  return !Number.isNaN(time.getTime()) && time.toISOString() === text.replace("Z", ".000Z");
}

function isValid(message) {
  if (!Object.hasOwn(validators, message.type) || !validators[message.type](message)) return false;
  if (!isRealTime(message.issued_at)) return false;
  if (message.type === "retract") return true;
  return isRealTime(message.expires_at) && message.expires_at > message.issued_at;
}

export class Receiver {
  constructor({ known_keys, sent_relays = [] }) {
    this.knownKeys = known_keys;
    this.sentRelays = sent_relays;
    this.reports = new Map();
    this.withdrawn = new Set();
  }

  // `sender` is the participant the transport authenticated, not a claim in the message.
  receive(message, sender, now) {
    if (message.spec_version !== "0.1") return rejected("unsupported_version");
    if (!isValid(message)) return rejected("invalid_message");
    if (message.reporter !== sender) return rejected("sender_mismatch");
    return message.type === "report" ? this.#report(message, now) : this.#retract(message);
  }

  #report(message, now) {
    if (now >= message.expires_at) return rejected("expired");
    const id = key(message.reporter, message.signal_id);
    if (this.withdrawn.has(id)) return { outcome: "withdrawn" };
    const held = this.reports.get(id);
    if (held) {
      return isDeepStrictEqual(held, message)
        ? { outcome: "duplicate" }
        : rejected("conflicting_report");
    }
    if (this.#breaksRelayRules(message)) return rejected("invalid_relay");
    this.reports.set(id, message);
    return this.#isWithdrawn(message) ? { outcome: "withdrawn" } : { outcome: "accepted" };
  }

  #retract(message) {
    const id = key(message.reporter, message.signal_id);
    if (this.withdrawn.has(id)) return { outcome: "duplicate" };
    this.withdrawn.add(id);
    const relays = this.sentRelays.filter(
      (relay) => key(relay.origin_reporter, relay.origin_signal_id) === id,
    );
    return { outcome: "accepted", must_retract: relays.map((relay) => relay.signal_id) };
  }

  // Only possible when the receiver also holds the signal being relayed.
  #breaksRelayRules({ evidence_origin: origin, subject, expires_at }) {
    if (origin.type !== "relayed") return false;
    const original = this.reports.get(key(origin.reporter, origin.signal_id));
    if (!original) return false;
    return (
      original.evidence_origin.type === "relayed" ||
      !isDeepStrictEqual(original.subject, subject) ||
      expires_at > original.expires_at
    );
  }

  #isWithdrawn(report) {
    const origin = report.evidence_origin;
    return (
      this.withdrawn.has(key(report.reporter, report.signal_id)) ||
      (origin.type === "relayed" && this.withdrawn.has(key(origin.reporter, origin.signal_id)))
    );
  }

  #isComparable({ scheme, key_id }) {
    return this.knownKeys.some((known) => known.scheme === scheme && known.key_id === key_id);
  }

  #status(report, now) {
    if (this.#isWithdrawn(report)) return "withdrawn";
    return now >= report.expires_at ? "expired" : "active";
  }

  signals(now) {
    const result = {};
    for (const id of this.withdrawn) result[id] = "withdrawn";
    for (const [id, report] of this.reports) {
      const status = this.#status(report, now);
      result[id] =
        status === "active" && !this.#isComparable(report.subject) ? "unmatched" : status;
    }
    return result;
  }

  independentReporters(subject, now) {
    const reporters = [...this.reports.values()]
      .filter((report) => this.#status(report, now) === "active")
      .filter((report) => report.evidence_origin.type === "own_records")
      .filter((report) => this.#isComparable(report.subject))
      .filter((report) => isDeepStrictEqual(report.subject, subject))
      .map((report) => report.reporter);
    return new Set(reporters).size;
  }
}
