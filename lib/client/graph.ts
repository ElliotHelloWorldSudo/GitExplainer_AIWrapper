// Graph helpers for the architecture view: folder aggregation, a small
// layered (Sugiyama-style) layout, and strongly connected components.

export interface LayoutNode {
  id: string;
  x: number;
  y: number;
  layer: number;
}

export interface LayoutEdge {
  from: string;
  to: string;
  weight: number;
  back: boolean;
}

export const NODE_W = 188;
export const NODE_H = 40;
const GAP_X = 96;
const GAP_Y = 18;

export function layeredLayout(ids: string[], edges: { from: string; to: string; weight: number }[]) {
  const out = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const e of edges) out.get(e.from)?.push(e.to);

  // 1. Find back edges with a DFS so the rest form a DAG.
  const state = new Map<string, number>();
  const back = new Set<string>();
  const visit = (start: string) => {
    const stack: [string, number][] = [[start, 0]];
    state.set(start, 1);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const next = out.get(top[0])![top[1]++];
      if (next === undefined) {
        state.set(top[0], 2);
        stack.pop();
      } else if (state.get(next) === 1) {
        back.add(`${top[0]}\u0000${next}`);
      } else if (!state.get(next)) {
        state.set(next, 1);
        stack.push([next, 0]);
      }
    }
  };
  for (const id of ids) if (!state.get(id)) visit(id);

  const dag = edges.filter((e) => !back.has(`${e.from}\u0000${e.to}`) && e.from !== e.to);

  // 2. Longest-path layering (importers on the left, dependencies to the right).
  const indeg = new Map(ids.map((id) => [id, 0]));
  for (const e of dag) indeg.set(e.to, indeg.get(e.to)! + 1);
  const layer = new Map(ids.map((id) => [id, 0]));
  const queue = ids.filter((id) => indeg.get(id) === 0);
  const dagOut = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const e of dag) dagOut.get(e.from)!.push(e.to);
  while (queue.length) {
    const id = queue.shift()!;
    for (const to of dagOut.get(id)!) {
      layer.set(to, Math.max(layer.get(to)!, layer.get(id)! + 1));
      indeg.set(to, indeg.get(to)! - 1);
      if (indeg.get(to) === 0) queue.push(to);
    }
  }

  // 3. Order within layers with a few barycenter sweeps.
  const layers: string[][] = [];
  for (const id of [...ids].sort()) (layers[layer.get(id)!] ??= []).push(id);
  const neighbors = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const e of dag) {
    neighbors.get(e.from)!.push(e.to);
    neighbors.get(e.to)!.push(e.from);
  }
  const pos = new Map<string, number>();
  const index = () => layers.forEach((l) => l?.forEach((id, i) => pos.set(id, i / Math.max(1, l.length - 1))));
  index();
  for (let sweep = 0; sweep < 6; sweep++) {
    const order = sweep % 2 === 0 ? layers.keys() : [...layers.keys()].reverse();
    for (const li of order) {
      const l = layers[li];
      if (!l) continue;
      const bary = new Map(
        l.map((id) => {
          const ns = neighbors.get(id)!.filter((n) => layer.get(n) !== li);
          return [id, ns.length ? ns.reduce((s, n) => s + pos.get(n)!, 0) / ns.length : pos.get(id)!];
        }),
      );
      l.sort((a, b) => bary.get(a)! - bary.get(b)!);
      index();
    }
  }

  // 4. Coordinates, each layer centred vertically.
  const tallest = Math.max(...layers.map((l) => l?.length ?? 0));
  const nodes: LayoutNode[] = [];
  layers.forEach((l, li) => {
    if (!l) return;
    const offset = ((tallest - l.length) * (NODE_H + GAP_Y)) / 2;
    l.forEach((id, i) => nodes.push({ id, layer: li, x: li * (NODE_W + GAP_X), y: offset + i * (NODE_H + GAP_Y) }));
  });

  return {
    nodes,
    edges: edges.filter((e) => e.from !== e.to).map((e) => ({ ...e, back: back.has(`${e.from}\u0000${e.to}`) })),
    width: Math.max(1, layers.length) * (NODE_W + GAP_X) - GAP_X,
    height: tallest * (NODE_H + GAP_Y) - GAP_Y,
  };
}

export function groupKey(path: string, depth: number) {
  const parts = path.split("/");
  if (parts.length === 1) return "(root)";
  return parts.slice(0, Math.min(depth, parts.length - 1)).join("/");
}

export function folderGraph(nodes: string[], edges: { from: string; to: string }[], depth: number, limit = 60) {
  const files = new Map<string, number>();
  for (const n of nodes) files.set(groupKey(n, depth), (files.get(groupKey(n, depth)) ?? 0) + 1);
  const weights = new Map<string, number>();
  for (const e of edges) {
    const a = groupKey(e.from, depth);
    const b = groupKey(e.to, depth);
    if (a === b) continue;
    const key = `${a}\u0000${b}`;
    weights.set(key, (weights.get(key) ?? 0) + 1);
  }
  const degree = new Map<string, number>();
  for (const [key, w] of weights) {
    const [a, b] = key.split("\u0000");
    degree.set(a, (degree.get(a) ?? 0) + w);
    degree.set(b, (degree.get(b) ?? 0) + w);
  }
  const ranked = [...files.keys()].sort((a, b) => (degree.get(b) ?? 0) - (degree.get(a) ?? 0) || files.get(b)! - files.get(a)!);
  const kept = new Set(ranked.slice(0, limit));
  return {
    ids: [...kept],
    files,
    total: files.size,
    edges: [...weights]
      .map(([key, weight]) => {
        const [from, to] = key.split("\u0000");
        return { from, to, weight };
      })
      .filter((e) => kept.has(e.from) && kept.has(e.to)),
  };
}

// Tarjan's algorithm; returns components with more than one node (import cycles).
export function importCycles(nodes: string[], edges: { from: string; to: string }[]) {
  const out = new Map<string, string[]>(nodes.map((n) => [n, []]));
  for (const e of edges) out.get(e.from)?.push(e.to);
  let counter = 0;
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const result: string[][] = [];

  for (const root of nodes) {
    if (idx.has(root)) continue;
    const work: [string, number][] = [[root, 0]];
    idx.set(root, counter);
    low.set(root, counter++);
    stack.push(root);
    onStack.add(root);
    while (work.length) {
      const frame = work[work.length - 1];
      const [v] = frame;
      const w = out.get(v)![frame[1]++];
      if (w !== undefined) {
        if (!idx.has(w)) {
          idx.set(w, counter);
          low.set(w, counter++);
          stack.push(w);
          onStack.add(w);
          work.push([w, 0]);
        } else if (onStack.has(w)) {
          low.set(v, Math.min(low.get(v)!, idx.get(w)!));
        }
        continue;
      }
      work.pop();
      if (work.length) {
        const parent = work[work.length - 1][0];
        low.set(parent, Math.min(low.get(parent)!, low.get(v)!));
      }
      if (low.get(v) === idx.get(v)) {
        const comp: string[] = [];
        let x: string;
        do {
          x = stack.pop()!;
          onStack.delete(x);
          comp.push(x);
        } while (x !== v);
        if (comp.length > 1) result.push(comp.sort());
      }
    }
  }
  return result.sort((a, b) => b.length - a.length);
}
