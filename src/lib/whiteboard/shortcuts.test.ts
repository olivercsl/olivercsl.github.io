import { describe, it, expect } from 'vitest';
import { actionFor, TOOLS, type KeyPress } from './shortcuts';

const key = (k: string, mods: Partial<KeyPress> = {}): KeyPress => ({ key: k, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });

describe('tool keys', () => {
  it('picks each tool with its own letter, in either case', () => {
    for (const t of TOOLS) {
      expect(actionFor(key(t.key))).toEqual({ do: 'tool', tool: t.id });
      expect(actionFor(key(t.key.toUpperCase(), { shiftKey: true }))).toEqual({ do: 'tool', tool: t.id });
    }
  });

  it('gives every tool a different letter and a name', () => {
    expect(new Set(TOOLS.map((t) => t.key)).size).toBe(TOOLS.length);
    expect(TOOLS.every((t) => t.label.length > 2)).toBe(true);
  });

  it('leaves browser shortcuts such as Ctrl+P and Alt+E alone', () => {
    expect(actionFor(key('p', { ctrlKey: true }))).toBeNull();
    expect(actionFor(key('e', { altKey: true }))).toBeNull();
  });
});

describe('editing keys', () => {
  it('works with Ctrl on Windows and Command on a Mac', () => {
    for (const mod of [{ ctrlKey: true }, { metaKey: true }]) {
      expect(actionFor(key('z', mod))).toEqual({ do: 'undo' });
      expect(actionFor(key('Z', { ...mod, shiftKey: true }))).toEqual({ do: 'redo' });
      expect(actionFor(key('y', mod))).toEqual({ do: 'redo' });
      expect(actionFor(key('s', mod))).toEqual({ do: 'download' });
      expect(actionFor(key('a', mod))).toEqual({ do: 'selectAll' });
      expect(actionFor(key('c', mod))).toEqual({ do: 'copy' });
      expect(actionFor(key('x', mod))).toEqual({ do: 'cut' });
    }
  });

  it('leaves paste to the browser, which is the only way to receive a screenshot', () => {
    expect(actionFor(key('v', { ctrlKey: true }))).toBeNull();
  });

  it('handles selection keys', () => {
    expect(actionFor(key('Delete'))).toEqual({ do: 'delete' });
    expect(actionFor(key('Backspace'))).toEqual({ do: 'delete' });
    expect(actionFor(key('Escape'))).toEqual({ do: 'cancel' });
    expect(actionFor(key('Enter'))).toEqual({ do: 'commit' });
  });

  it('changes brush size with the square brackets and zoom with plus, minus and zero', () => {
    expect(actionFor(key('['))).toEqual({ do: 'size', by: -1 });
    expect(actionFor(key(']'))).toEqual({ do: 'size', by: 1 });
    expect(actionFor(key('+', { shiftKey: true }))).toEqual({ do: 'zoom', by: 1 });
    expect(actionFor(key('='))).toEqual({ do: 'zoom', by: 1 });
    expect(actionFor(key('-'))).toEqual({ do: 'zoom', by: -1 });
    expect(actionFor(key('0'))).toEqual({ do: 'zoom', by: 0 });
  });

  it('ignores everything else', () => {
    expect(actionFor(key('Tab'))).toBeNull();
    expect(actionFor(key('ArrowDown'))).toBeNull();
  });
});
