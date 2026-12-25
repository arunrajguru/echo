import React, { createContext, useContext, useCallback } from "react";
import { PrivyProvider, usePrivy } from "@privy-io/react-auth";
import { PRIVY_APP_ID, IS_PRIVY_ENABLED } from "../config/privy.js";

const noop = async () => {};
const PrivySessionContext = createContext({
  privyLogout: noop,
});

function PrivySessionBridge({ children }) {
  const { authenticated, logout } = usePrivy();

  const privyLogout = useCallback(async () => {
    if (authenticated && typeof logout === "function") {
      try {
        await logout();
      } catch (err) {
        console.warn("[privy] Failed to clear Privy session:", err);
      }
    }
  }, [authenticated, logout]);

  return (
    <PrivySessionContext.Provider value={{ privyLogout }}>
      {children}
    </PrivySessionContext.Provider>
  );
}

export function PrivyAuthRoot({ children }) {
  if (!IS_PRIVY_ENABLED) {
    return (
      <PrivySessionContext.Provider value={{ privyLogout: noop }}>
        {children}
      </PrivySessionContext.Provider>
    );
  }

  return (
    <PrivyProvider
      appId={PRIVY_APP_ID}
      config={{
        loginMethods: ["email"],
        appearance: {
          theme: "dark",
        },
      }}
    >
      <PrivySessionBridge>{children}</PrivySessionBridge>
    </PrivyProvider>
  );
}

export function usePrivySession() {
  return useContext(PrivySessionContext);
}
