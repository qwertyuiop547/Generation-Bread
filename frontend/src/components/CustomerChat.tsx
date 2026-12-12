"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { authHeaders } from "@/lib/authFetch";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL || "http://127.0.0.1:8000";

type ChatRole = "user" | "assistant";

interface ChatMessage {
  role: ChatRole;
  content: string;
}

const STARTERS = [
  "What's on the menu?",
  "Are you open right now?",
  "How long is the wait?",
];

function hideOnThisPage(pathname: string): boolean {
  return (
    pathname === "/login" ||
    pathname === "/register" ||
    pathname.startsWith("/admin") ||
    pathname.startsWith("/staff")
  );
}

export default function CustomerChat() {
  const pathname = usePathname() || "/";
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: "assistant",
      content: "Hi. Ask me about the menu, prices, hours, or how long the wait is.",
    },
  ]);
  const scroller = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
    inputRef.current?.focus();
  }, [open, messages, pending]);

  if (hideOnThisPage(pathname)) return null;

  const send = async (text: string) => {
    const question = text.trim();
    if (!question || pending) return;
    const next = [...messages, { role: "user" as const, content: question }];
    setMessages(next);
    setDraft("");
    setError(null);
    setPending(true);
    try {
      const response = await fetch(`${API_BASE_URL}/api/auth/ai/chat/`, {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          messages: next.filter((message) => message.role === "user" || message.content).map((message) => ({
            role: message.role,
            content: message.content,
          })),
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(typeof data.error === "string" ? data.error : "The assistant is busy. Try again.");
      }
      setMessages((current) => [
        ...current,
        { role: "assistant", content: String(data.reply || "I could not answer that.") },
      ]);
    } catch (err) {
      const message = err instanceof Error ? err.message : "The assistant is busy. Try again.";
      setError(message);
    } finally {
      setPending(false);
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void send(draft);
  };

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[80] flex flex-col items-end p-3 sm:p-4 pb-[max(5.5rem,env(safe-area-inset-bottom))]">
      {open && (
        <section
          className="pointer-events-auto mb-3 flex w-full max-h-[min(34rem,calc(100dvh-8rem))] flex-col overflow-hidden rounded-3xl border border-dark-brown/15 bg-[#FAF3E8] text-dark-brown shadow-[0_18px_50px_rgba(34,33,35,0.28)] sm:w-[22.5rem]"
          aria-label="Generation Bread chat"
        >
          <header className="flex items-center justify-between gap-3 bg-dark-brown px-4 py-3 text-milk">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-light-brown">Ask Generation Bread</p>
              <p className="text-sm font-bold">Menu, hours, and wait time</p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-sm font-bold hover:bg-light-brown hover:text-dark-brown"
              aria-label="Close chat"
            >
              ✕
            </button>
          </header>

          <div ref={scroller} className="flex-1 space-y-2.5 overflow-y-auto px-3 py-3">
            {messages.map((message, index) => (
              <p
                key={`${message.role}-${index}`}
                className={`max-w-[90%] whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 font-paragraph text-sm leading-relaxed ${
                  message.role === "user"
                    ? "ml-auto bg-dark-brown text-milk"
                    : "bg-white text-dark-brown"
                }`}
              >
                {message.content}
              </p>
            ))}
            {pending && (
              <p className="w-fit rounded-2xl bg-white px-3.5 py-2.5 font-paragraph text-sm text-dark-brown/60">
                Checking the shop…
              </p>
            )}
            {error && (
              <p className="rounded-2xl bg-red-brown/10 px-3.5 py-2.5 font-paragraph text-sm text-red-brown">{error}</p>
            )}
          </div>

          {messages.length < 3 && (
            <div className="flex flex-wrap gap-2 px-3 pb-2">
              {STARTERS.map((starter) => (
                <button
                  key={starter}
                  type="button"
                  disabled={pending}
                  onClick={() => void send(starter)}
                  className="rounded-full border border-dark-brown/15 bg-white px-3 py-1.5 text-left font-paragraph text-xs font-semibold text-dark-brown hover:bg-light-brown/30 disabled:opacity-50"
                >
                  {starter}
                </button>
              ))}
            </div>
          )}

          <form onSubmit={onSubmit} className="flex gap-2 border-t border-dark-brown/10 p-3">
            <input
              ref={inputRef}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              maxLength={500}
              placeholder="Ask about a bake or the wait"
              className="min-w-0 flex-1 rounded-full border border-dark-brown/15 bg-white px-4 py-2.5 font-paragraph text-sm text-dark-brown outline-none placeholder:text-dark-brown/40"
              aria-label="Message"
            />
            <button
              type="submit"
              disabled={pending || !draft.trim()}
              className="rounded-full bg-dark-brown px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-milk disabled:opacity-40"
            >
              Send
            </button>
          </form>
        </section>
      )}

      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="pointer-events-auto flex h-14 w-14 items-center justify-center rounded-full bg-dark-brown text-milk shadow-lg hover:bg-dark-brown-hover"
        aria-expanded={open}
        aria-label={open ? "Close chat" : "Open chat"}
      >
        <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M21 12a8.5 8.5 0 0 1-8.5 8.5c-1.3 0-2.5-.3-3.6-.8L3 21l1.4-5.2A8.5 8.5 0 1 1 21 12z" />
        </svg>
      </button>
    </div>
  );
}
