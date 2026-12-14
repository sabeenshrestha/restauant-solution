import { configureStore, createSlice, type PayloadAction } from '@reduxjs/toolkit';

export const maxCartQuantity = 99;
const maxLines = 150;
export const maxCartNote = 160;
export type CartLine = { id: string; quantity: number; note?: string };
type CartState = { lines: CartLine[]; ready: boolean };

export function readCart(value: string | null): CartLine[] {
  if (!value || value.length > 200000) return [];
  try {
    const rows: unknown = JSON.parse(value);
    if (!Array.isArray(rows) || rows.length > maxLines) return [];
    const seen = new Set<string>();
    return rows.flatMap((row: unknown) => {
      if (!row || typeof row !== 'object' || !('id' in row) || !('quantity' in row)) return [];
      const { id, quantity } = row;
      if (typeof id !== 'string' || !id || id.length > 128 || seen.has(id) ||
        typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 1 || quantity > maxCartQuantity) return [];
      seen.add(id);
      const note = 'note' in row && typeof row.note === 'string' ? row.note.slice(0, maxCartNote) : '';
      return [{ id, quantity, ...(note && { note }) }];
    });
  } catch {
    return [];
  }
}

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
      const line = state.lines.find(row => row.id === action.payload);
      if (line) line.quantity = Math.min(maxCartQuantity, line.quantity + 1);
      else if (state.lines.length < maxLines) state.lines.push({ id: action.payload, quantity: 1 });
    },
    decrement(state, action: PayloadAction<string>) {
      const index = state.lines.findIndex(row => row.id === action.payload);
      const line = state.lines[index];
      if (!line) return;
      if (line.quantity === 1) state.lines.splice(index, 1);
      else line.quantity -= 1;
    },
    setNote(state, action: PayloadAction<{ id: string; note: string }>) {
      const line = state.lines.find(row => row.id === action.payload.id);
      if (!line) return;
      const note = action.payload.note.slice(0, maxCartNote);
      if (note) line.note = note;
      else delete line.note;
    },
    removeUnavailable(state, action: PayloadAction<string[]>) {
      const ids = new Set(action.payload);
      state.lines = state.lines.filter(row => !ids.has(row.id));
    },
    remove(state, action: PayloadAction<string>) {
      state.lines = state.lines.filter(row => row.id !== action.payload);
    },
  },
});

export const guestCartActions = cart.actions;
export const makeGuestCartStore = () => configureStore({ reducer: cart.reducer, devTools: false });
export type GuestCartStore = ReturnType<typeof makeGuestCartStore>;
