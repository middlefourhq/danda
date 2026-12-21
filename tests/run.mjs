import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Receiver } from "./receiver.mjs";

const { receiver: config, subject, messages, cases } = JSON.parse(
  readFileSync(new URL("./cases.json", import.meta.url)),
);
assert.ok(cases.length > 0, "no cases found");

let failed = 0;
for (const { name, sent_relays, steps, final } of cases) {
  try {
    const receiver = new Receiver({ ...config, sent_relays });
    for (const [index, step] of steps.entries()) {
      assert.ok(Object.hasOwn(messages, step.message), `unknown message ${step.message}`);
      const result = receiver.receive(messages[step.message], step.sender, step.at);
      assert.deepEqual(result, step.expect, `step ${index + 1} (${step.message})`);
    }
    assert.deepEqual(receiver.signals(final.at), final.signals, "final signals");
    assert.equal(
      receiver.independentReporters(subject, final.at),
      final.independent_reporters,
      "independent reporters",
    );
    console.log(`ok    ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL  ${name}\n${error.message}`);
  }
}
console.log(`\n${cases.length - failed} of ${cases.length} cases passed`);
process.exitCode = failed ? 1 : 0;
