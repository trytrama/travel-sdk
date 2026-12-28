import type { Activity, ActivityUnit } from "../contract/activity.ts";
import type { Party } from "../contract/party.ts";
import { assignUnits, type UnassignedReason } from "./connector.ts";

function fitsCart(
  partyUnits: readonly string[],
  units: readonly ActivityUnit[]
): boolean {
  return units.every((unit) => {
    const travellers = partyUnits.filter((id) => id === unit.id).length;
    return unit.groupSize === undefined
      ? travellers === unit.quantity
      : Math.ceil(travellers / unit.groupSize) === unit.quantity;
  });
}

function withoutPartyUnits(activity: Activity): Activity {
  const { partyUnits: _dropped, ...rest } = activity;
  return rest;
}

export function frozenActivity(
  activity: Activity,
  parties: readonly Party[] | undefined
): { activity: Activity; unassigned?: UnassignedReason } {
  const plain = withoutPartyUnits(activity);
  if (!activity.units.some((unit) => unit.id !== undefined)) {
    return { activity: plain };
  }
  if (parties === undefined || parties.length === 0) {
    return { activity: plain, unassigned: "no_parties" };
  }
  const assignment = assignUnits(parties, activity.units);
  if ("unassigned" in assignment) {
    return { activity: plain, unassigned: assignment.unassigned };
  }
  if (!fitsCart(assignment.partyUnits, activity.units)) {
    return { activity: plain, unassigned: "cart_mismatch" };
  }
  return { activity: { ...plain, partyUnits: assignment.partyUnits } };
}

export function recheckedActivity(
  answer: Activity,
  stored: Activity | undefined
): Activity {
  const plain = withoutPartyUnits(answer);
  const frozen = stored?.partyUnits;
  if (
    frozen === undefined ||
    !frozen.every((id) => answer.units.some((unit) => unit.id === id)) ||
    !fitsCart(frozen, answer.units)
  ) {
    return plain;
  }
  return { ...plain, partyUnits: frozen };
}
