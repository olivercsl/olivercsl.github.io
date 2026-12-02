import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  Circle, Copy, Crop, Download, Eraser, Hand, Highlighter, ImagePlus, Maximize, MoveUpRight, PaintBucket, Pencil, Pipette,
  Redo2, Scaling, Slash, Square, SquareDashed, Trash2, Triangle, Type, Undo2, ZoomIn, ZoomOut, type LucideIcon,
} from 'lucide-react';
import { BoardEngine, LINE_HEIGHT, type ShapeTool, type StrokeTool } from './engine';
import { PALETTE, parseHex } from '../../../lib/whiteboard/color';
import { handleAt, rectFrom, resizeTo, type Handle, type Point, type Rect } from '../../../lib/whiteboard/geometry';
import { ACCEPT, FORMATS, extensionFor, fileName, isDrawableImage, type FormatId } from '../../../lib/whiteboard/file';
import { SIZE_PRESETS, checkSize, defaultSize, shrinkToLimit } from '../../../lib/whiteboard/size';
import { TOOLS, actionFor, type Tool } from '../../../lib/whiteboard/shortcuts';
import { clampZoom, fitZoom, stepZoom, toBoard } from '../../../lib/whiteboard/view';

const ICONS: Record<Tool, LucideIcon> = {
  pen: Pencil, marker: Highlighter, eraser: Eraser, fill: PaintBucket, line: Slash, arrow: MoveUpRight, rect: Square,
  ellipse: Circle, triangle: Triangle, text: Type, select: SquareDashed, pick: Pipette, hand: Hand,
};

/** What each tool does, and what a mouse and keyboard add. Phones see only the first part. */
const HINTS: Record<Tool, { does: string; extra?: string }> = {
  pen: { does: 'Drag to draw.', extra: 'The right mouse button draws with colour 2.' },
  marker: { does: 'Drag over something to highlight it. Writing underneath stays readable.' },
  eraser: { does: 'Drag to rub out.' },
  fill: { does: 'Click inside an area to fill it with colour 1.' },
  line: { does: 'Drag from one end to the other.', extra: 'Hold Shift to keep it level, upright or diagonal.' },
  arrow: { does: 'Drag from the tail to the point.', extra: 'Hold Shift to keep it level, upright or diagonal.' },
  rect: { does: 'Drag from corner to corner.', extra: 'Hold Shift for a square.' },
  ellipse: { does: 'Drag from corner to corner.', extra: 'Hold Shift for a circle.' },
  triangle: { does: 'Drag from corner to corner.', extra: 'Hold Shift for equal sides.' },
  text: { does: 'Click where the text should start, type, then click somewhere else.', extra: 'Esc throws it away.' },
  select: { does: 'Drag a box around something. Then drag it to move it, or drag a corner to resize it.', extra: 'Delete removes it.' },
  pick: { does: 'Click a colour on the board to use it as colour 1.' },
  hand: { does: 'Drag to move around when you are zoomed in.' },
};

type SizeGroup = 'pen' | 'marker' | 'eraser' | 'shape' | 'text';
const SIZES: Record<SizeGroup, { min: number; max: number; start: number }> = {
  pen: { min: 1, max: 100, start: 6 },
  marker: { min: 8, max: 120, start: 36 },
  eraser: { min: 4, max: 200, start: 50 },
  shape: { min: 1, max: 60, start: 6 },
  // Sixteen is also the smallest text iPhones show without zooming the page in.
  text: { min: 16, max: 200, start: 44 },
};
const GROUP: Partial<Record<Tool, SizeGroup>> = {
  pen: 'pen', marker: 'marker', eraser: 'eraser', line: 'shape', arrow: 'shape', rect: 'shape', ellipse: 'shape', triangle: 'shape', text: 'text',
};

const FONTS = [
  { id: 'sans', label: 'Sans', family: 'Arial, Helvetica, sans-serif' },
  { id: 'serif', label: 'Serif', family: 'Georgia, "Times New Roman", serif' },
  { id: 'mono', label: 'Mono', family: '"Courier New", Courier, monospace' },
];

/** What the pointer is doing right now. */
type Drag =
  | { kind: 'stroke' | 'shape'; id: number }
  | { kind: 'marquee'; id: number; from: Point; to: Point }
  | { kind: 'move'; id: number; from: Point; rect: Rect }
  | { kind: 'resize'; id: number; handle: Exclude<Handle, 'move'>; rect: Rect }
  | { kind: 'pan'; id: number; x: number; y: number }
  | { kind: 'tap'; id: number; at: Point; secondary: boolean };

/** Keeps a place on the board under a place in the view while the zoom changes. */
interface Anchor {
  board: Point;
  view: Point;
}

const VIEW_PADDING = 16;

const iconButton =
  'inline-flex items-center justify-center w-10 h-10 rounded-lg text-tx-primary hover:bg-surface-hover disabled:opacity-35 disabled:hover:bg-transparent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent';
const textButton =
  'inline-flex items-center gap-1.5 h-10 px-3 rounded-lg text-sm font-semibold text-tx-primary border border-black/10 bg-white hover:bg-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-accent';
const field =
  'h-10 px-2.5 rounded-lg border border-black/10 bg-white text-sm text-tx-primary focus:outline-none focus:ring-2 focus:ring-accent/40';

export const Whiteboard = () => {
  const viewRef = useRef<HTMLDivElement>(null);
  const drawingRef = useRef<HTMLCanvasElement>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const ringRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const engineRef = useRef<BoardEngine | null>(null);
  const drag = useRef<Drag | null>(null);
  const touches = useRef(new Map<number, Point>());
  const pinch = useRef<{ distance: number; zoom: number; board: Point } | null>(null);
  const spaceHeld = useRef(false);
  const copied = useRef<HTMLCanvasElement | null>(null);
  const fitted = useRef(true);
  const anchor = useRef<Anchor | null>(null);
  const unsaved = useRef(false);

  const [tool, setTool] = useState<Tool>('pen');
  const [color1, setColor1] = useState('#000000');
  const [color2, setColor2] = useState('#ffffff');
  const [active, setActive] = useState<1 | 2>(1);
  const [sizes, setSizes] = useState<Record<SizeGroup, number>>({
    pen: SIZES.pen.start, marker: SIZES.marker.start, eraser: SIZES.eraser.start, shape: SIZES.shape.start, text: SIZES.text.start,
  });
  const [group, setGroup] = useState<SizeGroup>('pen');
  const [fillShapes, setFillShapes] = useState(false);
  const [bold, setBold] = useState(false);
  const [font, setFont] = useState('sans');
  const [boardColor, setBoardColor] = useState('#ffffff');
  const [format, setFormat] = useState<FormatId>('png');
  const [zoom, setZoom] = useState(0);
  const [board, setBoard] = useState({ w: 1600, h: 1000, canUndo: false, canRedo: false, hasPiece: false });
  const [text, setText] = useState<{ at: Point; value: string } | null>(null);
  const [sizeOpen, setSizeOpen] = useState(false);
  const [sizeDraft, setSizeDraft] = useState({ w: '1600', h: '1000' });
  const [sizeError, setSizeError] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  const textStyle = { size: sizes.text, bold, family: FONTS.find((f) => f.id === font)!.family };
  const size = sizes[group];
  const range = SIZES[group];

  // --- start up -----------------------------------------------------------------

  useEffect(() => {
    const engine: BoardEngine = new BoardEngine(drawingRef.current!, previewRef.current!, () => {
      unsaved.current = true;
      setBoard({ w: engine.width, h: engine.height, canUndo: engine.canUndo, canRedo: engine.canRedo, hasPiece: engine.piece !== null });
    });
    engineRef.current = engine;
    const start = defaultSize(viewRef.current!.clientWidth, viewRef.current!.clientHeight);
    engine.reset(start.w, start.h);
    unsaved.current = false;
    fit();
  }, []);

  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(null), 4000);
    return () => clearTimeout(t);
  }, [message]);

  // Nothing is stored, so closing the tab loses the drawing: ask first.
  useEffect(() => {
    const ask = (e: BeforeUnloadEvent) => {
      if (unsaved.current && engineRef.current?.hasInk) e.preventDefault();
    };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, []);

  // --- zoom -----------------------------------------------------------------------

  const fit = () => {
    const view = viewRef.current;
    const engine = engineRef.current;
    if (!view || !engine) return;
    fitted.current = true;
    const z = fitZoom(view.clientWidth - VIEW_PADDING, view.clientHeight - VIEW_PADDING, engine.width, engine.height);
    setZoom(Math.floor(z * 1000) / 1000);
  };

  useLayoutEffect(() => {
    if (engineRef.current) fit();
  }, [board.w, board.h]);

  useEffect(() => {
    const observer = new ResizeObserver(() => fitted.current && fit());
    observer.observe(viewRef.current!);
    return () => observer.disconnect();
  }, []);

  const settleAnchor = () => {
    const view = viewRef.current;
    const engine = engineRef.current;
    const a = anchor.current;
    anchor.current = null;
    if (!view || !engine || !a) return;
    const v = view.getBoundingClientRect();
    const c = drawingRef.current!.getBoundingClientRect();
    view.scrollLeft += c.left + (a.board.x * c.width) / engine.width - (v.left + a.view.x);
    view.scrollTop += c.top + (a.board.y * c.height) / engine.height - (v.top + a.view.y);
  };

  useLayoutEffect(() => {
    const engine = engineRef.current;
    if (!engine || zoom === 0) return;
    engine.scale = zoom;
    engine.redrawPreview();
    settleAnchor();
  }, [zoom]);

  /** Zooms, keeping the place under (clientX, clientY) where it is; the middle of the view by default. */
  const zoomTo = (z: number, clientX?: number, clientY?: number, at?: Point) => {
    const view = viewRef.current;
    if (!view) return;
    fitted.current = false;
    const v = view.getBoundingClientRect();
    const place = { x: (clientX ?? v.left + v.width / 2) - v.left, y: (clientY ?? v.top + v.height / 2) - v.top };
    anchor.current = { view: place, board: at ?? onBoard({ clientX: v.left + place.x, clientY: v.top + place.y }) };
    const next = clampZoom(z);
    if (next === zoom) settleAnchor();
    else setZoom(next);
  };

  // Ctrl or Command with the wheel, and pinching a trackpad, which browsers report the same way.
  useEffect(() => {
    const view = viewRef.current!;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomTo(zoom * Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
    };
    view.addEventListener('wheel', wheel, { passive: false });
    return () => view.removeEventListener('wheel', wheel);
  }, [zoom]);

  // --- helpers ----------------------------------------------------------------------

  const onBoard = (e: { clientX: number; clientY: number }): Point => {
    const engine = engineRef.current!;
    return toBoard(e.clientX, e.clientY, drawingRef.current!.getBoundingClientRect(), engine.width, engine.height);
  };

  const commitText = () => {
    if (!text) return;
    engineRef.current?.drawText(text.value, text.at, textStyle, color1);
    setText(null);
  };

  const chooseTool = (t: Tool) => {
    const engine = engineRef.current;
    commitText();
    engine?.cancelAction();
    drag.current = null;
    if (t !== 'select') engine?.dropPiece();
    setTool(t);
    const g = GROUP[t];
    if (g) setGroup(g);
  };

  const setActiveColor = (hex: string) => (active === 1 ? setColor1(hex) : setColor2(hex));

  const changeSize = (value: number) => {
    const v = Math.min(range.max, Math.max(range.min, Math.round(value)));
    setSizes((s) => ({ ...s, [group]: v }));
  };

  // --- pointer ------------------------------------------------------------------------

  const startPinch = () => {
    const engine = engineRef.current!;
    engine.cancelAction();
    drag.current = null;
    const [a, b] = [...touches.current.values()];
    const middle = { clientX: (a!.x + b!.x) / 2, clientY: (a!.y + b!.y) / 2 };
    pinch.current = { distance: Math.max(1, Math.hypot(a!.x - b!.x, a!.y - b!.y)), zoom, board: onBoard(middle) };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const engine = engineRef.current;
    const view = viewRef.current;
    if (!engine || !view || e.target === textRef.current) return;
    const box = view.getBoundingClientRect();
    const onScrollbar = e.clientX - box.left - view.clientLeft >= view.clientWidth || e.clientY - box.top - view.clientTop >= view.clientHeight;
    if (onScrollbar) return;

    if (e.pointerType === 'touch') {
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.current.size === 2) {
        startPinch();
        return;
      }
    }
    if (drag.current || pinch.current) return;

    e.preventDefault();
    view.focus({ preventScroll: true });
    view.setPointerCapture(e.pointerId);
    if (text) {
      commitText();
      return;
    }

    const id = e.pointerId;
    const at = onBoard(e);
    const secondary = e.button === 2;
    const color = secondary ? color2 : color1;
    if (tool === 'hand' || spaceHeld.current || e.button === 1) {
      drag.current = { kind: 'pan', id, x: e.clientX, y: e.clientY };
      return;
    }
    switch (tool) {
      case 'pen':
      case 'marker':
      case 'eraser':
        engine.startStroke(tool as StrokeTool, at, color, sizes[tool as SizeGroup]);
        drag.current = { kind: 'stroke', id };
        break;
      case 'line':
      case 'arrow':
      case 'rect':
      case 'ellipse':
      case 'triangle':
        engine.startShape(tool as ShapeTool, at, color, sizes.shape, fillShapes ? color2 : null);
        drag.current = { kind: 'shape', id };
        break;
      case 'select': {
        const reach = (e.pointerType === 'touch' ? 22 : 10) / zoom;
        const piece = engine.piece;
        const part = piece ? handleAt(at, piece.rect, reach) : null;
        if (!piece || !part) {
          engine.dropPiece();
          drag.current = { kind: 'marquee', id, from: at, to: at };
        } else if (part === 'move') drag.current = { kind: 'move', id, from: at, rect: { ...piece.rect } };
        else drag.current = { kind: 'resize', id, handle: part, rect: { ...piece.rect } };
        break;
      }
      default:
        // Fill, colour picker and text act when the finger lifts, so starting a pinch doesn't set them off.
        drag.current = { kind: 'tap', id, at, secondary };
    }
  };

  const moveRing = (e: React.PointerEvent) => {
    const ring = ringRef.current;
    const drawing = drawingRef.current;
    if (!ring || !drawing) return;
    const g = GROUP[tool];
    const show = e.pointerType !== 'touch' && (g === 'pen' || g === 'marker' || g === 'eraser') && !spaceHeld.current;
    ring.style.opacity = show ? '1' : '0';
    if (!show) return;
    const c = drawing.getBoundingClientRect();
    const d = Math.max(4, sizes[g] * zoom);
    ring.style.width = ring.style.height = `${d}px`;
    ring.style.transform = `translate(${e.clientX - c.left - d / 2}px, ${e.clientY - c.top - d / 2}px)`;
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const engine = engineRef.current;
    const view = viewRef.current;
    if (!engine || !view) return;
    moveRing(e);
    if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pinch.current) {
      if (touches.current.size !== 2) return;
      const [a, b] = [...touches.current.values()];
      const distance = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      zoomTo((pinch.current.zoom * distance) / pinch.current.distance, (a!.x + b!.x) / 2, (a!.y + b!.y) / 2, pinch.current.board);
      return;
    }

    const act = drag.current;
    if (!act) {
      if (tool === 'select') {
        const part = engine.piece ? handleAt(onBoard(e), engine.piece.rect, 10 / zoom) : null;
        view.style.cursor = part === 'move' ? 'move' : part === 'nw' || part === 'se' ? 'nwse-resize' : part ? 'nesw-resize' : '';
      }
      return;
    }
    if (act.id !== e.pointerId) return;
    const at = onBoard(e);
    switch (act.kind) {
      case 'stroke': {
        // All the places the pointer passed through since the last event, for a smooth line.
        const between = e.nativeEvent.getCoalescedEvents?.() ?? [];
        engine.addPoints((between.length ? between : [e.nativeEvent]).map(onBoard));
        break;
      }
      case 'shape':
        engine.moveShape(at, e.shiftKey);
        break;
      case 'marquee':
        act.to = at;
        engine.showMarquee(rectFrom(act.from, at));
        break;
      case 'move':
        engine.setPieceRect({ ...act.rect, x: act.rect.x + at.x - act.from.x, y: act.rect.y + at.y - act.from.y });
        break;
      case 'resize':
        engine.setPieceRect(resizeTo(act.rect, act.handle, at, !e.shiftKey));
        break;
      case 'pan':
        view.scrollLeft -= e.clientX - act.x;
        view.scrollTop -= e.clientY - act.y;
        act.x = e.clientX;
        act.y = e.clientY;
        break;
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const engine = engineRef.current;
    touches.current.delete(e.pointerId);
    if (pinch.current) {
      if (touches.current.size === 0) pinch.current = null;
      return;
    }
    const act = drag.current;
    if (!engine || !act || act.id !== e.pointerId) return;
    drag.current = null;
    if (act.kind === 'stroke') engine.endStroke();
    if (act.kind === 'shape') engine.endShape();
    if (act.kind === 'marquee') engine.lift(rectFrom(act.from, act.to));
    if (act.kind === 'tap') {
      const color = act.secondary ? color2 : color1;
      if (tool === 'fill') engine.fill(act.at, parseHex(color)!, parseHex(boardColor)!);
      if (tool === 'pick') {
        const hex = engine.colorAt(act.at, parseHex(boardColor)!);
        if (hex) (act.secondary ? setColor2 : setColor1)(hex);
      }
      if (tool === 'text') {
        // Right away, so phones bring up the keyboard.
        flushSync(() => setText({ at: act.at, value: '' }));
        textRef.current?.focus({ preventScroll: true });
      }
    }
  };

  const onPointerCancel = (e: React.PointerEvent) => {
    touches.current.delete(e.pointerId);
    if (touches.current.size === 0) pinch.current = null;
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    engineRef.current?.cancelAction();
  };

  // --- pictures in and out ----------------------------------------------------------------

  const placePicture = (image: HTMLCanvasElement) => {
    const engine = engineRef.current!;
    const view = viewRef.current!;
    const v = view.getBoundingClientRect();
    const middle = onBoard({ clientX: v.left + v.width / 2, clientY: v.top + v.height / 2 });
    const scale = Math.min(1, (engine.width * 0.9) / image.width, (engine.height * 0.9) / image.height);
    const w = Math.max(1, Math.round(image.width * scale));
    const h = Math.max(1, Math.round(image.height * scale));
    const within = (n: number, max: number) => Math.round(Math.min(Math.max(0, max), Math.max(0, n)));
    chooseTool('select');
    engine.addPiece(image, { x: within(middle.x - w / 2, engine.width - w), y: within(middle.y - h / 2, engine.height - h), w, h });
    viewRef.current?.focus({ preventScroll: true });
  };

  const openPicture = async (file: File) => {
    const engine = engineRef.current;
    if (!engine) return;
    if (!isDrawableImage(file.type)) {
      setMessage("That file can't be opened here. Use a PNG, JPG, WebP, GIF, BMP or AVIF picture. SVG files aren't supported.");
      return;
    }
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      setMessage('That picture could not be read. It may be damaged.');
      return;
    }
    const { w, h } = shrinkToLimit(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, w, h);
    if (w !== bitmap.width) setMessage(`That picture was very large, so it was made smaller: ${w} by ${h} pixels.`);
    bitmap.close();
    commitText();
    if (engine.hasInk) placePicture(canvas);
    else engine.become(canvas);
  };

  const download = async () => {
    const engine = engineRef.current;
    if (!engine) return;
    if (text) flushSync(commitText);
    const f = FORMATS.find((x) => x.id === format)!;
    const blob = await new Promise<Blob | null>((done) => engine.exportCanvas(f.clear ? null : boardColor).toBlob(done, f.mime, f.quality));
    if (!blob) {
      setMessage('The picture could not be saved. Try a smaller board.');
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName(new Date(), extensionFor(blob.type));
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    if (blob.type !== f.mime) setMessage(`This browser can't save ${f.label} files, so it saved a PNG instead.`);
    unsaved.current = false;
  };

  const copy = async () => {
    const engine = engineRef.current;
    if (!engine) return;
    if (text) flushSync(commitText);
    const part = engine.piece !== null;
    const picture = engine.copyOut(part ? null : boardColor);
    copied.current = picture;
    const blob = new Promise<Blob>((done, fail) => picture.toBlob((b) => (b ? done(b) : fail(new Error('no picture'))), 'image/png'));
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setMessage(part ? 'Selection copied.' : 'Picture copied.');
    } catch {
      setMessage(part ? 'Selection copied, to paste on this board.' : "This browser doesn't let a page copy pictures. Use Download instead.");
    }
  };

  const latest = useRef({ openPicture, placePicture });
  latest.current = { openPicture, placePicture };

  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const el = document.activeElement;
      if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
      const data = e.clipboardData;
      const file = [...(data?.files ?? [])].find((f) => f.type.startsWith('image/'));
      if (file) {
        e.preventDefault();
        void latest.current.openPicture(file);
      } else if (copied.current && data?.types.length === 0) {
        // Copied here, in a browser that keeps pages from copying pictures anywhere else.
        e.preventDefault();
        latest.current.placePicture(copied.current);
      }
    };
    document.addEventListener('paste', paste);
    return () => document.removeEventListener('paste', paste);
  }, []);

  // --- board size -----------------------------------------------------------------------------

  const openSize = () => {
    setSizeDraft({ w: String(board.w), h: String(board.h) });
    setSizeError('');
    setSizeOpen((o) => !o);
  };

  const applySize = (w: number, h: number) => {
    const check = checkSize(w, h);
    if (!check.ok) {
      setSizeError(check.message);
      return;
    }
    commitText();
    engineRef.current?.resize(check.w, check.h);
    setSizeOpen(false);
  };

  // --- keyboard -----------------------------------------------------------------------------------

  const onKeyDown = (e: React.KeyboardEvent) => {
    const engine = engineRef.current;
    const el = e.target as HTMLElement;
    if (!engine) return;
    if (el === textRef.current) {
      if (e.key === 'Escape') setText(null);
      else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) commitText();
      return;
    }
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) return;
    if (e.key === ' ' && el === viewRef.current) {
      spaceHeld.current = true;
      e.preventDefault();
      return;
    }
    const a = actionFor(e);
    if (!a) return;
    // Enter on a button presses the button.
    if (a.do === 'commit' && el.tagName === 'BUTTON') return;
    switch (a.do) {
      case 'tool': chooseTool(a.tool); break;
      case 'size': changeSize(size + a.by * Math.max(1, Math.round(size * 0.15))); break;
      case 'zoom': if (a.by === 0) fit(); else zoomTo(stepZoom(zoom, a.by > 0 ? 1 : -1)); break;
      case 'undo': engine.undo(); break;
      case 'redo': engine.redo(); break;
      case 'download': void download(); break;
      case 'selectAll':
        chooseTool('select');
        engine.lift({ x: 0, y: 0, w: engine.width, h: engine.height });
        break;
      case 'copy': void copy(); break;
      case 'cut':
        if (!engine.piece) return;
        void copy();
        engine.deletePiece();
        break;
      case 'delete':
        if (!engine.piece) return;
        engine.deletePiece();
        break;
      case 'cancel':
        if (drag.current) {
          const d = drag.current;
          drag.current = null;
          if (d.kind === 'move' || d.kind === 'resize') engine.setPieceRect(d.rect);
          else engine.cancelAction();
        } else engine.cancelPiece();
        break;
      case 'commit': engine.dropPiece(); break;
    }
    e.preventDefault();
  };

  // --- what it looks like ---------------------------------------------------------------------------

  const textSize = text && engineRef.current ? engineRef.current.measureText(text.value || ' ', textStyle) : null;
  const cursor = tool === 'hand' ? 'cursor-grab active:cursor-grabbing' : tool === 'text' ? 'cursor-text' : 'cursor-crosshair';

  return (
    <div
      data-whiteboard
      onKeyDown={onKeyDown}
      onKeyUp={(e) => { if (e.key === ' ') spaceHeld.current = false; }}
      className="bg-white rounded-3xl border border-glass-border shadow-xl overflow-hidden"
    >
      <div className="flex flex-wrap items-center gap-2 px-3 py-2.5 sm:px-4 border-b border-black/5">
        <button type="button" aria-label="Open image" className={textButton} onClick={() => fileRef.current?.click()}>
          <ImagePlus className="w-4 h-4" aria-hidden="true" /> Open<span className="hidden sm:inline">image</span>
        </button>
        <button type="button" aria-label="Board size" aria-expanded={sizeOpen} className={textButton} onClick={openSize}>
          <Scaling className="w-4 h-4" aria-hidden="true" /> <span className="hidden sm:inline">Board size</span><span className="sm:hidden">Size</span>
        </button>
        <button type="button" aria-label="Clear board" className={textButton} onClick={() => { setText(null); engineRef.current?.clear(); }}>
          <Trash2 className="w-4 h-4" aria-hidden="true" /> Clear
        </button>
        <input ref={fileRef} type="file" accept={ACCEPT} className="hidden" aria-label="Picture to open" tabIndex={-1}
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void openPicture(f); }} />
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          <button type="button" aria-label="Copy" className={textButton} onClick={() => void copy()}>
            <Copy className="w-4 h-4" aria-hidden="true" /> Copy
          </button>
          <label htmlFor="wb-format" className="sr-only">File type</label>
          <select id="wb-format" value={format} onChange={(e) => setFormat(e.target.value as FormatId)} className={`${field} max-w-24 sm:max-w-none`}>
            {FORMATS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select>
          <button type="button" aria-label="Download" title="Download (Ctrl+S)" onClick={() => void download()}
            className="inline-flex items-center gap-1.5 h-10 px-4 rounded-lg text-sm font-semibold text-white bg-accent hover:bg-accent/90 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2">
            <Download className="w-4 h-4" aria-hidden="true" /> Download
          </button>
        </div>
      </div>

      {sizeOpen && (
        <div className="px-3 py-3 sm:px-4 border-b border-black/5 bg-surface/60">
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-xs font-semibold text-tx-primary">
              Width
              <input id="wb-w" type="number" inputMode="numeric" value={sizeDraft.w} onChange={(e) => setSizeDraft((d) => ({ ...d, w: e.target.value }))} className={`${field} block w-24 mt-1`} />
            </label>
            <label className="text-xs font-semibold text-tx-primary">
              Height
              <input id="wb-h" type="number" inputMode="numeric" value={sizeDraft.h} onChange={(e) => setSizeDraft((d) => ({ ...d, h: e.target.value }))} className={`${field} block w-24 mt-1`} />
            </label>
            <button type="button" aria-label="Apply size" className={textButton} onClick={() => applySize(Number(sizeDraft.w), Number(sizeDraft.h))}>Apply</button>
            <div className="flex flex-wrap gap-2">
              {SIZE_PRESETS.map((p) => (
                <button key={p.label} type="button" className={textButton} onClick={() => applySize(p.w, p.h)}>
                  {p.label} <span className="font-normal">{p.w} × {p.h}</span>
                </button>
              ))}
            </div>
            <label className="text-xs font-semibold text-tx-primary">
              Board colour
              <input type="color" value={boardColor} onChange={(e) => setBoardColor(e.target.value)} className="block mt-1 h-10 w-14 rounded-lg border border-black/10 bg-white p-1" />
            </label>
          </div>
          {sizeError && <p role="alert" className="text-sm text-red-700 mt-2">{sizeError}</p>}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2 sm:px-4 border-b border-black/5">
        <div role="toolbar" aria-label="Tools" className="flex flex-wrap gap-0.5">
          {TOOLS.map((t) => {
            const Icon = ICONS[t.id];
            const on = tool === t.id;
            return (
              <button key={t.id} type="button" aria-label={t.label} aria-pressed={on} title={`${t.label} (${t.key.toUpperCase()})`} onClick={() => chooseTool(t.id)}
                className={`inline-flex items-center justify-center w-10 h-10 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent ${on ? 'bg-accent text-white' : 'text-tx-primary hover:bg-surface-hover'}`}>
                <Icon className="w-5 h-5" aria-hidden="true" />
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-x-4">
          <div className="flex items-center gap-1.5">
            {([[1, color1], [2, color2]] as const).map(([n, hex]) => (
              <button key={n} type="button" aria-label={`Colour ${n}: ${hex}`} aria-pressed={active === n} title={n === 1 ? 'Colour 1: lines, text and fill' : 'Colour 2: inside filled shapes, and the right mouse button'} onClick={() => setActive(n)}
                className={`flex items-center gap-1.5 h-10 px-1.5 rounded-lg border text-xs font-semibold text-tx-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-accent ${active === n ? 'border-accent bg-accent/5' : 'border-black/10'}`}>
                <span aria-hidden="true" className="w-6 h-6 rounded border border-black/20" style={{ backgroundColor: hex }} /> {n}
              </button>
            ))}
          </div>
          <label htmlFor="wb-size" className="flex items-center gap-2 text-xs font-semibold text-tx-primary">
            Size
            <input id="wb-size" type="range" min={range.min} max={range.max} value={size} disabled={!GROUP[tool]} onChange={(e) => changeSize(Number(e.target.value))} className="w-24 accent-accent" />
            <span className="w-10 tabular-nums font-normal">{size} px</span>
          </label>
        </div>
        <div role="group" aria-label="Colours" className="flex flex-wrap items-center gap-1">
          {PALETTE.map((c) => (
            <button key={c.hex} type="button" aria-label={c.name} title={`${c.name} (right-click for colour 2)`} onClick={() => setActiveColor(c.hex)}
              onContextMenu={(e) => { e.preventDefault(); setColor2(c.hex); }}
              className="w-6 h-6 rounded-md border border-black/15 hover:scale-110 transition-transform focus:outline-none focus-visible:ring-2 focus-visible:ring-accent" style={{ backgroundColor: c.hex }} />
          ))}
          <input type="color" aria-label="Any colour" title="Any colour" value={active === 1 ? color1 : color2} onChange={(e) => setActiveColor(e.target.value)}
            className="w-6 h-6 rounded-md border border-black/15 bg-white p-0 cursor-pointer" />
        </div>
        <div className="flex flex-1 basis-64 flex-wrap items-center gap-x-4 gap-y-1 min-h-10">
          {(tool === 'rect' || tool === 'ellipse' || tool === 'triangle') && (
            <label className="flex items-center gap-1.5 text-xs font-semibold text-tx-primary">
              <input id="wb-fill-shapes" type="checkbox" checked={fillShapes} onChange={(e) => setFillShapes(e.target.checked)} className="w-4 h-4 accent-accent" />
              Fill with colour 2
            </label>
          )}
          {tool === 'text' && (
            <div className="flex items-center gap-2">
              <label htmlFor="wb-font" className="sr-only">Font</label>
              <select id="wb-font" value={font} onChange={(e) => setFont(e.target.value)} className={`${field} h-8`}>
                {FONTS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
              </select>
              <label className="flex items-center gap-1.5 text-xs font-semibold text-tx-primary">
                <input id="wb-bold" type="checkbox" checked={bold} onChange={(e) => setBold(e.target.checked)} className="w-4 h-4 accent-accent" /> Bold
              </label>
            </div>
          )}
          <p className="flex-1 basis-48 text-xs text-tx-primary/80" aria-live="polite">
            {HINTS[tool].does}
            {HINTS[tool].extra && <span className="hidden pointer-fine:inline"> {HINTS[tool].extra}</span>}
          </p>
        </div>
      </div>

      <div
        ref={viewRef}
        data-whiteboard-view
        tabIndex={0}
        role="application"
        aria-label="Whiteboard. Draw with a mouse, pen or finger."
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onPointerLeave={() => { if (ringRef.current) ringRef.current.style.opacity = '0'; }}
        onBlur={() => { spaceHeld.current = false; }}
        onContextMenu={(e) => e.preventDefault()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) void openPicture(f); }}
        className={`relative flex w-full aspect-[3/4] max-h-[50svh] sm:aspect-[16/10] sm:max-h-[60svh] min-h-80 overflow-auto overscroll-contain bg-[#e8e8ed] select-none touch-none focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${cursor}`}
      >
        <div className="relative flex-none m-auto shadow-md" style={{ width: board.w * zoom, height: board.h * zoom, backgroundColor: boardColor, visibility: zoom ? 'visible' : 'hidden' }}>
          <canvas ref={drawingRef} data-layer="drawing" width={1600} height={1000} className="absolute inset-0 w-full h-full" style={{ imageRendering: zoom >= 2 ? 'pixelated' : 'auto' }} />
          <canvas ref={previewRef} data-layer="preview" width={1600} height={1000} className="absolute inset-0 w-full h-full pointer-events-none" style={{ mixBlendMode: tool === 'marker' ? 'multiply' : 'normal' }} />
          <div ref={ringRef} aria-hidden="true" className="absolute left-0 top-0 rounded-full pointer-events-none border border-black/60 shadow-[0_0_0_1px_rgba(255,255,255,0.8)] opacity-0" />
          {text && (
            <textarea
              ref={textRef}
              value={text.value}
              onChange={(e) => setText({ ...text, value: e.target.value })}
              aria-label="Text to put on the board"
              spellCheck={false}
              wrap="off"
              className="absolute m-0 p-0 border-0 bg-transparent resize-none overflow-hidden outline-dashed outline-2 outline-accent select-text touch-auto"
              style={{
                left: text.at.x * zoom,
                top: text.at.y * zoom,
                width: (textSize?.w ?? 0) + textStyle.size,
                height: (textSize?.h ?? 0) + 4,
                fontSize: textStyle.size,
                fontFamily: textStyle.family,
                fontWeight: bold ? 'bold' : 'normal',
                lineHeight: LINE_HEIGHT,
                color: color1,
                transform: `scale(${zoom})`,
                transformOrigin: 'top left',
              }}
            />
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 px-3 py-2 sm:px-4 border-t border-black/5 min-h-14">
        <div className="flex items-center">
          <button type="button" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!board.canUndo} className={iconButton}
            onClick={() => { if (text) flushSync(commitText); engineRef.current?.undo(); }}>
            <Undo2 className="w-5 h-5" aria-hidden="true" />
          </button>
          <button type="button" aria-label="Redo" title="Redo (Ctrl+Y)" disabled={!board.canRedo} className={iconButton} onClick={() => engineRef.current?.redo()}>
            <Redo2 className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>
        {board.hasPiece && (
          <div className="flex flex-wrap items-center gap-2 order-last w-full sm:order-none sm:w-auto">
            <button type="button" aria-label="Done, put the selection down here" className={textButton} onClick={() => engineRef.current?.dropPiece()}>Done</button>
            <button type="button" aria-label="Crop to selection" className={textButton} onClick={() => engineRef.current?.cropToPiece()}>
              <Crop className="w-4 h-4" aria-hidden="true" /> Crop
            </button>
            <button type="button" aria-label="Delete selection" className={textButton} onClick={() => engineRef.current?.deletePiece()}>
              <Trash2 className="w-4 h-4" aria-hidden="true" /> Delete
            </button>
          </div>
        )}
        <span data-status className="hidden sm:inline text-xs text-tx-primary/80 tabular-nums">{board.w} × {board.h} px</span>
        <div className="flex items-center ml-auto">
          <button type="button" aria-label="Zoom out" title="Zoom out (-)" className={iconButton} onClick={() => zoomTo(stepZoom(zoom, -1))}><ZoomOut className="w-5 h-5" aria-hidden="true" /></button>
          <span className="w-12 text-center text-xs tabular-nums text-tx-primary/80">{zoom ? `${Math.round(zoom * 100)}%` : ''}</span>
          <button type="button" aria-label="Zoom in" title="Zoom in (+)" className={iconButton} onClick={() => zoomTo(stepZoom(zoom, 1))}><ZoomIn className="w-5 h-5" aria-hidden="true" /></button>
          <button type="button" aria-label="Fit to screen" title="Fit to screen (0)" className={iconButton} onClick={fit}><Maximize className="w-5 h-5" aria-hidden="true" /></button>
        </div>
      </div>

      {message && (
        <div role="status" aria-live="polite" className="toast-pop fixed bottom-6 left-1/2 z-50 px-5 py-3 rounded-2xl shadow-xl text-sm font-medium text-white bg-[#1d1d1f] max-w-[90vw]">
          {message}
        </div>
      )}
    </div>
  );
};
