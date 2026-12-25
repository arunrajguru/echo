import { useState, useEffect, useRef } from "react";
import { ChevronLeft, ChevronRight, LogIn, Mail } from "lucide-react";
import { Logo, Disclaimer, PrimaryButton, GhostButton } from "./shared/Basics.jsx";
import { PrivyEmailAuth } from "./PrivyEmailAuth.jsx";
import { IS_PRIVY_ENABLED } from "../config/privy.js";
import * as api from "../services/api.js";

// Minimal auth screen matching ECHO's existing visual language.
// Privy Email OTP handles email verification and registration.
// Existing password login and Google OAuth remain preserved.

const inputClass =
  "echo-focus w-full mb-5 bg-transparent border rounded-lg px-4 py-3 text-sm";

export function Auth({ onBack, onAuthenticated }) {
  const [mode, setMode] = useState("login"); // "login" | "register" | "privy"
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const googleBtnRef = useRef(null);
  const onAuthenticatedRef = useRef(onAuthenticated);
  onAuthenticatedRef.current = onAuthenticated;

  const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;

  useEffect(() => {
    if (!clientId || mode === "privy" || (mode === "register" && IS_PRIVY_ENABLED)) {
      return;
    }

    const renderGoogleBtn = () => {
      if (window.google?.accounts?.id && googleBtnRef.current) {
        try {
          window.google.accounts.id.initialize({
            client_id: clientId,
            callback: async (response) => {
              if (response.credential) {
                setSubmitting(true);
                setError("");
                try {
                  const user = await api.googleLogin({ id_token: response.credential });
                  onAuthenticatedRef.current(user);
                } catch (err) {
                  setError(err.message || "Google sign-in failed. Please try again.");
                } finally {
                  setSubmitting(false);
                }
              }
            },
          });
          window.google.accounts.id.renderButton(googleBtnRef.current, {
            theme: "outline",
            size: "large",
            width: "100%",
            text: mode === "login" ? "signin_with" : "signup_with",
          });
        } catch (_) {}
      }
    };

    if (window.google?.accounts?.id) {
      renderGoogleBtn();
    } else {
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
      script.onload = renderGoogleBtn;
      document.body.appendChild(script);
    }
  }, [clientId, mode]);

  const submitLogin = async (e) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const user = await api.login({ email, password });
      onAuthenticated(user);
    } catch (err) {
      setError(err.message || "Something went wrong. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="echo-fade-in w-full h-full overflow-y-auto echo-scrollbar px-6 md:px-16 py-10">
      <div className="flex items-center justify-between mb-10">
        <Logo size="text-xl" />
        <Disclaimer compact />
      </div>

      {mode === "privy" && IS_PRIVY_ENABLED ? (
        <PrivyEmailAuth
          intent="login"
          onBack={() => {
            setMode("login");
            setError("");
          }}
          onAuthenticated={onAuthenticated}
        />
      ) : mode === "register" ? (
        IS_PRIVY_ENABLED ? (
          <div>
            <PrivyEmailAuth
              intent="register"
              onBack={() => {
                setMode("login");
                setError("");
              }}
              onAuthenticated={onAuthenticated}
            />
            <button
              onClick={() => {
                setError("");
                setMode("login");
              }}
              className="echo-focus text-xs flex items-center gap-1 mt-2"
              style={{ color: "var(--ink-dim)" }}
            >
              Already have an account? Sign in
              <ChevronRight size={12} />
            </button>
          </div>
        ) : (
          <div className="max-w-sm mx-auto md:mx-0">
            <h2 className="echo-serif text-3xl mb-2">Create your account</h2>
            <p className="text-sm mb-6" style={{ color: "var(--ink-dim)" }}>
              Email OTP registration is powered by Privy. Set{" "}
              <code>VITE_PRIVY_APP_ID</code> to enable new email sign-ups.
            </p>
            {error && (
              <div
                className="rounded-lg px-4 py-3 mb-5 text-sm"
                style={{ background: "rgba(217,117,107,0.12)", color: "#d9756b" }}
              >
                {error}
              </div>
            )}
            <div className="flex gap-3 mb-6">
              <GhostButton onClick={() => setMode("login")} icon={ChevronLeft} type="button">
                Back to Sign in
              </GhostButton>
            </div>
            {clientId && (
              <>
                <div className="relative my-6 text-center">
                  <div className="absolute inset-0 flex items-center">
                    <div className="w-full border-t" style={{ borderColor: "var(--line)" }} />
                  </div>
                  <span className="relative px-3 text-xs echo-mono bg-inherit" style={{ color: "var(--ink-dim)" }}>
                    OR
                  </span>
                </div>
                <div ref={googleBtnRef} className="w-full flex justify-center mb-6 min-h-[40px]" />
              </>
            )}
          </div>
        )
      ) : (
        <div className="max-w-sm mx-auto md:mx-0">
          <h2 className="echo-serif text-3xl mb-2">Welcome back</h2>
          <p className="text-sm mb-8" style={{ color: "var(--ink-dim)" }}>
            Sign in to reach the Echoes you've built.
          </p>

          <form onSubmit={submitLogin}>
            <label className="block text-xs echo-mono mb-2" style={{ color: "var(--ink-dim)" }}>
              EMAIL
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className={inputClass}
              style={{ borderColor: "var(--line)" }}
            />

            <label className="block text-xs echo-mono mb-2" style={{ color: "var(--ink-dim)" }}>
              PASSWORD
            </label>
            <input
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className={inputClass}
              style={{ borderColor: "var(--line)" }}
            />

            {error && (
              <div
                className="rounded-lg px-4 py-3 mb-5 text-sm"
                style={{ background: "rgba(217,117,107,0.12)", color: "#d9756b" }}
              >
                {error}
              </div>
            )}

            <div className="flex gap-3 mb-6">
              <GhostButton onClick={onBack} icon={ChevronLeft} type="button">
                Back
              </GhostButton>
              <PrimaryButton
                type="submit"
                disabled={submitting || !email || password.length < 8}
                icon={LogIn}
              >
                {submitting ? "Please wait…" : "Sign in"}
              </PrimaryButton>
            </div>
          </form>

          {(IS_PRIVY_ENABLED || clientId) && (
            <>
              <div className="relative my-6 text-center">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t" style={{ borderColor: "var(--line)" }} />
                </div>
                <span className="relative px-3 text-xs echo-mono bg-inherit" style={{ color: "var(--ink-dim)" }}>
                  OR
                </span>
              </div>

              {IS_PRIVY_ENABLED && (
                <button
                  type="button"
                  onClick={() => {
                    setError("");
                    setMode("privy");
                  }}
                  className="echo-focus w-full mb-3 border rounded-lg px-4 py-3 text-sm flex items-center justify-center gap-2 transition-colors hover:bg-white/5"
                  style={{ borderColor: "var(--line)", color: "var(--ink)" }}
                >
                  <Mail size={16} />
                  Continue with Email OTP
                </button>
              )}

              {clientId && (
                <div ref={googleBtnRef} className="w-full flex justify-center mb-6 min-h-[40px]" />
              )}
            </>
          )}

          <button
            onClick={() => {
              setError("");
              setMode("register");
            }}
            className="echo-focus text-xs flex items-center gap-1"
            style={{ color: "var(--ink-dim)" }}
          >
            New here? Create an account
            <ChevronRight size={12} />
          </button>
        </div>
      )}
    </div>
  );
}

export default Auth;
