import { describe, it, expect } from 'vitest';
import { History } from './history';

describe('History', () => {
  it('undoes and redoes in order', () => {
    const h = new History<string>(100);
    h.push('a', 1);
    h.push('b', 1);
    expect(h.undo()).toBe('b');
    expect(h.undo()).toBe('a');
    expect(h.redo()).toBe('a');
    expect(h.redo()).toBe('b');
  });

  it('says whether there is anything to undo or redo', () => {
    const h = new History<string>(100);
    expect([h.canUndo, h.canRedo]).toEqual([false, false]);
    h.push('a', 1);
    expect([h.canUndo, h.canRedo]).toEqual([true, false]);
    h.undo();
    expect([h.canUndo, h.canRedo]).toEqual([false, true]);
  });

  it('gives null at either end', () => {
    const h = new History<string>(100);
    expect(h.undo()).toBeNull();
    expect(h.redo()).toBeNull();
  });

  it('drops the redo steps once something new is drawn', () => {
    const h = new History<string>(100);
    h.push('a', 1);
    h.undo();
    h.push('b', 1);
    expect(h.canRedo).toBe(false);
    expect(h.undo()).toBe('b');
    expect(h.undo()).toBeNull();
  });

  it('forgets the oldest steps when memory runs out', () => {
    const h = new History<string>(10);
    h.push('a', 5);
    h.push('b', 5);
    h.push('c', 5);
    expect(h.undo()).toBe('c');
    expect(h.undo()).toBe('b');
    expect(h.undo()).toBeNull();
  });

  it('always keeps the latest step, even one bigger than the limit', () => {
    const h = new History<string>(10);
    h.push('huge', 500);
    expect(h.undo()).toBe('huge');
  });

  it('starts over when cleared', () => {
    const h = new History<string>(10);
    h.push('a', 1);
    h.clear();
    expect([h.canUndo, h.canRedo]).toEqual([false, false]);
  });
});
