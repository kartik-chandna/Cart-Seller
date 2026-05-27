import type { FirebaseApp } from "firebase/app";
import type {
  Auth,
  ConfirmationResult,
  RecaptchaVerifier,
  Unsubscribe,
  User,
  UserCredential,
} from "firebase/auth";

type FirebaseAuthConfig = {
  apiKey?: string;
  appId?: string;
  authDomain?: string;
  messagingSenderId?: string;
  projectId?: string;
  storageBucket?: string;
};

let firebaseApp: FirebaseApp | null = null;
let firebaseAuth: Auth | null = null;
let authPersistencePromise: Promise<void> | null = null;
let firebaseAppModulePromise: Promise<typeof import("firebase/app")> | null = null;
let firebaseAuthModulePromise: Promise<typeof import("firebase/auth")> | null = null;
const recaptchaByElement = new Map<string, RecaptchaVerifier>();

const firebaseConfig: FirebaseAuthConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
};

export const isFirebaseAuthConfigured = Boolean(
  firebaseConfig.apiKey &&
    firebaseConfig.appId &&
    firebaseConfig.authDomain &&
    firebaseConfig.messagingSenderId &&
    firebaseConfig.projectId
);

export const getFirebaseAuthDiagnostics = () => ({
  authDomain: firebaseConfig.authDomain || "",
  currentOrigin: typeof window === "undefined" ? "" : window.location.origin,
  currentHostname: typeof window === "undefined" ? "" : window.location.hostname,
  projectId: firebaseConfig.projectId || "",
});

const getFirebaseAppModule = () => {
  firebaseAppModulePromise ??= import("firebase/app");
  return firebaseAppModulePromise;
};

const getFirebaseAuthModule = () => {
  firebaseAuthModulePromise ??= import("firebase/auth");
  return firebaseAuthModulePromise;
};

export const getFirebaseApp = async () => {
  if (!isFirebaseAuthConfigured) {
    throw new Error("Firebase is not configured.");
  }
  if (!firebaseApp) {
    const { initializeApp } = await getFirebaseAppModule();
    firebaseApp = initializeApp(firebaseConfig);
  }
  return firebaseApp;
};

export const getFirebaseAuth = async () => {
  if (!isFirebaseAuthConfigured) {
    throw new Error("Firebase phone authentication is not configured.");
  }
  const [{ browserLocalPersistence, getAuth, setPersistence }, app] = await Promise.all([
    getFirebaseAuthModule(),
    getFirebaseApp(),
  ]);
  if (!firebaseAuth) {
    firebaseAuth = getAuth(app);
    firebaseAuth.useDeviceLanguage();
    authPersistencePromise = setPersistence(firebaseAuth, browserLocalPersistence).catch((error) => {
      console.warn("Firebase auth local persistence unavailable", error);
    });
  }
  return firebaseAuth;
};

export const getCurrentFirebaseUser = async () => {
  if (!isFirebaseAuthConfigured) return null;
  return (await getFirebaseAuth()).currentUser;
};

export const subscribeFirebaseAuthState = (callback: (user: User | null) => void) => {
  if (!isFirebaseAuthConfigured) return () => undefined;
  let active = true;
  let unsubscribe: Unsubscribe | null = null;

  Promise.all([getFirebaseAuthModule(), getFirebaseAuth()])
    .then(([{ onAuthStateChanged }, auth]) => {
      if (!active) return;
      unsubscribe = onAuthStateChanged(auth, callback);
    })
    .catch(() => callback(null));

  return () => {
    active = false;
    unsubscribe?.();
  };
};

const clearRecaptchaElement = (elementId: string) => {
  if (typeof document === "undefined") return;
  document.getElementById(elementId)?.replaceChildren();
};

const getRecaptchaVerifier = async (auth: Auth, elementId: string) => {
  const existingVerifier = recaptchaByElement.get(elementId);
  if (existingVerifier) return existingVerifier;

  clearRecaptchaElement(elementId);
  const { RecaptchaVerifier } = await getFirebaseAuthModule();
  const verifier = new RecaptchaVerifier(auth, elementId, {
    size: "invisible",
    "expired-callback": () => {
      recaptchaByElement.delete(elementId);
      clearRecaptchaElement(elementId);
    },
    "error-callback": () => {
      recaptchaByElement.delete(elementId);
      clearRecaptchaElement(elementId);
    },
  });
  recaptchaByElement.set(elementId, verifier);
  return verifier;
};

export const sendPhoneOtp = async (phoneNumber: string, recaptchaElementId: string) => {
  const [{ signInWithPhoneNumber }, auth] = await Promise.all([getFirebaseAuthModule(), getFirebaseAuth()]);
  await authPersistencePromise;

  try {
    const verifier = await getRecaptchaVerifier(auth, recaptchaElementId);
    return await signInWithPhoneNumber(auth, phoneNumber, verifier);
  } catch (error) {
    const verifier = recaptchaByElement.get(recaptchaElementId);
    verifier?.clear();
    recaptchaByElement.delete(recaptchaElementId);
    clearRecaptchaElement(recaptchaElementId);
    throw error;
  }
};

export const verifyPhoneOtp = async (
  confirmationResult: ConfirmationResult,
  otp: string
): Promise<UserCredential> => confirmationResult.confirm(otp);
