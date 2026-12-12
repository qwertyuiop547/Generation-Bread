import { authFetch } from "@/lib/authHeaders";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL || "http://127.0.0.1:8000";
const CART_API_URL = `${API_BASE_URL}/api/auth/cart/`;

export interface HomeMenuItem {
  id?: string | number;
  name: string;
  color?: string;
  price: number;
  description: string;
  bg_color?: string;
  bgColor?: string;
  image_url?: string | null;
  category?: "drink" | "food";
  stock?: number;
  track_stock?: boolean;
  is_hidden?: boolean;
}

export interface LocalCartItem {
  lineId: string;
  name: string;
  price: number;
  qty: number;
  notes?: string;
}

export const FALLBACK_SIGNATURE_MENU: HomeMenuItem[] = [
  {
    name: "Ube Cheese Pandesal",
    category: "food",
    color: "purple",
    price: 65,
    description: "Soft ube pandesal with that melty cheese pull — purple, warm, and baked fresh daily.",
    bgColor: "#5b2c6f",
  },
  {
    name: "Pork Floss Ensaymada",
    category: "food",
    color: "orange",
    price: 75,
    description: "Buttery ensaymada topped with savory pork floss — soft, fluffy, and filling.",
    bgColor: "#c47a2c",
  },
  {
    name: "Matcha Latte",
    category: "drink",
    color: "green",
    price: 149,
    description: "Smooth matcha latte with creamy milk — earthy, lightly sweet, and refreshing.",
    bgColor: "#2f5d50",
  },
  {
    name: "Sausage Croissant",
    category: "food",
    color: "brown",
    price: 95,
    description: "Flaky croissant wrapped around a savory sausage — golden and freshly baked.",
    bgColor: "#6b3e26",
  },
  {
    name: "Ham & Cheese Croissant",
    category: "food",
    color: "gold",
    price: 99,
    description: "Classic ham and cheese in a buttery croissant — melty, flaky, and satisfying.",
    bgColor: "#8a6a2f",
  },
  {
    name: "Pistachio Pain au Chocolat",
    category: "food",
    color: "olive",
    price: 120,
    description: "Chocolate-filled pastry with pistachio — crisp layers and a rich finish.",
    bgColor: "#6b7c3a",
  },
];

function makeCartLineId() {
  return `line_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function mergeLocalCartItem(
  items: LocalCartItem[],
  addition: { name: string; price: number; qty: number; notes?: string }
): LocalCartItem[] {
  const cleanNotes = (addition.notes || "").trim();
  const existing = items.find(
    (item) => item.name === addition.name && (item.notes || "").trim() === cleanNotes
  );
  if (existing) {
    return items.map((item) =>
      item.name === addition.name && (item.notes || "").trim() === cleanNotes
        ? { ...item, qty: item.qty + addition.qty, price: addition.price }
        : item
    );
  }
  return [
    ...items,
    {
      lineId: makeCartLineId(),
      name: addition.name,
      price: addition.price,
      qty: addition.qty,
      notes: cleanNotes,
    },
  ];
}

function addToLocalStorageCart(addition: {
  name: string;
  price: number;
  qty: number;
  notes?: string;
}): number {
  let existing: LocalCartItem[] = [];
  try {
    const raw = localStorage.getItem("spylt_cart");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) existing = parsed;
    }
  } catch {
    existing = [];
  }
  const next = mergeLocalCartItem(existing, addition);
  localStorage.setItem("spylt_cart", JSON.stringify(next));
  return next.reduce((sum, item) => sum + item.qty, 0);
}

/**
 * Adds an item from outside the /order page while keeping guest localStorage
 * and authenticated backend cart in sync.
 */
export async function addCartItemFromAnywhere(params: {
  addition: { name: string; price: number; qty: number; notes?: string };
  isLoggedIn: boolean;
  userEmail?: string | null;
  accessToken?: string | null;
}): Promise<{ totalQty: number; syncedToAccount: boolean }> {
  const { addition, isLoggedIn, userEmail, accessToken } = params;

  if (isLoggedIn && userEmail && accessToken) {
    try {
      const getRes = await authFetch(CART_API_URL);
      if (getRes.ok) {
        const data = await getRes.json();
        const existingItems: LocalCartItem[] = Array.isArray(data.items)
          ? data.items.map(
              (item: { name: string; quantity: number; price: number; notes?: string }) => ({
                lineId: makeCartLineId(),
                name: item.name,
                qty: Number(item.quantity) || 1,
                price: Number(item.price),
                notes: item.notes || "",
              })
            )
          : [];

        const merged = mergeLocalCartItem(existingItems, addition);
        const putRes = await authFetch(CART_API_URL, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: userEmail,
            items: merged.map((item) => ({
              name: item.name,
              quantity: item.qty,
              price: item.price,
              notes: item.notes || "",
            })),
          }),
        });

        if (putRes.ok) {
          localStorage.removeItem("spylt_cart");
          return {
            totalQty: merged.reduce((sum, item) => sum + item.qty, 0),
            syncedToAccount: true,
          };
        }
      }
    } catch {
      // Fall back to localStorage cart if backend sync fails.
    }
  }

  const totalQty = addToLocalStorageCart(addition);
  return { totalQty, syncedToAccount: false };
}
