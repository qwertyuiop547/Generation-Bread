"use client";

import { useEffect, useRef } from "react";

export default function LoginSessionWarning({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      aria-labelledby="login-session-title"
      aria-describedby="login-session-description"
      className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-sm rounded-3xl border border-light-brown/45 bg-milk p-6 text-dark-brown shadow-2xl backdrop:bg-black/55 sm:p-8"
    >
      <h2 id="login-session-title" className="text-xl font-bold">
        Another sign-in is active
      </h2>
      <p id="login-session-description" className="mt-2 font-paragraph text-sm leading-relaxed">
        Your account is already signed in on another device or browser. Sign out there first, then try again.
      </p>
      <form method="dialog" className="mt-6 flex justify-end">
        <button type="submit" className="rounded-full bg-dark-brown px-5 py-2.5 text-sm font-bold text-milk hover:bg-dark-brown-hover">
          OK
        </button>
      </form>
    </dialog>
  );
}
