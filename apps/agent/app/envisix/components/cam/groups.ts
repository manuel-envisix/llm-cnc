// Groups as in Estlcam (Gruppieren): a click on one object selects its whole group; Ctrl+click
// takes the one object inside it. The groups live on the server (update_artwork groups).

type Groups = readonly (readonly number[])[];

/** The objects a click on `index` selects: its group, or itself. */
export function membersOf(groups: Groups, index: number): number[] {
  return [...(groups.find((g) => g.includes(index)) ?? [index])];
}

/** The selection grown to whole groups. */
export function withGroups(groups: Groups, indexes: Iterable<number>): number[] {
  const out = new Set<number>();
  for (const i of indexes) for (const m of membersOf(groups, i)) out.add(m);
  return [...out];
}

/** Group: the selection, with the groups it touches, becomes one group. */
export function grouped(groups: Groups, selection: Iterable<number>): number[][] {
  const members = new Set(withGroups(groups, selection));
  const rest = groups.filter((g) => !g.some((i) => members.has(i))).map((g) => [...g]);
  return members.size >= 2 ? [...rest, [...members].sort((a, b) => a - b)] : rest;
}

/** Ungroup: the groups the selection touches are dissolved. */
export function ungrouped(groups: Groups, selection: Iterable<number>): number[][] {
  const chosen = new Set(selection);
  return groups.filter((g) => !g.some((i) => chosen.has(i))).map((g) => [...g]);
}
