/** Undo and redo, limited by how much memory the steps take rather than by their number. */
export class History<T> {
  private done: { entry: T; cost: number }[] = [];
  private undone: { entry: T; cost: number }[] = [];

  constructor(private readonly budget: number) {}

  push(entry: T, cost: number): void {
    this.undone = [];
    this.done.push({ entry, cost });
    let total = this.done.reduce((sum, s) => sum + s.cost, 0);
    while (total > this.budget && this.done.length > 1) total -= this.done.shift()!.cost;
  }

  undo(): T | null {
    const step = this.done.pop();
    if (!step) return null;
    this.undone.push(step);
    return step.entry;
  }

  redo(): T | null {
    const step = this.undone.pop();
    if (!step) return null;
    this.done.push(step);
    return step.entry;
  }

  clear(): void {
    this.done = [];
    this.undone = [];
  }

  get canUndo(): boolean {
    return this.done.length > 0;
  }

  get canRedo(): boolean {
    return this.undone.length > 0;
  }
}
