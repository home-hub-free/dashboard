import type { Arm, ArmCondition, Effect, Trigger } from "./automations.model";

/**
 * D2 duplicate-detection canonicalization (docs/plans/EFFECT_CREATION_REPAIR.md)
 * — a client-side port of the server's `server/src/automation/effect-canonical.ts`.
 * Same algorithm, verbatim: same field order, same value coercion, same condition sort key.
 * The dashboard has no jest runner, so the two files' agreement is proven behaviorally
 * through the Playwright duplicate-detection specs (`tests/visual/automation-create.spec.ts`)
 * rather than a shared unit-test file — if you change one side, change the other the same
 * way and re-run those specs.
 *
 * Two effects are "the same automation" when they would fire identically: same master
 * trigger, same ARM ORDER (first-match-wins is semantic — swapping two arms is a real
 * behavior change, never a duplicate), and each arm's conditions structurally equal
 * regardless of the order they were staged in. `enabled` and any row id are NOT part of an
 * effect's identity. The dashboard's `Effect` also carries extra display-only fields (`id`,
 * `sentence`, `editable`) the server's pure `Effect` type doesn't have — `canonicalEffect`
 * only ever reads `.trigger`/`.arms`, so those fields are ignored by construction, not by an
 * extra stripping step.
 */

/**
 * Form fields may arrive JSON-encoded ("true"/"80"); decode when they do, otherwise pass
 * the value through unchanged. Same implementation as the server's `parseMaybe`.
 */
export function parseMaybe(value: any): any {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function canonicalTrigger(trigger: Trigger): { source: string; [key: string]: unknown } {
  return trigger.source === "time"
    ? { source: "time", at: trigger.at }
    : { source: "sensor", nodeId: trigger.nodeId, channel: trigger.channel };
}

/** Fixed-key-order, value-coerced projection of one condition — shared by the sort key
 *  and the final canonical string so both see identical data. */
function canonicalCondition(condition: ArmCondition): { kind: string; [key: string]: unknown } {
  switch (condition.kind) {
    case "time":
      return { kind: "time", op: condition.op, from: condition.from, to: condition.to ?? null };
    case "dow":
      return { kind: "dow", days: [...condition.days].map(Number).sort((first, second) => first - second) };
    case "sensor":
      return { kind: "sensor", nodeId: condition.nodeId, channel: condition.channel, op: condition.op, value: parseMaybe(condition.value) };
    case "state":
      return { kind: "state", nodeId: condition.nodeId, channel: condition.channel, op: condition.op, value: parseMaybe(condition.value) };
  }
}

/** Sort key for a canonicalized condition: (kind, nodeId, channel, op, from, to, days,
 *  value) — every field stringified so heterogeneous condition kinds compare consistently
 *  and a missing field collapses to the same empty slot on both sides of a comparison. */
function conditionSortKey(cc: ReturnType<typeof canonicalCondition>): string {
  const field = (key: string) => (cc[key] === undefined || cc[key] === null ? "" : JSON.stringify(cc[key]));
  return ["kind", "nodeId", "channel", "op", "from", "to", "days", "value"].map(field).join(" ");
}

function canonicalArm(arm: Arm): unknown {
  const when = arm.when
    .map(canonicalCondition)
    .sort((first, second) => conditionSortKey(first).localeCompare(conditionSortKey(second)));
  return { when, set: { nodeId: arm.set.nodeId, channel: arm.set.channel, value: parseMaybe(arm.set.value) } };
}

/**
 * Stable string form of an effect for duplicate detection. `enabled` and the row id are
 * deliberately excluded — they are not part of an automation's identity (D2). Arms stay IN
 * ORDER; only the conditions WITHIN each arm are order-independent.
 */
export function canonicalEffect(effect: Effect): string {
  return JSON.stringify({
    trigger: canonicalTrigger(effect.trigger),
    arms: effect.arms.map(canonicalArm),
  });
}

/**
 * Whether `effect` structurally duplicates one already in `existing` (D2) — the client-side
 * pre-check mirror of the server's `EffectsRepo.findDuplicate`. This file has no repo/store
 * to read on its own, so the caller passes in the current `store.get('effects')` snapshot
 * explicitly. Returns the matching stored effect (so the caller can reference its id), or
 * undefined when nothing collides.
 */
export function findDuplicateEffect(effect: Effect, existing: Effect[]): Effect | undefined {
  const key = canonicalEffect(effect);
  return existing.find((effect) => canonicalEffect(effect) === key);
}
