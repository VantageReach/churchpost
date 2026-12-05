import { useEffect, useRef, useState } from "react";
import { useAuth, useSignIn } from "@clerk/clerk-react";
import { useSearchParams } from "react-router-dom";
import { ORG_ID_KEY } from "../hooks/useAuthInterceptor.js";

const PATHS = new Set(["/", "/compose", "/calendar", "/posts", "/analytics", "/graphics"]);

// Landing page for the one-time link City Church Connect hands out, so staff skip ChurchPost's login.
export default function ConnectSso() {
  const [params] = useSearchParams();
  const { isLoaded: authLoaded, isSignedIn } = useAuth();
  const { isLoaded, signIn, setActive } = useSignIn();
  const [failed, setFailed] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (!isLoaded || !authLoaded || started.current) return;
    started.current = true;
    const to = PATHS.has(params.get("to")) ? params.get("to") : "/";
    const org = params.get("org");
    if (org) localStorage.setItem(ORG_ID_KEY, org);
    // A full load, not a client-side route change, so data cached for another org isn't reused.
    const go = () => window.location.replace(to);
    if (isSignedIn) {
      go();
      return;
    }
    const ticket = params.get("ticket");
    if (!ticket) {
      setFailed(true);
      return;
    }
    signIn
      .create({ strategy: "ticket", ticket })
      .then((res) => {
        if (res.status !== "complete") throw new Error(res.status);
        return setActive({ session: res.createdSessionId });
      })
      .then(go)
      .catch(() => setFailed(true));
  }, [isLoaded, authLoaded, isSignedIn, signIn, setActive, params]);

  return (
    <div className="flex h-screen w-full items-center justify-center bg-[#FAFAF7] px-6">
      {failed ? (
        <div className="max-w-sm text-center">
          <p className="font-display text-lg text-gray-800">That sign-in link expired.</p>
          <p className="mt-2 text-sm text-gray-500">Open Social from City Church Connect again, or sign in here.</p>
          <a href="/login" className="mt-4 inline-block rounded-lg px-4 py-2 text-sm font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" style={{ background: "var(--brand-primary)" }}>
            Go to sign in
          </a>
        </div>
      ) : (
        <span className="text-sm text-gray-400 font-display tracking-wide">Signing you in…</span>
      )}
    </div>
  );
}
