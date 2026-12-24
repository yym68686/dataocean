// Store calendar timestamps, never indices that move when a panel refreshes.
export interface Inspection {
  time?: number;
  pinned: boolean;
}

export type InspectAction =
  | { type: "preview" | "choose" | "navigate" | "pin"; time: number }
  | { type: "leave" | "clear" }
  | { type: "restore"; selection: Inspection };

export const noInspection: Inspection = { pinned: false };

export function inspectDay(selection: Inspection, action: InspectAction): Inspection {
  switch (action.type) {
    case "preview":
      if (selection.pinned || action.time === selection.time) return selection;
      return { time: action.time, pinned: false };
    case "leave":
      return selection.pinned ? selection : noInspection;
    case "clear":
      return noInspection;
    case "navigate":
      return { time: action.time, pinned: selection.pinned };
    case "choose":
      if (selection.pinned && selection.time === action.time) return noInspection;
      return { time: action.time, pinned: true };
    case "pin":
      if (selection.pinned && selection.time === action.time) return selection;
      return { time: action.time, pinned: true };
    case "restore":
      return action.selection;
  }
}
