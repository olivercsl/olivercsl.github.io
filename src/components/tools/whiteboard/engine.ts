import { floodFill } from '../../../lib/whiteboard/floodFill';
import { changedTiles } from '../../../lib/whiteboard/tiles';
import { History } from '../../../lib/whiteboard/history';
import { over, toHex, type Rgb } from '../../../lib/whiteboard/color';
import { arrowHead, boundsOf, clip, snapTo45, squareTo, union, type Point, type Rect } from '../../../lib/whiteboard/geometry';

export type StrokeTool = 'pen' | 'marker' | 'eraser';
export type ShapeTool = 'line' | 'arrow' | 'rect' | 'ellipse' | 'triangle';

export interface TextStyle {
  size: number;
  bold: boolean;
  family: string;
}

/** A part of the picture that has been picked up, or a pasted one not set down yet. */
export interface Piece {
  image: HTMLCanvasElement;
  rect: Rect;
  /** Where it was cut from. Null when it came from a file or the clipboard. */
  from: Rect | null;
}

interface Tile {
  x: number;
  y: number;
  pixels: ImageData;
}

/** One step of undo: some squares of the board, or the whole board when its size changed. */
type Step = { kind: 'tiles'; tiles: Tile[] } | { kind: 'board'; pixels: ImageData };

const TILE = 64;
/** Memory for undo. Steps hold only the squares that changed, so this is a long history. */
const UNDO_BYTES = 120_000_000;
const MARKER_ALPHA = 0.35;
export const LINE_HEIGHT = 1.25;

const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

export const fontOf = (t: TextStyle) => `${t.bold ? 'bold ' : ''}${t.size}px ${t.family}`;

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

const context = (c: HTMLCanvasElement) => c.getContext('2d', { willReadFrequently: true })!;

/**
 * The board: a see-through drawing layer, a preview layer above it for things
 * still being drawn, and a hidden copy of the drawing as it was after the last
 * finished step, which is what undo compares against. Everything stays in
 * these canvases in memory. Nothing here stores or sends anything.
 */
export class BoardEngine {
  private readonly d: CanvasRenderingContext2D;
  private readonly p: CanvasRenderingContext2D;
  private readonly savedCanvas = document.createElement('canvas');
  private readonly s: CanvasRenderingContext2D;
  private readonly history = new History<Step>(UNDO_BYTES);
  private stroke: { tool: StrokeTool; color: string; size: number; points: Point[] } | null = null;
  private shape: { tool: ShapeTool; from: Point; to: Point; color: string; size: number; fill: string | null } | null = null;
  piece: Piece | null = null;
  /** Screen pixels per board pixel, so handles stay the same size on screen. */
  scale = 1;

  constructor(
    readonly drawing: HTMLCanvasElement,
    readonly preview: HTMLCanvasElement,
    private readonly changed: () => void,
  ) {
    this.d = context(drawing);
    this.p = preview.getContext('2d')!;
    this.s = context(this.savedCanvas);
  }

  get width() {
    return this.drawing.width;
  }

  get height() {
    return this.drawing.height;
  }

  get canUndo() {
    return this.history.canUndo || this.piece !== null;
  }

  get canRedo() {
    return this.history.canRedo;
  }

  /** Something is half way through being drawn. */
  get busy() {
    return this.stroke !== null || this.shape !== null;
  }

  /** A fresh, empty board with nothing to undo. */
  reset(w: number, h: number) {
    this.setDimensions(w, h);
    this.stroke = null;
    this.shape = null;
    this.piece = null;
    this.history.clear();
    this.changed();
  }

  // --- freehand ---------------------------------------------------------------

  startStroke(tool: StrokeTool, at: Point, color: string, size: number) {
    this.stroke = { tool, color, size, points: [at] };
    if (tool === 'marker') this.redrawMarker();
    else {
      this.style(this.d, tool, color, size);
      this.d.beginPath();
      this.d.arc(at.x, at.y, size / 2, 0, Math.PI * 2);
      this.d.fill();
      this.unstyle(this.d);
    }
  }

  addPoints(points: Point[]) {
    const st = this.stroke;
    if (!st || points.length === 0) return;
    const first = st.points.length;
    st.points.push(...points);
    if (st.tool === 'marker') {
      this.redrawMarker();
      return;
    }
    this.style(this.d, st.tool, st.color, st.size);
    for (let i = first; i < st.points.length; i++) {
      const a = st.points[i - 1]!;
      const b = st.points[i]!;
      this.d.beginPath();
      if (i === 1) {
        this.d.moveTo(a.x, a.y);
        const m = mid(a, b);
        this.d.lineTo(m.x, m.y);
      } else {
        const start = mid(st.points[i - 2]!, a);
        const end = mid(a, b);
        this.d.moveTo(start.x, start.y);
        this.d.quadraticCurveTo(a.x, a.y, end.x, end.y);
      }
      this.d.stroke();
    }
    this.unstyle(this.d);
  }

  endStroke() {
    const st = this.stroke;
    if (!st) return;
    this.stroke = null;
    if (st.tool === 'marker') {
      this.clearPreview();
      this.d.save();
      // Like ink on paper: a highlighter over black writing leaves it black.
      this.d.globalCompositeOperation = 'multiply';
      this.markerPath(this.d, st);
      this.d.restore();
    } else if (st.points.length > 1) {
      const a = st.points[st.points.length - 2]!;
      const b = st.points[st.points.length - 1]!;
      const m = mid(a, b);
      this.style(this.d, st.tool, st.color, st.size);
      this.d.beginPath();
      this.d.moveTo(m.x, m.y);
      this.d.lineTo(b.x, b.y);
      this.d.stroke();
      this.unstyle(this.d);
    }
    this.commit(boundsOf(st.points, st.size / 2 + 2, this.width, this.height));
  }

  private style(ctx: CanvasRenderingContext2D, tool: StrokeTool, color: string, size: number) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = size;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    // The eraser clears, so whatever the board's colour is shows through again.
    if (tool === 'eraser') ctx.globalCompositeOperation = 'destination-out';
  }

  private unstyle(ctx: CanvasRenderingContext2D) {
    ctx.restore();
  }

  /** The whole highlighter stroke in one go, so crossing itself doesn't make it darker. */
  private markerPath(ctx: CanvasRenderingContext2D, st: { color: string; size: number; points: Point[] }) {
    ctx.save();
    ctx.globalAlpha = MARKER_ALPHA;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = st.size;
    ctx.strokeStyle = st.color;
    ctx.beginPath();
    const [first, ...rest] = st.points;
    ctx.moveTo(first!.x, first!.y);
    if (rest.length === 0) ctx.lineTo(first!.x, first!.y + 0.01);
    for (let i = 1; i < st.points.length - 1; i++) {
      const m = mid(st.points[i]!, st.points[i + 1]!);
      ctx.quadraticCurveTo(st.points[i]!.x, st.points[i]!.y, m.x, m.y);
    }
    const last = st.points[st.points.length - 1]!;
    if (rest.length) ctx.lineTo(last.x, last.y);
    ctx.stroke();
    ctx.restore();
  }

  private redrawMarker() {
    this.clearPreview();
    if (this.stroke) this.markerPath(this.p, this.stroke);
  }

  // --- shapes -----------------------------------------------------------------

  startShape(tool: ShapeTool, at: Point, color: string, size: number, fill: string | null) {
    this.shape = { tool, from: at, to: at, color, size, fill };
  }

  moveShape(to: Point, constrain: boolean) {
    const sh = this.shape;
    if (!sh) return;
    const straight = sh.tool === 'line' || sh.tool === 'arrow';
    sh.to = constrain ? (straight ? snapTo45(sh.from, to) : squareTo(sh.from, to)) : to;
    this.clearPreview();
    this.paintShape(this.p, sh);
  }

  endShape() {
    const sh = this.shape;
    if (!sh) return;
    this.shape = null;
    this.clearPreview();
    if (Math.hypot(sh.to.x - sh.from.x, sh.to.y - sh.from.y) < 2) return;
    this.paintShape(this.d, sh);
    const points = [sh.from, sh.to];
    if (sh.tool === 'arrow') points.push(...arrowHead(sh.from, sh.to, sh.size));
    this.commit(boundsOf(points, sh.size + 2, this.width, this.height));
  }

  private paintShape(ctx: CanvasRenderingContext2D, sh: NonNullable<BoardEngine['shape']>) {
    const { from: a, to: b } = sh;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = sh.size;
    ctx.strokeStyle = sh.color;
    ctx.beginPath();
    if (sh.tool === 'line' || sh.tool === 'arrow') {
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      if (sh.tool === 'arrow') {
        const [l, r] = arrowHead(a, b, sh.size);
        ctx.fillStyle = sh.color;
        ctx.beginPath();
        ctx.moveTo(b.x, b.y);
        ctx.lineTo(l.x, l.y);
        ctx.lineTo(r.x, r.y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    } else {
      if (sh.tool === 'rect') ctx.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      if (sh.tool === 'ellipse') {
        ctx.ellipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2, 0, 0, Math.PI * 2);
      }
      if (sh.tool === 'triangle') {
        ctx.moveTo((a.x + b.x) / 2, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.lineTo(a.x, b.y);
        ctx.closePath();
      }
      if (sh.fill) {
        ctx.fillStyle = sh.fill;
        ctx.fill();
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Drops whatever is half way through being drawn. */
  cancelAction() {
    if (this.stroke) this.restore();
    this.stroke = null;
    this.shape = null;
    this.redrawPreview();
  }

  // --- fill, picker, text -------------------------------------------------------

  fill(at: Point, color: Rgb, board: Rgb) {
    const all = this.d.getImageData(0, 0, this.width, this.height);
    const changed = floodFill(all.data, this.width, this.height, at.x, at.y, color, board);
    if (!changed) return;
    this.d.putImageData(all, 0, 0, changed.x, changed.y, changed.w, changed.h);
    this.commit(changed);
  }

  colorAt(at: Point, board: Rgb): string | null {
    const x = Math.floor(at.x);
    const y = Math.floor(at.y);
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return null;
    const [r, g, b, a] = this.d.getImageData(x, y, 1, 1).data;
    return toHex(over({ r: r!, g: g!, b: b!, a: a! }, board));
  }

  measureText(text: string, style: TextStyle): { w: number; h: number } {
    this.d.save();
    this.d.font = fontOf(style);
    const lines = text.split('\n');
    const w = Math.max(...lines.map((l) => this.d.measureText(l || ' ').width));
    this.d.restore();
    return { w, h: lines.length * style.size * LINE_HEIGHT };
  }

  drawText(text: string, at: Point, style: TextStyle, color: string) {
    if (text.trim() === '') return;
    const { w, h } = this.measureText(text, style);
    this.d.save();
    this.d.font = fontOf(style);
    this.d.fillStyle = color;
    this.d.textBaseline = 'alphabetic';
    // The same place the browser puts it inside the text box, so nothing shifts when it is set down.
    const m = this.d.measureText('Mg');
    const top = (style.size * LINE_HEIGHT - (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent)) / 2 + m.fontBoundingBoxAscent;
    text.split('\n').forEach((line, i) => this.d.fillText(line, at.x, at.y + top + i * style.size * LINE_HEIGHT));
    this.d.restore();
    this.commit(boundsOf([at, { x: at.x + w, y: at.y + h }], style.size / 2, this.width, this.height));
  }

  // --- selecting, moving, pasting ------------------------------------------------

  showMarquee(r: Rect | null) {
    this.clearPreview();
    if (r) this.outline(r, false);
  }

  /** Picks up part of the picture. */
  lift(r: Rect): boolean {
    this.dropPiece();
    const x = Math.round(r.x);
    const y = Math.round(r.y);
    const from = clip({ x, y, w: Math.round(r.x + r.w) - x, h: Math.round(r.y + r.h) - y }, this.width, this.height);
    if (!from || from.w < 2 || from.h < 2) {
      this.clearPreview();
      return false;
    }
    const image = makeCanvas(from.w, from.h);
    context(image).drawImage(this.drawing, from.x, from.y, from.w, from.h, 0, 0, from.w, from.h);
    this.d.clearRect(from.x, from.y, from.w, from.h);
    this.piece = { image, rect: { ...from }, from };
    this.redrawPreview();
    this.changed();
    return true;
  }

  /** Puts a picture on the board to be placed. */
  addPiece(image: HTMLCanvasElement, rect: Rect) {
    this.dropPiece();
    this.piece = { image, rect, from: null };
    this.redrawPreview();
    this.changed();
  }

  setPieceRect(r: Rect) {
    if (!this.piece) return;
    const moved = r.w === this.piece.rect.w && r.h === this.piece.rect.h;
    // Whole pixels, so moving something doesn't blur it.
    this.piece.rect = moved ? { ...r, x: Math.round(r.x), y: Math.round(r.y) } : r;
    this.redrawPreview();
  }

  /** Sets the piece down where it is. */
  dropPiece() {
    const pc = this.piece;
    if (!pc) return;
    this.piece = null;
    this.paintPiece(this.d, pc);
    const r = boundsOf([pc.rect, { x: pc.rect.x + pc.rect.w, y: pc.rect.y + pc.rect.h }], 1, this.width, this.height);
    this.clearPreview();
    this.commit(pc.from && r ? union(pc.from, r) : (pc.from ?? r));
    this.changed();
  }

  /** Puts a lifted piece back where it came from; a pasted one goes away. */
  cancelPiece() {
    if (!this.piece) return;
    this.piece = null;
    this.restore();
    this.clearPreview();
    this.changed();
  }

  deletePiece() {
    const pc = this.piece;
    if (!pc) return;
    this.piece = null;
    this.clearPreview();
    this.commit(pc.from);
    this.changed();
  }

  /** The picture, or the piece if there is one, at its size on the board. */
  copyOut(background: string | null): HTMLCanvasElement {
    const pc = this.piece;
    if (!pc) return this.exportCanvas(background);
    const c = makeCanvas(Math.max(1, Math.round(pc.rect.w)), Math.max(1, Math.round(pc.rect.h)));
    context(c).drawImage(pc.image, 0, 0, c.width, c.height);
    return c;
  }

  cropToPiece() {
    const pc = this.piece;
    if (!pc) return;
    const r = boundsOf([pc.rect, { x: pc.rect.x + pc.rect.w, y: pc.rect.y + pc.rect.h }], 0, this.width, this.height);
    if (!r) return;
    this.piece = null;
    this.paintPiece(this.d, pc);
    this.replaceBoard(r.w, r.h, this.d.getImageData(r.x, r.y, r.w, r.h));
  }

  private paintPiece(ctx: CanvasRenderingContext2D, pc: Piece) {
    const { x, y, w, h } = pc.rect;
    ctx.save();
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(pc.image, x, y, w, h);
    ctx.restore();
  }

  // --- the board as a whole -------------------------------------------------------

  clear() {
    this.piece = null;
    this.d.clearRect(0, 0, this.width, this.height);
    this.clearPreview();
    this.commit({ x: 0, y: 0, w: this.width, h: this.height });
    this.changed();
  }

  /** A new size, keeping what is on the board in its top left corner. */
  resize(w: number, h: number) {
    this.dropPiece();
    if (w === this.width && h === this.height) return;
    const keep = this.d.getImageData(0, 0, Math.min(w, this.width), Math.min(h, this.height));
    this.replaceBoard(w, h, keep);
  }

  /** The board becomes this picture. */
  become(image: HTMLCanvasElement) {
    this.piece = null;
    this.replaceBoard(image.width, image.height, context(image).getImageData(0, 0, image.width, image.height));
  }

  get hasInk(): boolean {
    if (this.piece) return true;
    const { data } = this.d.getImageData(0, 0, this.width, this.height);
    for (let i = 3; i < data.length; i += 4) if (data[i]) return true;
    return false;
  }

  exportCanvas(background: string | null): HTMLCanvasElement {
    const c = makeCanvas(this.width, this.height);
    const ctx = context(c);
    if (background) {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, c.width, c.height);
    }
    ctx.drawImage(this.drawing, 0, 0);
    if (this.piece) this.paintPiece(ctx, this.piece);
    return c;
  }

  // --- undo -------------------------------------------------------------------------

  undo() {
    // Something picked up but not set down is the latest thing done.
    if (this.piece) {
      this.cancelPiece();
      return;
    }
    this.swap(this.history.undo());
  }

  redo() {
    this.dropPiece();
    this.swap(this.history.redo());
  }

  /** Puts a step's pixels on the board and keeps the ones they replace, which makes undo and redo the same move. */
  private swap(step: Step | null) {
    if (!step) return;
    if (step.kind === 'tiles') {
      for (const t of step.tiles) {
        const now = this.d.getImageData(t.x, t.y, t.pixels.width, t.pixels.height);
        this.d.putImageData(t.pixels, t.x, t.y);
        this.s.putImageData(t.pixels, t.x, t.y);
        t.pixels = now;
      }
    } else {
      const now = this.d.getImageData(0, 0, this.width, this.height);
      this.setDimensions(step.pixels.width, step.pixels.height);
      this.d.putImageData(step.pixels, 0, 0);
      this.s.putImageData(step.pixels, 0, 0);
      step.pixels = now;
    }
    this.clearPreview();
    this.changed();
  }

  /** Records what changed inside `r` since the last finished step. */
  private commit(r: Rect | null) {
    if (!r) return;
    const before = this.s.getImageData(r.x, r.y, r.w, r.h);
    const after = this.d.getImageData(r.x, r.y, r.w, r.h);
    const tiles = changedTiles(before.data, after.data, r.w, r.h, TILE);
    if (tiles.length === 0) return;
    let bytes = 0;
    const step: Step = {
      kind: 'tiles',
      tiles: tiles.map((t) => {
        const x = r.x + t.x;
        const y = r.y + t.y;
        bytes += t.w * t.h * 4;
        return { x, y, pixels: this.s.getImageData(x, y, t.w, t.h) };
      }),
    };
    this.history.push(step, bytes);
    this.s.putImageData(after, r.x, r.y);
    this.changed();
  }

  private replaceBoard(w: number, h: number, pixels: ImageData) {
    const before = this.s.getImageData(0, 0, this.width, this.height);
    this.setDimensions(w, h);
    this.d.putImageData(pixels, 0, 0);
    this.s.putImageData(pixels, 0, 0);
    this.history.push({ kind: 'board', pixels: before }, before.data.length);
    this.changed();
  }

  private setDimensions(w: number, h: number) {
    for (const c of [this.drawing, this.preview, this.savedCanvas]) {
      c.width = w;
      c.height = h;
    }
  }

  /** Back to the last finished step. */
  private restore() {
    this.d.clearRect(0, 0, this.width, this.height);
    this.d.drawImage(this.savedCanvas, 0, 0);
  }

  // --- preview layer ------------------------------------------------------------------

  clearPreview() {
    this.p.clearRect(0, 0, this.width, this.height);
  }

  redrawPreview() {
    this.clearPreview();
    if (!this.piece) return;
    this.paintPiece(this.p, this.piece);
    this.outline(this.piece.rect, true);
  }

  private outline(r: Rect, handles: boolean) {
    const ctx = this.p;
    const unit = 1 / this.scale;
    ctx.save();
    ctx.lineWidth = 1.5 * unit;
    ctx.strokeStyle = '#ffffff';
    ctx.strokeRect(r.x, r.y, r.w, r.h);
    ctx.setLineDash([6 * unit, 4 * unit]);
    ctx.strokeStyle = '#0071e3';
    ctx.strokeRect(r.x, r.y, r.w, r.h);
    ctx.setLineDash([]);
    if (handles) {
      const size = 9 * unit;
      for (const [x, y] of [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]] as const) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(x - size / 2, y - size / 2, size, size);
        ctx.strokeRect(x - size / 2, y - size / 2, size, size);
      }
    }
    ctx.restore();
  }
}
