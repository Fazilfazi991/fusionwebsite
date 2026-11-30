"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";

export default function VerifyEmail() {
  const [error, setError] = useState("");
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    const accessToken = fragment.get("access_token");
    const refreshToken = fragment.get("refresh_token");
    window.history.replaceState(null, "", window.location.pathname);
    if (!accessToken || !refreshToken) {
      Promise.resolve().then(() => setError("The verification link is invalid or has expired. Please start again."));
      return;
    }
    fetch("/auth/verify/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accessToken, refreshToken }), cache: "no-store" })
      .then(response => {
        if (!response.ok) throw new Error("Verification failed.");
        window.location.replace("/investment/onboarding");
      }).catch(() => setError("Email verification could not be completed. Please start again."));
  }, []);
  return <main><h1>Email verification</h1><p role="status">{error || "Completing verification…"}</p>{error && <Link href="/investment">Return to the investment page</Link>}</main>;
}
