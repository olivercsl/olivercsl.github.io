export type Tool =
  | 'select' | 'pen' | 'marker' | 'eraser' | 'fill' | 'pick'
  | 'line' | 'arrow' | 'rect' | 'ellipse' | 'triangle' | 'text' | 'hand';

export const TOOLS: { id: Tool; label: string; key: string }[] = [
  { id: 'pen', label: 'Pen', key: 'p' },
  { id: 'marker', label: 'Highlighter', key: 'm' },
  { id: 'eraser', label: 'Eraser', key: 'e' },
  { id: 'fill', label: 'Fill', key: 'f' },
  { id: 'line', label: 'Line', key: 'l' },
  { id: 'arrow', label: 'Arrow', key: 'a' },
  { id: 'rect', label: 'Rectangle', key: 'r' },
  { id: 'ellipse', label: 'Ellipse', key: 'o' },
  { id: 'triangle', label: 'Triangle', key: 'g' },
  { id: 'text', label: 'Text', key: 't' },
  { id: 'select', label: 'Select', key: 's' },
  { id: 'pick', label: 'Colour picker', key: 'i' },
  { id: 'hand', label: 'Move view', key: 'h' },
];

export interface KeyPress {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

export type Action =
  | { do: 'tool'; tool: Tool }
  | { do: 'size' | 'zoom'; by: number }
  | { do: 'undo' | 'redo' | 'download' | 'selectAll' | 'copy' | 'cut' | 'delete' | 'cancel' | 'commit' };

export function actionFor(e: KeyPress): Action | null {
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (e.altKey) return null;

  if (e.ctrlKey || e.metaKey) {
    switch (key) {
      case 'z': return { do: e.shiftKey ? 'redo' : 'undo' };
      case 'y': return { do: 'redo' };
      case 's': return { do: 'download' };
      case 'a': return { do: 'selectAll' };
      case 'c': return { do: 'copy' };
      case 'x': return { do: 'cut' };
      default: return null;
    }
  }

  switch (key) {
    case 'Delete':
    case 'Backspace': return { do: 'delete' };
    case 'Escape': return { do: 'cancel' };
    case 'Enter': return { do: 'commit' };
    case '[': return { do: 'size', by: -1 };
    case ']': return { do: 'size', by: 1 };
    case '+':
    case '=': return { do: 'zoom', by: 1 };
    case '-': return { do: 'zoom', by: -1 };
    case '0': return { do: 'zoom', by: 0 };
  }
  const tool = TOOLS.find((t) => t.key === key);
  return tool ? { do: 'tool', tool: tool.id } : null;
}
