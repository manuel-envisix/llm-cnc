import { describe, expect, it } from 'vitest';
import { grouped, membersOf, ungrouped, withGroups } from './groups';

describe('groups (Estlcam Gruppieren)', () => {
  const groups = [
    [1, 4],
    [2, 3],
  ];

  it('selects the whole group of a clicked object', () => {
    expect(membersOf(groups, 4)).toEqual([1, 4]);
    expect(membersOf(groups, 0)).toEqual([0]);
    expect(withGroups(groups, [0, 3]).sort()).toEqual([0, 2, 3]);
  });

  it('groups the selection with the groups it touches into one', () => {
    expect(grouped(groups, [0, 1])).toEqual([[2, 3], [0, 1, 4]]);
    expect(grouped([], [5])).toEqual([]);
  });

  it('dissolves the groups the selection touches', () => {
    expect(ungrouped(groups, [3])).toEqual([[1, 4]]);
    expect(ungrouped(groups, [0])).toEqual(groups);
  });
});
