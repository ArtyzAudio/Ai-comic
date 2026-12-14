export interface PuterUserInfo {
  username?: string;
  email?: string;
  uuid?: string;
}

export interface PuterChatOptions {
  model?: string;
  temperature?: number;
  max_tokens?: number;
}

export type PuterChatMessage = {
  role: string;
  content:
    | string
    | Array<
        | {type: 'text'; text: string}
        | {type: 'image_url'; image_url: {url: string}}
      >;
};

export interface PuterSdk {
  auth?: {
    isSignedIn?: () => boolean;
    signIn?: () => Promise<unknown>;
    signOut?: () => Promise<void> | void;
    getUser?: () => Promise<PuterUserInfo | null>;
  };
  ai?: {
    /**
     * Puter.js v2 multimodal chat:
     * - Canonical vision signature: `puter.ai.chat(prompt, imageDataUrlOrArray, options)`
     * - Standard messages/text signature: `puter.ai.chat(promptOrMessages, options)`
     */
    chat?: (
      promptOrMessages: string | PuterChatMessage[],
      imageOrOptions?: string | string[] | PuterChatOptions,
      options?: PuterChatOptions
    ) => Promise<unknown>;
  };
}

declare global {
  interface Window {
    puter?: PuterSdk;
  }
}

export function isPuterAvailable(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.puter?.auth && window.puter?.ai)
  );
}

/**
 * Waits briefly if `<script src="https://js.puter.com/v2/" async>` is still initializing.
 */
export async function waitForPuterSdk(timeoutMs = 3500): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (isPuterAvailable()) return true;

  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    await new Promise((r) => setTimeout(r, 120));
    if (isPuterAvailable()) return true;
  }
  return isPuterAvailable();
}

export function isPuterSignedIn(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return Boolean(window.puter?.auth?.isSignedIn?.());
  } catch {
    return false;
  }
}

export async function getPuterUser(): Promise<PuterUserInfo | null> {
  if (typeof window === 'undefined' || !window.puter?.auth?.getUser) return null;
  try {
    return await window.puter.auth.getUser();
  } catch {
    return null;
  }
}

export async function signInWithPuter(): Promise<PuterUserInfo | null> {
  await waitForPuterSdk();
  if (typeof window === 'undefined' || !window.puter?.auth?.signIn) {
    throw new Error(
      'Puter SDK is still loading or unavailable. Please check your connection and try again.'
    );
  }
  await window.puter.auth.signIn();
  return await getPuterUser();
}

export async function signOutPuter(): Promise<void> {
  if (typeof window === 'undefined' || !window.puter?.auth?.signOut) return;
  try {
    await window.puter.auth.signOut();
  } catch {
    // Ignore sign-out errors
  }
}
