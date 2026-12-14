export const menuDays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
export type MenuDay = typeof menuDays[number];
export type MenuWindow = { days: MenuDay[]; start: string; end: string };
export type MenuCategory = { id: string; name: string; windows: MenuWindow[] };
export type ChoiceOption = { id: string; name: string; priceCents: number };
export type ChoiceGroup = { id: string; name: string; kind: 'required' | 'extras'; options: ChoiceOption[] };
export type MenuItem = {
  id: string;
  categoryId: string;
  name: string;
  description: string;
  photoUrl: string;
  priceCents: number;
  dietary: string[];
  allergens: string[];
  choices?: ChoiceGroup[];
};
export type MenuInput = { categories: MenuCategory[]; items: MenuItem[] };
export type MenuEditorData = MenuInput & { revision: number; timeZone: string };
export type PublicMenu = {
  revision: number;
  currency: string;
  categories: Pick<MenuCategory, 'id' | 'name'>[];
  items: MenuItem[];
};
