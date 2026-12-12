"use client";

import { useGSAP } from "@gsap/react";
import { flavorList, getMenuItemImage, type IFlavorList } from "../constants";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/all";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import Link from "next/link";
import { smoothScroll } from "@/lib/scrollConfig";
import { useAuth } from "@/context/AuthContext";
import { authFetch } from "@/lib/authHeaders";
import {
  addCartItemFromAnywhere,
  FALLBACK_SIGNATURE_MENU,
  type HomeMenuItem,
} from "@/lib/cartSync";
import { CartIcon, CloseIcon } from "@/components/MiniIcons";

gsap.registerPlugin(ScrollTrigger);

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL || "http://127.0.0.1:8000";

type CustomSize = "Small" | "Medium" | "Large";
type SugarLevel = "0%" | "25%" | "50%" | "75%" | "100%";

const sizeOptions: ReadonlyArray<{ label: CustomSize; price: number }> = [
  { label: "Small", price: 0 },
  { label: "Medium", price: 20 },
  { label: "Large", price: 40 },
];

const sugarLevels: ReadonlyArray<SugarLevel> = ["0%", "25%", "50%", "75%", "100%"];

const addOnOptions: ReadonlyArray<{ label: string; price: number }> = [
  { label: "Extra Protein", price: 30 },
  { label: "Oat Milk Swap", price: 40 },
];

const FlavorSlider = () => {
  const sliderRef = useRef<null | HTMLDivElement>(null);
  const { isLoggedIn, user, accessToken } = useAuth();

  const [menuItems, setMenuItems] = useState<HomeMenuItem[]>(FALLBACK_SIGNATURE_MENU);
  const [selectedFlavor, setSelectedFlavor] = useState<IFlavorList | null>(null);
  const [customSize, setCustomSize] = useState<CustomSize>("Small");
  const [customSugar, setCustomSugar] = useState<SugarLevel>("100%");
  const [customAddOns, setCustomAddOns] = useState<string[]>([]);
  const [customNotes, setCustomNotes] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [isAdding, setIsAdding] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [addedBanner, setAddedBanner] = useState<{
    name: string;
    qty: number;
    totalCartQty: number;
  } | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Load live menu details (prices, descriptions, stock) from API with local fallback.
  useEffect(() => {
    let cancelled = false;
    const loadMenu = async () => {
      try {
        const res = await authFetch(`${API_BASE_URL}/api/auth/menu/`);
        if (res.ok) {
          const data = (await res.json()) as HomeMenuItem[];
          if (!cancelled && Array.isArray(data) && data.length > 0) {
            const mapped = data.map((d) => ({
              ...d,
              price: Number(d.price),
              category: d.category || "drink",
              bgColor: d.bg_color || d.bgColor,
              image_url: d.image_url || null,
            }));
            setMenuItems(mapped);
            try {
              localStorage.setItem("spylt_menu", JSON.stringify(mapped));
            } catch {
              // ignore quota errors
            }
            return;
          }
        }
      } catch {
        // fallback below
      }

      try {
        const local = localStorage.getItem("spylt_menu");
        if (!cancelled && local) {
          const parsed = JSON.parse(local) as HomeMenuItem[];
          if (Array.isArray(parsed) && parsed.length > 0) {
            setMenuItems(
              parsed
                .filter((m) => !m.is_hidden)
                .map((m) => ({
                  ...m,
                  price: Number(m.price),
                  category: m.category || "drink",
                  bgColor: m.bg_color || m.bgColor,
                  image_url: m.image_url || null,
                }))
            );
          }
        }
      } catch {
        // keep FALLBACK_SIGNATURE_MENU
      }
    };
    void loadMenu();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!selectedFlavor) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectedFlavor(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedFlavor]);

  const activeItem = useMemo<HomeMenuItem | null>(() => {
    if (!selectedFlavor) return null;
    const match = menuItems.find(
      (item) => item.name.toLowerCase() === selectedFlavor.name.toLowerCase()
    );
    if (match) return match;
    const fallback = FALLBACK_SIGNATURE_MENU.find(
      (item) => item.name.toLowerCase() === selectedFlavor.name.toLowerCase()
    );
    return (
      fallback || {
        name: selectedFlavor.name,
        category: selectedFlavor.name.toLowerCase().includes("latte") ? "drink" : "food",
        price: 95,
        description: "Freshly prepared daily at Generation Bread.",
        bgColor: selectedFlavor.bgColor,
      }
    );
  }, [selectedFlavor, menuItems]);

  const openFlavorModal = (flavor: IFlavorList) => {
    setSelectedFlavor(flavor);
    setCustomSize("Small");
    setCustomSugar("100%");
    setCustomAddOns([]);
    setCustomNotes("");
    setQuantity(1);
  };

  const stockLeft = activeItem?.track_stock ? Math.max(0, Number(activeItem.stock ?? 0)) : null;
  const isSoldOut = stockLeft !== null && stockLeft <= 0;

  const unitPrice = useMemo(() => {
    if (!activeItem) return 0;
    let total = Number(activeItem.price) || 0;
    if (activeItem.category !== "food") {
      if (customSize === "Medium") total += 20;
      if (customSize === "Large") total += 40;
      if (customAddOns.includes("Extra Protein")) total += 30;
      if (customAddOns.includes("Oat Milk Swap")) total += 40;
    }
    return total;
  }, [activeItem, customSize, customAddOns]);

  const handleAddToCart = async () => {
    if (!activeItem || isSoldOut || isAdding) return;
    setIsAdding(true);

    let fullName = activeItem.name;
    if (activeItem.category !== "food") {
      const addOnText = customAddOns.length > 0 ? `, ${customAddOns.join(", ")}` : "";
      fullName = `${activeItem.name} (${customSize}, ${customSugar} Sugar${addOnText})`;
    }

    const result = await addCartItemFromAnywhere({
      addition: {
        name: fullName,
        price: unitPrice,
        qty: quantity,
        notes: customNotes.trim(),
      },
      isLoggedIn,
      userEmail: user?.email,
      accessToken,
    });

    setIsAdding(false);
    setSelectedFlavor(null);
    setAddedBanner({
      name: activeItem.name,
      qty: quantity,
      totalCartQty: result.totalQty,
    });
    window.setTimeout(() => {
      setAddedBanner((prev) => (prev?.name === activeItem.name ? null : prev));
    }, 6000);
  };

  useGSAP(() => {
    const mm = gsap.matchMedia();

    mm.add("(min-width: 1025px)", () => {
      const container = document.querySelector(".flavor-container") as HTMLElement | null;
      const flavorsTrack = sliderRef.current?.querySelector(".flavors") as HTMLElement | null;

      /** How far to drag so the last of all 6 cards fully enters the viewport */
      const measure = () => {
        if (!container) {
          return Math.max(0, (sliderRef.current?.scrollWidth ?? 0) - window.innerWidth);
        }

        const lastCard = flavorsTrack?.querySelector(
          ".flavor-item:last-child"
        ) as HTMLElement | null;

        if (lastCard) {
          const lastRect = lastCard.getBoundingClientRect();
          // Current overflow of last card past the right edge (+ padding)
          const overflow = lastRect.right - window.innerWidth + 48;
          // Undo any current translateX so we get the full travel distance
          const currentX = gsap.getProperty(container, "x") as number;
          return Math.max(0, overflow - currentX);
        }

        return Math.max(0, container.scrollWidth - window.innerWidth);
      };

      const tl = gsap.timeline({
        scrollTrigger: {
          trigger: ".flavor-section",
          start: "2% top",
          end: () => `+=${measure()}px`,
          scrub: true,
          pin: true,
          ...smoothScroll,
        },
      });

      tl.to(".flavor-container", {
        x: () => -measure(),
        ease: "none",
        force3D: true,
      });

      // Recalc after images/fonts settle so all 6 cards are reachable
      const refresh = () => ScrollTrigger.refresh();
      requestAnimationFrame(refresh);
      window.addEventListener("load", refresh);
      const imgs = flavorsTrack?.querySelectorAll("img") ?? [];
      imgs.forEach((img) => {
        if (!img.complete) img.addEventListener("load", refresh, { once: true });
      });

      return () => {
        window.removeEventListener("load", refresh);
      };
    });

    const titleTl = gsap.timeline({
      scrollTrigger: {
        trigger: ".flavor-section",
        start: "top top",
        end: "bottom 80%",
        scrub: true,
        ...smoothScroll,
      },
    });

    titleTl
      .to(".first-text-split", {
        xPercent: -30,
        ease: "power1.inOut",
      })
      .to(
        ".flavor-text-scroll",
        {
          xPercent: -22,
          ease: "power1.inOut",
        },
        "<"
      )
      .to(
        ".second-text-split",
        {
          xPercent: -10,
          ease: "power1.inOut",
        },
        "<"
      );

    gsap.from(".flavors > div", {
      opacity: 0,
      y: 100,
      scale: 0.8,
      duration: 1,
      stagger: 0.2,
      ease: "power3.out",
      scrollTrigger: {
        trigger: ".flavor-section",
        start: "top 80%",
        ...smoothScroll,
      },
    });

    const flavors = document.querySelectorAll(".flavors > div");
    const cleanups: (() => void)[] = [];

    flavors.forEach((flavor) => {
      const photo = flavor.querySelector(".flavor-product") as HTMLElement;
      const title = flavor.querySelector("h1") as HTMLElement;

      const animateIn = () => {
        gsap.to(photo, {
          scale: 1.06,
          duration: 0.4,
          ease: "power2.out",
        });
        gsap.to(title, {
          scale: 1.05,
          y: -6,
          duration: 0.4,
          ease: "power2.out",
        });
      };

      const animateOut = () => {
        gsap.to(photo, {
          scale: 1,
          duration: 0.4,
          ease: "power2.out",
        });
        gsap.to(title, {
          scale: 1,
          y: 0,
          duration: 0.4,
          ease: "power2.out",
        });
      };

      flavor.addEventListener("mouseenter", animateIn, { passive: true });
      flavor.addEventListener("mouseleave", animateOut, { passive: true });
      flavor.addEventListener("touchstart", animateIn, { passive: true });
      flavor.addEventListener("touchend", animateOut, { passive: true });

      cleanups.push(() => {
        flavor.removeEventListener("mouseenter", animateIn);
        flavor.removeEventListener("mouseleave", animateOut);
        flavor.removeEventListener("touchstart", animateIn);
        flavor.removeEventListener("touchend", animateOut);
      });
    });

    return () => {
      cleanups.forEach((c) => c());
    };
  });

  const modalContent =
    mounted && selectedFlavor && activeItem
      ? createPortal(
          <div
            className="fixed inset-0 z-[120] flex items-center justify-center p-3 sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="flavor-modal-title"
          >
            <div
              className="absolute inset-0 bg-black/60 backdrop-blur-sm"
              onClick={() => setSelectedFlavor(null)}
            />
            <div className="relative flex w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-dark-brown/15 bg-milk shadow-2xl max-h-[90vh]">
              {/* Top image preview */}
              <div
                className="relative h-56 sm:h-64 w-full shrink-0 overflow-hidden"
                style={{ backgroundColor: activeItem.bgColor || selectedFlavor.bgColor }}
              >
                <Image
                  src={getMenuItemImage(activeItem.name, activeItem.image_url, activeItem.color)}
                  alt={activeItem.name}
                  fill
                  sizes="(max-width: 640px) 100vw, 672px"
                  className="object-cover object-[center_40%]"
                  unoptimized
                />
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-black/15 to-transparent" />

                <button
                  type="button"
                  onClick={() => setSelectedFlavor(null)}
                  className="absolute top-3 right-3 flex h-9 w-9 items-center justify-center rounded-full bg-black/50 text-milk backdrop-blur-sm transition-colors hover:bg-black/75"
                  aria-label="Close product preview"
                >
                  <CloseIcon size={18} />
                </button>

                <div className="absolute top-3 left-3 flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-milk/90 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-dark-brown shadow-sm">
                    {activeItem.category === "food" ? "Bake & Pastry" : "Signature Drink"}
                  </span>
                  {stockLeft !== null && (
                    <span
                      className={`rounded-full px-3 py-1 text-[10px] font-bold uppercase tracking-wider shadow-sm ${
                        isSoldOut
                          ? "bg-red-600 text-white"
                          : stockLeft <= 5
                            ? "bg-amber-400 text-dark-brown"
                            : "bg-emerald-600 text-white"
                      }`}
                    >
                      {isSoldOut ? "Sold Out" : `${stockLeft} left`}
                    </span>
                  )}
                </div>

                <div className="absolute bottom-4 left-5 right-5 flex items-end justify-between gap-3">
                  <h2
                    id="flavor-modal-title"
                    className="text-2xl sm:text-3xl font-bold uppercase tracking-tight text-milk drop-shadow-sm leading-tight"
                  >
                    {activeItem.name}
                  </h2>
                  <span className="shrink-0 rounded-full bg-light-brown px-3.5 py-1 text-base sm:text-lg font-bold text-dark-brown shadow-md tabular-nums">
                    ₱{Number(activeItem.price).toFixed(2)}
                  </span>
                </div>
              </div>

              {/* Scrollable details & options */}
              <div className="flex-1 overflow-y-auto p-5 sm:p-6">
                <p className="font-paragraph text-sm sm:text-base text-dark-brown/80 leading-relaxed mb-5">
                  {activeItem.description || "Freshly prepared daily at Generation Bread."}
                </p>

                {activeItem.category !== "food" && (
                  <>
                    <div className="mb-5">
                      <h3 className="font-bold text-dark-brown mb-2.5 uppercase text-xs tracking-wider">
                        Size
                      </h3>
                      <div className="grid grid-cols-3 gap-2">
                        {sizeOptions.map((s) => (
                          <button
                            key={s.label}
                            type="button"
                            onClick={() => setCustomSize(s.label)}
                            className={`py-2 px-2 rounded-xl border-2 text-xs sm:text-sm font-bold transition-all flex flex-col items-center justify-center ${
                              customSize === s.label
                                ? "border-dark-brown bg-dark-brown text-milk"
                                : "border-dark-brown/20 text-dark-brown hover:border-dark-brown/50"
                            }`}
                          >
                            <span>{s.label}</span>
                            <span className="text-[11px] opacity-75 font-normal">
                              {s.price > 0 ? `+₱${s.price}` : "Included"}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="mb-5">
                      <h3 className="font-bold text-dark-brown mb-2.5 uppercase text-xs tracking-wider">
                        Sugar Level
                      </h3>
                      <div className="flex flex-wrap gap-2">
                        {sugarLevels.map((level) => (
                          <button
                            key={level}
                            type="button"
                            onClick={() => setCustomSugar(level)}
                            className={`py-1.5 px-3.5 rounded-full border-2 text-xs sm:text-sm font-bold transition-all ${
                              customSugar === level
                                ? "border-dark-brown bg-dark-brown text-milk"
                                : "border-dark-brown/20 text-dark-brown hover:border-dark-brown/50"
                            }`}
                          >
                            {level}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="mb-5">
                      <h3 className="font-bold text-dark-brown mb-2.5 uppercase text-xs tracking-wider">
                        Add-Ons
                      </h3>
                      <div className="grid sm:grid-cols-2 gap-2">
                        {addOnOptions.map((addon) => {
                          const checked = customAddOns.includes(addon.label);
                          return (
                            <label
                              key={addon.label}
                              className="flex items-center justify-between p-3 rounded-xl border-2 border-dark-brown/15 hover:border-dark-brown/35 cursor-pointer transition-all bg-white/60"
                            >
                              <div className="flex items-center gap-2.5">
                                <span
                                  className={`w-4 h-4 rounded flex items-center justify-center border transition-colors ${
                                    checked
                                      ? "bg-dark-brown border-dark-brown text-white"
                                      : "border-dark-brown/30 bg-white"
                                  }`}
                                >
                                  {checked && (
                                    <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                                    </svg>
                                  )}
                                </span>
                                <span className="font-bold text-dark-brown text-xs sm:text-sm">
                                  {addon.label}
                                </span>
                              </div>
                              <span className="text-mid-brown font-bold text-xs sm:text-sm">
                                +₱{addon.price}
                              </span>
                              <input
                                type="checkbox"
                                className="hidden"
                                checked={checked}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setCustomAddOns((prev) => [...prev, addon.label]);
                                  } else {
                                    setCustomAddOns((prev) => prev.filter((a) => a !== addon.label));
                                  }
                                }}
                              />
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  </>
                )}

                <div className="grid sm:grid-cols-[auto_1fr] gap-4 items-start">
                  <div>
                    <h3 className="font-bold text-dark-brown mb-2 uppercase text-xs tracking-wider">
                      Quantity
                    </h3>
                    <div className="inline-flex items-center gap-3 rounded-full border border-dark-brown/20 bg-white/80 px-2 py-1">
                      <button
                        type="button"
                        onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                        className="h-8 w-8 rounded-full bg-dark-brown/10 hover:bg-dark-brown hover:text-milk text-dark-brown font-bold transition-colors"
                        aria-label="Decrease quantity"
                      >
                        −
                      </button>
                      <span className="min-w-6 text-center font-bold text-dark-brown tabular-nums">
                        {quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setQuantity((q) =>
                            stockLeft !== null ? Math.min(Math.max(1, stockLeft), q + 1) : q + 1
                          )
                        }
                        disabled={stockLeft !== null && quantity >= stockLeft}
                        className="h-8 w-8 rounded-full bg-dark-brown/10 hover:bg-dark-brown hover:text-milk text-dark-brown font-bold transition-colors disabled:opacity-40"
                        aria-label="Increase quantity"
                      >
                        +
                      </button>
                    </div>
                  </div>

                  <div>
                    <h3 className="font-bold text-dark-brown mb-2 uppercase text-xs tracking-wider">
                      Special Notes
                    </h3>
                    <input
                      type="text"
                      value={customNotes}
                      onChange={(e) => setCustomNotes(e.target.value)}
                      placeholder="Optional note (e.g. warm it up, less ice)..."
                      className="w-full rounded-xl border border-dark-brown/20 bg-white px-3.5 py-2.5 text-sm text-dark-brown font-paragraph focus:outline-none focus:border-light-brown"
                    />
                  </div>
                </div>
              </div>

              {/* Sticky modal footer */}
              <div className="shrink-0 border-t border-dark-brown/10 bg-milk px-5 py-4 sm:px-6 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                <Link
                  href="/order"
                  onClick={() => setSelectedFlavor(null)}
                  className="text-center text-xs font-bold uppercase tracking-wider text-dark-brown/70 hover:text-dark-brown underline-offset-4 hover:underline"
                >
                  Open Full Menu →
                </Link>
                <button
                  type="button"
                  onClick={handleAddToCart}
                  disabled={isSoldOut || isAdding}
                  className="inline-flex items-center justify-center gap-2 rounded-full bg-dark-brown hover:bg-dark-brown-hover disabled:bg-gray-400 text-milk px-6 py-3 text-sm font-bold uppercase tracking-wider shadow-lg transition-all active:scale-95 disabled:cursor-not-allowed"
                >
                  <CartIcon size={16} />
                  <span>
                    {isSoldOut
                      ? "Sold Out"
                      : isAdding
                        ? "Adding..."
                        : `Add to Cart — ₱${(unitPrice * quantity).toFixed(2)}`}
                  </span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  const toastPortal =
    mounted && addedBanner
      ? createPortal(
          <div className="fixed bottom-5 right-5 z-[115] max-w-sm">
            <div className="flex items-center gap-3 rounded-2xl border border-light-brown/40 bg-dark-brown px-4 py-3 text-milk shadow-2xl">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-light-brown text-dark-brown">
                <CartIcon size={15} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-bold uppercase tracking-wide">
                  Added {addedBanner.qty}× {addedBanner.name}
                </p>
                <p className="font-paragraph text-[11px] text-milk/75">
                  {addedBanner.totalCartQty} {addedBanner.totalCartQty === 1 ? "item" : "items"} in your cart
                </p>
              </div>
              <Link
                href="/order?cart=open"
                className="shrink-0 rounded-full bg-light-brown px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-dark-brown hover:bg-milk transition-colors"
              >
                View Cart →
              </Link>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <div ref={sliderRef} className="slider-wrapper">
      <div className="flavors">
        {flavorList.map((flavor) => {
          const itemMeta = menuItems.find(
            (m) => m.name.toLowerCase() === flavor.name.toLowerCase()
          );
          const displayPrice = itemMeta ? Number(itemMeta.price) : null;
          return (
            <div
              key={flavor.name}
              role="button"
              tabIndex={0}
              onClick={() => openFlavorModal(flavor)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  openFlavorModal(flavor);
                }
              }}
              aria-label={`View and order ${flavor.name}`}
              className={`flavor-item group cursor-pointer relative z-0 md:z-30 lg:w-[50vw] md:w-[90vw] w-[88vw] max-w-[22rem] md:max-w-none lg:max-w-none lg:h-[70vh] md:h-[50vh] h-[17.5rem] flex-none overflow-hidden rounded-3xl md:rounded-[2rem] shadow-lg shadow-dark-brown/15 focus:outline-none focus-visible:ring-4 focus-visible:ring-light-brown ${flavor.rotation}`}
              style={{ backgroundColor: flavor.bgColor }}
            >
              <Image
                src={getMenuItemImage(flavor.name, itemMeta?.image_url, itemMeta?.color)}
                alt={flavor.name}
                fill
                sizes="(max-width: 768px) 88vw, (max-width: 1024px) 90vw, 50vw"
                className="flavor-product theme-lock-media object-cover object-[center_40%] scale-[1.12]"
                unoptimized
              />
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/50 to-transparent" />

              <div className="pointer-events-none absolute top-4 right-4 z-10 flex items-center gap-2">
                {displayPrice !== null && (
                  <span className="rounded-full bg-milk/90 px-3 py-1 text-xs md:text-sm font-bold text-dark-brown shadow-md backdrop-blur-sm tabular-nums">
                    ₱{displayPrice.toFixed(0)}
                  </span>
                )}
                <span className="inline-flex items-center gap-1.5 rounded-full bg-dark-brown/85 px-3 py-1 text-[11px] md:text-xs font-bold uppercase tracking-wider text-milk shadow-md backdrop-blur-sm transition-transform duration-300 group-hover:scale-105">
                  <CartIcon size={13} />
                  <span>View &amp; Order</span>
                </span>
              </div>

              <h1>{flavor.name}</h1>
            </div>
          );
        })}
      </div>

      {modalContent}
      {toastPortal}
    </div>
  );
};

export default FlavorSlider;
