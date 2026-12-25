import { useState, useRef } from "react";
import { useLoginWithEmail, usePrivy } from "@privy-io/react-auth";
import { ChevronLeft, LogIn, Mail, UserPlus } from "lucide-react";
import { PrimaryButton, GhostButton } from "./shared/Basics.jsx";
import * as api from "../services/api.js";

const inputClass =
  "echo-focus w-full mb-5 bg-transparent border rounded-lg px-4 py-3 text-sm";

export function PrivyEmailAuth({ intent = "login", onBack, onAuthenticated }) {
  const isRegister = intent === "register";
  const [step, setStep] = useState("email"); // "email" | "code"
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState("");
  const [infoMsg, setInfoMsg] = useState("");
  const exchangingRef = useRef(false);

  const { authenticated, getAccessToken, logout: privyLogout } = usePrivy();

  const exchangeAccessToken = async () => {
    if (exchangingRef.current) return;
    exchangingRef.current = true;
    try {
      let accessToken = await getAccessToken();
      if (!accessToken) {
        // Brief retry in case the Privy access token finishes hydrating after onComplete
        for (let i = 0; i < 4 && !accessToken; i++) {
          await new Promise((resolve) => setTimeout(resolve, 250));
          accessToken = await getAccessToken();
        }
      }

      if (!accessToken) {
        throw new Error(
          "Could not retrieve a verified Privy session token. Please try again."
        );
      }

      const normalizedEmail = email.trim().toLowerCase();
      const user = isRegister
        ? await api.register({ access_token: accessToken, email: normalizedEmail })
        : await api.privyLogin({ access_token: accessToken });

      onAuthenticated(user);
    } catch (err) {
      setError(err.message || "Failed to verify Privy session with ECHO.");
      try {
        await privyLogout();
      } catch {}
    } finally {
      exchangingRef.current = false;
      setSubmitting(false);
    }
  };

  const { sendCode, loginWithCode } = useLoginWithEmail({
    onComplete: async () => {
      await exchangeAccessToken();
    },
    onError: (err) => {
      setSubmitting(false);
      setResending(false);
      const message =
        typeof err === "string"
          ? err
          : err?.message || "Email verification failed. Please try again.";
      setError(message);
    },
  });

  const handleSendCode = async (e) => {
    e.preventDefault();
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) return;

    setError("");
    setInfoMsg("");
    setSubmitting(true);
    try {
      if (authenticated) {
        await privyLogout();
      }
      await sendCode({ email: normalizedEmail });
      setEmail(normalizedEmail);
      setCode("");
      setStep("code");
      setInfoMsg("A 6-digit verification code has been sent to your email.");
    } catch (err) {
      setError(
        err?.message || "Failed to send verification code. Please try again."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyCode = async (e) => {
    e.preventDefault();
    if (code.length !== 6) return;

    setError("");
    setInfoMsg("");
    setSubmitting(true);
    try {
      await loginWithCode({ code });
    } catch (err) {
      setSubmitting(false);
      setError(
        err?.message || "Invalid or expired verification code. Please try again."
      );
    }
  };

  const handleResend = async () => {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) return;

    setError("");
    setInfoMsg("");
    setResending(true);
    try {
      await sendCode({ email: normalizedEmail });
      setInfoMsg("A new verification code has been sent to your email.");
    } catch (err) {
      setError(
        err?.message || "Failed to resend verification code. Please try again."
      );
    } finally {
      setResending(false);
    }
  };

  if (step === "code") {
    return (
      <div className="max-w-sm mx-auto md:mx-0">
        <h2 className="echo-serif text-3xl mb-2">Check your email</h2>
        <p className="text-sm mb-8" style={{ color: "var(--ink-dim)" }}>
          We sent a 6-digit one-time passcode to{" "}
          <span className="font-medium" style={{ color: "var(--ink)" }}>
            {email}
          </span>
          .
        </p>

        <form onSubmit={handleVerifyCode}>
          <label
            className="block text-xs echo-mono mb-2"
            style={{ color: "var(--ink-dim)" }}
          >
            VERIFICATION CODE
          </label>
          <input
            type="text"
            inputMode="numeric"
            required
            maxLength={6}
            pattern="\d{6}"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            placeholder="123456"
            className={`${inputClass} tracking-widest text-center text-lg`}
            style={{ borderColor: "var(--line)" }}
            autoFocus
          />

          {infoMsg && (
            <div
              className="rounded-lg px-4 py-3 mb-5 text-sm"
              style={{
                background: "rgba(107, 217, 137, 0.12)",
                color: "#6bd989",
              }}
            >
              {infoMsg}
            </div>
          )}

          {error && (
            <div
              className="rounded-lg px-4 py-3 mb-5 text-sm"
              style={{ background: "rgba(217,117,107,0.12)", color: "#d9756b" }}
            >
              {error}
            </div>
          )}

          <div className="flex gap-3 mb-6">
            <GhostButton
              onClick={() => {
                setStep("email");
                setCode("");
                setError("");
                setInfoMsg("");
              }}
              icon={ChevronLeft}
              type="button"
            >
              Back
            </GhostButton>
            <PrimaryButton
              type="submit"
              disabled={submitting || code.length !== 6}
              icon={isRegister ? UserPlus : LogIn}
            >
              {submitting
                ? "Verifying…"
                : isRegister
                ? "Verify & Create"
                : "Verify & Continue"}
            </PrimaryButton>
          </div>
        </form>

        <div
          className="flex items-center justify-between text-xs mt-4"
          style={{ color: "var(--ink-dim)" }}
        >
          <span>Didn't receive the code?</span>
          <button
            type="button"
            onClick={handleResend}
            disabled={resending || submitting}
            className="echo-focus underline hover:text-white"
          >
            {resending ? "Sending…" : "Resend code"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-sm mx-auto md:mx-0">
      <h2 className="echo-serif text-3xl mb-2">
        {isRegister ? "Create your account" : "Sign in with Email"}
      </h2>
      <p className="text-sm mb-8" style={{ color: "var(--ink-dim)" }}>
        {isRegister
          ? "Your Echoes are private to your account only. We'll verify your email with a one-time code."
          : "We'll send a one-time verification code to your email. No password required."}
      </p>

      <form onSubmit={handleSendCode}>
        <label
          className="block text-xs echo-mono mb-2"
          style={{ color: "var(--ink-dim)" }}
        >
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
          autoFocus
        />

        {infoMsg && (
          <div
            className="rounded-lg px-4 py-3 mb-5 text-sm"
            style={{
              background: "rgba(107, 217, 137, 0.12)",
              color: "#6bd989",
            }}
          >
            {infoMsg}
          </div>
        )}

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
            disabled={submitting || !email.trim()}
            icon={Mail}
          >
            {submitting ? "Sending…" : "Send code"}
          </PrimaryButton>
        </div>
      </form>
    </div>
  );
}

export default PrivyEmailAuth;
