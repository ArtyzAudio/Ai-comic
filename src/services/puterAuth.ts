export interface PuterUserInfo {
  username?: string;
  email?: string;
  uuid?: string;
}

export interface PuterSdk {
  auth?: {
    isSignedIn?: () => boolean;
    signIn?: () => Promise<unknown>;
    signOut?: () => Promise<void> | void;
    getUser?: () => Promise<PuterUserInfo | null>;
  };
  ai?: {
    chat?: (
      promptOrMessages:
        | string
        | Array<{
            role: string;
            content:
              | string
              | Array<
                  | {type: 'text'; text: string}
                  | {type: 'image_url'; image_url: {url: string}}
                >;
          }>,
      options?: {model?: string; temperature?: number; max_tokens?: number}
    ) => Promise<unknown>;
  };
}

declare global {
  interface Window {
    puter?: PuterSdk;
  }
}

export function isPuterAvailable(): boolean {
  return typeof window !== 'undefined' && Boolean(window.puter?.auth && window.puter?.ai);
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
  if (typeof window === 'undefined' || !window.puter?.auth?.signIn) {
    throw new Error('Puter SDK is still loading or unavailable. Please check your connection and try again.');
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
