const rawPrivyAppId = import.meta.env.VITE_PRIVY_APP_ID || "";

function isPlaceholder(value) {
  const trimmed = String(value || "").trim();
  return (
    !trimmed ||
    trimmed.startsWith("your_") ||
    trimmed.includes("placeholder")
  );
}

export const PRIVY_APP_ID = isPlaceholder(rawPrivyAppId)
  ? ""
  : rawPrivyAppId.trim();

export const IS_PRIVY_ENABLED = Boolean(PRIVY_APP_ID);
