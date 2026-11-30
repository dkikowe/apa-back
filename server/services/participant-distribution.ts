import { AGE_LABELS, REGIONS } from "../../shared/domain.js";

export type RegionCounts = {
  region: string;
  ages: number[];
  unknownAge: number;
  total: number;
};

export function countParticipant(
  regions: Map<string, RegionCounts>,
  region: string,
  age: number | null,
  count = 1,
) {
  let item = regions.get(region);
  if (!item) {
    item = { region, ages: AGE_LABELS.map(() => 0), unknownAge: 0, total: 0 };
    regions.set(region, item);
  }
  if (age !== null && Object.hasOwn(item.ages, age)) item.ages[age] += count;
  else item.unknownAge += count;
  item.total += count;
}

export function districtCounts(regions: Map<string, RegionCounts>) {
  const ordered = new Map<string, RegionCounts>();
  for (const region of REGIONS) countParticipant(ordered, region, null, 0);
  for (const [region, bucket] of regions) ordered.set(region, bucket);
  return [...ordered.values()];
}
