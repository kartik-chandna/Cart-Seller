import { getCurrentFirebaseUser, getFirebaseApp, isFirebaseAuthConfigured } from "./firebaseAuth";
import type { Firestore } from "firebase/firestore";

let firestoreDb: Firestore | null = null;
let firestoreModulePromise: Promise<typeof import("firebase/firestore")> | null = null;

const getFirestoreModule = () => {
  firestoreModulePromise ??= import("firebase/firestore");
  return firestoreModulePromise;
};

const getCloudDatabase = async () => {
  if (!isFirebaseAuthConfigured) {
    throw new Error("Firebase is not configured.");
  }
  if (!firestoreDb) {
    const { getFirestore } = await getFirestoreModule();
    firestoreDb = getFirestore(await getFirebaseApp());
  }
  return firestoreDb;
};

const toFirestoreData = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export const isCloudDatabaseConfigured = isFirebaseAuthConfigured;

export const loadProductionSnapshot = async <TDatabase,>(
  seed: TDatabase,
  sanitize: (database: TDatabase) => TDatabase
) => {
  if (!isCloudDatabaseConfigured) return null;
  if (!(await getCurrentFirebaseUser())) return null;
  const { doc, getDoc } = await getFirestoreModule();
  const db = await getCloudDatabase();
  const snapshot = await getDoc(doc(db, "app_databases", "production"));
  if (!snapshot.exists()) return null;
  const data = snapshot.data() as { data?: Partial<TDatabase> };
  if (!data.data) return null;

  return sanitize({
    ...seed,
    ...data.data,
  } as TDatabase);
};

export const saveProductionSnapshot = async <TDatabase,>(database: TDatabase) => {
  if (!isCloudDatabaseConfigured) return;
  const user = await getCurrentFirebaseUser();
  if (!user) return;
  const { doc, serverTimestamp, setDoc } = await getFirestoreModule();
  const db = await getCloudDatabase();
  await setDoc(
    doc(db, "app_databases", "production"),
    {
      data: toFirestoreData(database),
      schemaVersion: 1,
      source: "web-app",
      updatedAt: serverTimestamp(),
      updatedBy: user?.uid ?? "anonymous",
    },
    { merge: true }
  );
};

export const recordCloudAuditEvent = async <TAuditEvent extends { id: string; createdAt: string }>(
  event: TAuditEvent
) => {
  if (!isCloudDatabaseConfigured) return;
  const user = await getCurrentFirebaseUser();
  if (!user) return;
  const { doc, serverTimestamp, setDoc } = await getFirestoreModule();
  const db = await getCloudDatabase();
  await setDoc(doc(db, "audit_events", event.id), {
    ...toFirestoreData(event),
    createdAtIso: event.createdAt,
    createdAt: serverTimestamp(),
    recordedBy: user?.uid ?? "anonymous",
  });
};

export const recordCloudClientLog = async (
  level: "info" | "warning" | "error",
  source: string,
  message: string,
  context: Record<string, string | number | boolean | null | undefined> = {}
) => {
  if (!isCloudDatabaseConfigured) return;
  const user = await getCurrentFirebaseUser();
  if (!user) return;
  const { addDoc, collection, serverTimestamp } = await getFirestoreModule();
  const db = await getCloudDatabase();
  await addDoc(collection(db, "client_logs"), {
    level,
    source,
    message,
    context: toFirestoreData(context),
    pagePath: typeof window === "undefined" ? "" : window.location.pathname,
    userAgent: typeof navigator === "undefined" ? "" : navigator.userAgent,
    createdAt: serverTimestamp(),
    createdAtIso: new Date().toISOString(),
    recordedBy: user?.uid ?? "anonymous",
  });
};
