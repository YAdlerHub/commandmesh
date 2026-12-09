import { describe, expect, it } from 'vitest';
import {
  hasCycle,
  nextPosition,
  serializeGraph,
  validateWorkflow,
  wouldCreateCycle,
  type GraphNode,
} from './workflowGraph.ts';

const n = (id: string, x = 0, extra: Partial<GraphNode> = {}): GraphNode => ({
  id,
  label: id,
  kind: 'note',
  x,
  y: 0,
  ...extra,
});

describe('cycle detection', () => {
  it('rejects self loops and back edges', () => {
    const edges = [
      { source: 'a', target: 'b' },
      { source: 'b', target: 'c' },
    ];
    expect(wouldCreateCycle(edges, 'a', 'a')).toBe(true);
    expect(wouldCreateCycle(edges, 'c', 'a')).toBe(true);
    expect(wouldCreateCycle(edges, 'a', 'c')).toBe(false);
  });
  it('hasCycle matches', () => {
    const nodes = [{ id: 'a' }, { id: 'b' }];
    expect(hasCycle(nodes, [{ source: 'a', target: 'b' }])).toBe(false);
    expect(
      hasCycle(nodes, [
        { source: 'a', target: 'b' },
        { source: 'b', target: 'a' },
      ]),
    ).toBe(true);
  });
});

describe('validateWorkflow', () => {
  it('accepts a valid graph', () => {
    expect(
      validateWorkflow('Flow', [n('a'), n('b')], [{ id: 'e', source: 'a', target: 'b' }]),
    ).toEqual([]);
  });
  it('reports each problem', () => {
    const problems = validateWorkflow(' ', [], []);
    expect(problems).toContain('Give the workflow a name.');
    expect(problems).toContain('Add at least one step.');
    expect(validateWorkflow('x', [n('a', 0, { label: ' ' })], [])).toContain(
      'Every step needs a label.',
    );
    expect(validateWorkflow('x', [n('a', 0, { kind: 'delay', text: 'soon' })], [])).toContain(
      'A delay step needs a number of seconds.',
    );
    expect(validateWorkflow('x', [n('a', 0, { kind: 'delay', text: '' })], [])).toEqual([]);
  });
});

describe('serializeGraph', () => {
  it('is stable under ordering and sub-pixel movement but changes with edits', () => {
    const a = serializeGraph('W', [n('a'), n('b', 10)], [{ source: 'a', target: 'b' }]);
    const b = serializeGraph('W ', [n('b', 10.2), n('a')], [{ source: 'a', target: 'b' }]);
    expect(a).toBe(b);
    expect(serializeGraph('W', [n('a'), n('b', 90)], [{ source: 'a', target: 'b' }])).not.toBe(a);
  });
});

describe('nextPosition', () => {
  it('places new steps right of the rightmost existing one', () => {
    expect(nextPosition([])).toEqual({ x: 40, y: 80 });
    expect(nextPosition([n('a', 100), n('b', 400)]).x).toBeGreaterThan(400);
  });
});
