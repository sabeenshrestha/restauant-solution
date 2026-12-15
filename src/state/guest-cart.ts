import { configureStore, createSlice, type PayloadAction } from '@reduxjs/toolkit';

import { cartLineKey, choiceId, dealKeyPattern, validChoiceIds } from './menu-choices.mjs';

export const maxCartQuantity = 99;
export const maxCartLines = 150;
export const maxCartNote = 160;
export type CartLine = { id: string; quantity: number; note?: string; optionIds?: string[]; dealKey?: string };
type CartState = { lines: CartLine[]; ready: boolean };

export function readCart(value: string | null): CartLine[] {
  if (!value || value.length > 200000) return [];
  try {
    const rows: unknown = JSON.parse(value);
    if (!Array.isArray(rows) || rows.length > maxCartLines) return [];
    const seen = new Set<string>();
    return rows.flatMap((row: unknown) => {
      if (!row || typeof row !== 'object' || !('id' in row) || !('quantity' in row)) return [];
      const { id, quantity } = row;
      if (typeof id !== 'string' || !choiceId.test(id) ||
        typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 1 || quantity > maxCartQuantity) return [];
      const selected = 'optionIds' in row ? row.optionIds : [];
      if (!Array.isArray(selected) || !validChoiceIds(selected)) return [];
      const dealKey = 'dealKey' in row ? row.dealKey : undefined;
      if (dealKey !== undefined && (typeof dealKey !== 'string' || !dealKeyPattern.test(dealKey) || selected.length)) return [];
      const key = cartLineKey(id, selected);
      if (seen.has(key)) return [];
      seen.add(key);
      const note = 'note' in row && typeof row.note === 'string' ? row.note.slice(0, maxCartNote) : '';
      return [{ id, quantity, ...(note && { note }), ...(dealKey ? { dealKey } : {}), ...(selected.length ? { optionIds: selected } : {}) }];
    });
  } catch {
    return [];
  }
}

export const keyOfLine = (line: CartLine) => cartLineKey(line.id, line.optionIds);

const initialState: CartState = { lines: [], ready: false };
const cart = createSlice({
  name: 'guestCart',
  initialState,
  reducers: {
    load(state, action: PayloadAction<CartLine[]>) {
      state.lines = action.payload;
      state.ready = true;
    },
    increment(state, action: PayloadAction<string>) {
      const line = state.lines.find(row => keyOfLine(row) === action.payload);
      if (line) line.quantity = Math.min(maxCartQuantity, line.quantity + 1);
      else if (!action.payload.includes(':') && state.lines.length < maxCartLines) state.lines.push({ id: action.payload, quantity: 1 });
    },
    saveChoices(state, action: PayloadAction<{ previous?: string; line: CartLine }>) {
      const { previous, line } = action.payload;
      const target = keyOfLine(line);
      const index = state.lines.findIndex(row => keyOfLine(row) === previous);
      const same = state.lines.find(row => keyOfLine(row) === target);
      if (same && target !== previous) {
        if (same.dealKey !== line.dealKey || (same.note ?? '') !== (line.note ?? '') || same.quantity + line.quantity > maxCartQuantity) return;
        same.quantity += line.quantity;
        if (index >= 0) state.lines.splice(index, 1);
      } else if (index >= 0) {
        state.lines[index] = line;
      } else if (state.lines.length < maxCartLines) {
        state.lines.push(line);
      }
    },
    decrement(state, action: PayloadAction<string>) {
      const index = state.lines.findIndex(row => keyOfLine(row) === action.payload);
      const line = state.lines[index];
      if (!line) return;
      if (line.quantity === 1) state.lines.splice(index, 1);
      else line.quantity -= 1;
    },
    setNote(state, action: PayloadAction<{ id: string; note: string }>) {
      const line = state.lines.find(row => keyOfLine(row) === action.payload.id);
      if (!line) return;
      const note = action.payload.note.slice(0, maxCartNote);
      if (note) line.note = note;
      else delete line.note;
    },
    removeUnavailable(state, action: PayloadAction<string[]>) {
      const ids = new Set(action.payload);
      state.lines = state.lines.filter(row => !ids.has(keyOfLine(row)));
    },
    remove(state, action: PayloadAction<string>) {
      state.lines = state.lines.filter(row => keyOfLine(row) !== action.payload);
    },
  },
});

export const guestCartActions = cart.actions;
export const makeGuestCartStore = () => configureStore({ reducer: cart.reducer, devTools: false });
export type GuestCartStore = ReturnType<typeof makeGuestCartStore>;
