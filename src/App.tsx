import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  Check,
  ChevronRight,
  Clock3,
  IndianRupee,
  KeyRound,
  LocateFixed,
  MapPin,
  MessageSquareText,
  Minus,
  Navigation,
  PauseCircle,
  Phone,
  PackagePlus,
  Plus,
  Search,
  ShieldCheck,
  ShoppingBasket,
  Star,
  Store,
  Truck,
  UserRound,
  WalletCards,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { analyticsEnabled, initAnalytics, initErrorTracking, trackError, trackEvent } from "./analytics";
import {
  isCloudDatabaseConfigured,
  loadProductionSnapshot,
  recordCloudAuditEvent,
  recordCloudClientLog,
  saveProductionSnapshot,
} from "./cloudDatabase";
import {
  getFirebaseApp,
  getFirebaseAuthDiagnostics,
  isFirebaseAuthConfigured,
  sendPhoneOtp,
  subscribeFirebaseAuthState,
  verifyPhoneOtp,
} from "./firebaseAuth";
import type { ConfirmationResult } from "firebase/auth";
import {
  defaultNotificationSettings,
  loadCartSellerDatabase,
  type CartSellerDatabase,
  type IssueEvent,
  type NotificationChannel,
  type NotificationChannelSetting,
  type PaymentRecord,
  saveCartSellerDatabase,
} from "./localDatabase";

type Role = "customer" | "vendor";
type ActiveRole = Role | "support" | null;
type OrderStatus = "new" | "accepted" | "preparing" | "out-for-delivery" | "delivered" | "rejected";
type PaymentStatus = "pending" | "paid" | "failed";
type VendorAcceptanceState = "awaiting-vendor" | "accepted" | "rejected" | "completed";
type PaymentMethod = "upi-at-door" | "cash-on-delivery";
type CustomerScreen = "browse" | "cart" | "reviews";
type LocationStatus = "idle" | "requesting" | "granted" | "denied" | "unsupported";

type CatalogItem = {
  id: string;
  name: string;
  hindi: string;
  accent: string;
};

type Coordinates = {
  lat: number;
  lng: number;
};

type CustomerLocation = {
  id: string;
  label: string;
  address: string;
  coords: Coordinates;
  source?: "saved" | "gps";
};

type VendorAddressInput = {
  addressLine1: string;
  addressLine2: string;
  pinCode: string;
  state: string;
};

type GoogleGeocodeResult = {
  formatted_address?: string;
  geometry?: {
    location?: {
      lat?: number;
      lng?: number;
    };
    location_type?: string;
  };
  partial_match?: boolean;
};

type GoogleGeocodeResponse = {
  results?: GoogleGeocodeResult[];
  status?: string;
  error_message?: string;
};

type CloudGeocodeResponse = {
  areaLabel?: string;
  coords?: Partial<Coordinates>;
  locationType?: string;
  partialMatch?: boolean;
};

type CloudDeliveryDistance = {
  distanceKm: number;
  distanceMeters?: number;
  duration?: string;
  condition?: string;
};

type CloudDeliveryDistanceResponse = {
  distances?: Record<string, CloudDeliveryDistance>;
};

type VendorCurrentLocation = {
  areaLabel: string;
  coords: Coordinates;
  updatedAt: string;
  source: "gps" | "manual";
};

type InventoryTemplate = CatalogItem & {
  price: number;
  stockKg: number;
  available: boolean;
};

type InventoryChange = {
  value: number;
  changedAt: string;
};

type AvailabilityChange = {
  value: boolean;
  changedAt: string;
};

type VendorInventoryItem = {
  vendorId: string;
  itemId: string;
  price: number;
  stockKg: number;
  available: boolean;
  priceHistory: InventoryChange[];
  stockHistory: InventoryChange[];
  availabilityHistory: AvailabilityChange[];
  createdAt: string;
  updatedAt: string;
};

type Vendor = {
  id: string;
  name: string;
  ownerName: string;
  phone: string;
  upiId: string;
  distanceKm: number;
  rating: number;
  reviewCount: number;
  deliveryFee: number;
  serviceRadiusKm: number;
  coords: Coordinates;
  open: boolean;
  area: string;
  currentLocation?: VendorCurrentLocation;
  itemIds: string[];
  onboardedAt: string;
};

type Customer = {
  id: string;
  name: string;
  phone: string;
  address: string;
  addressLine1?: string;
  addressLine2?: string;
  landmark?: string;
  pinCode?: string;
  area: string;
  coords: Coordinates;
  locationNote: string;
  onboardedAt: string;
};

type LiveItem = CatalogItem & VendorInventoryItem;
type LiveVendor = Vendor & { items: LiveItem[] };

type Review = {
  id: string;
  vendorId: string;
  customerId: string;
  customerName: string;
  orderId: string;
  rating: number;
  text: string;
  createdAt: string;
};

type Order = {
  id: string;
  vendorId: string;
  customer: string;
  customerPhone: string;
  distanceKm: number;
  items: Array<{
    itemId: string;
    name: string;
    hindi: string;
    qty: number;
    price: number;
    lineTotal: number;
  }>;
  subtotal: number;
  deliveryFee: number;
  total: number;
  status: OrderStatus;
  vendorAcceptanceState: VendorAcceptanceState;
  paymentStatus: PaymentStatus;
  paymentMethod: PaymentMethod;
  paymentRef: string;
  note: string;
  createdAt: string;
  acceptedAt?: string;
  rejectedAt?: string;
  completedAt?: string;
};

type AuditEvent = {
  id: string;
  type:
    | "order-created"
    | "order-state"
    | "payment"
    | "inventory"
    | "price"
    | "availability"
    | "vendor-created"
    | "customer-created"
    | "error";
  entityType: "order" | "vendor" | "customer" | "inventory";
  entityId: string;
  actor: string;
  summary: string;
  createdAt: string;
};

type AppNotification = {
  id: string;
  audience: Role | "support";
  recipientId: string;
  title: string;
  body: string;
  entityId: string;
  read: boolean;
  createdAt: string;
};

type ComplianceChecklistItem = {
  area: string;
  status: "Ready" | "Needs owner review";
  summary: string;
};

const STEP = 0.25;
const DELIVERY_FEE = 5;
const DEFAULT_VENDOR_RADIUS_KM = 0.5;
const MIN_VENDOR_RADIUS_KM = 0.25;
const MAX_VENDOR_RADIUS_KM = 5;
const MIN_ORDER_TOTAL = 150;
const MAX_CUSTOMER_ITEM_QTY_KG = 99;
const ADMIN_ACCESS_CODE = import.meta.env.VITE_ADMIN_ACCESS_CODE || "demo-admin";
const APP_SESSION_KEY = "gully-cart-app-session";
const APP_SESSION_DURATION_MS = 90 * 24 * 60 * 60 * 1000;
const nowIso = () => new Date().toISOString();

const customerLocationPresets: CustomerLocation[] = [
  {
    id: "lajpat",
    label: "Lajpat Nagar",
    address: "C Block, Lajpat Nagar",
    coords: { lat: 28.5708, lng: 77.2433 },
  },
  {
    id: "defence-colony",
    label: "Defence Colony",
    address: "Defence Colony Market",
    coords: { lat: 28.5736, lng: 77.2324 },
  },
  {
    id: "saket",
    label: "Saket",
    address: "Saket Metro",
    coords: { lat: 28.5206, lng: 77.2015 },
  },
];

const indianStateOptions = [
  "Andhra Pradesh",
  "Arunachal Pradesh",
  "Assam",
  "Bihar",
  "Chhattisgarh",
  "Delhi",
  "Goa",
  "Gujarat",
  "Haryana",
  "Himachal Pradesh",
  "Jharkhand",
  "Karnataka",
  "Kerala",
  "Madhya Pradesh",
  "Maharashtra",
  "Manipur",
  "Meghalaya",
  "Mizoram",
  "Nagaland",
  "Odisha",
  "Punjab",
  "Rajasthan",
  "Sikkim",
  "Tamil Nadu",
  "Telangana",
  "Tripura",
  "Uttar Pradesh",
  "Uttarakhand",
  "West Bengal",
  "Andaman and Nicobar Islands",
  "Chandigarh",
  "Dadra and Nagar Haveli and Daman and Diu",
  "Jammu and Kashmir",
  "Ladakh",
  "Lakshadweep",
  "Puducherry",
];

const createVendorCurrentLocation = (
  areaLabel: string,
  coords: Coordinates,
  source: VendorCurrentLocation["source"],
  updatedAt = nowIso()
): VendorCurrentLocation => ({
  areaLabel,
  coords,
  source,
  updatedAt,
});

const googleMapsApiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY ?? "";
let firebaseFunctionsModulePromise: Promise<typeof import("firebase/functions")> | null = null;

const getFirebaseFunctionsModule = () => {
  firebaseFunctionsModulePromise ??= import("firebase/functions");
  return firebaseFunctionsModulePromise;
};

const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
const getDistanceKm = (from: Coordinates, to: Coordinates) => {
  const earthRadiusKm = 6371;
  const dLat = toRadians(to.lat - from.lat);
  const dLng = toRadians(to.lng - from.lng);
  const lat1 = toRadians(from.lat);
  const lat2 = toRadians(to.lat);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;

  return earthRadiusKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const formatDistance = (distanceKm: number) => `${distanceKm.toFixed(1)} km`;

const inventoryTemplates: InventoryTemplate[] = [
  { id: "tomato", name: "Tomato", hindi: "Tamatar", price: 32, stockKg: 14, available: true, accent: "#d94b3f" },
  { id: "onion", name: "Onion", hindi: "Pyaaz", price: 28, stockKg: 18, available: true, accent: "#a868b8" },
  { id: "potato", name: "Potato", hindi: "Aloo", price: 24, stockKg: 20, available: true, accent: "#c58a45" },
  { id: "coriander", name: "Coriander", hindi: "Dhaniya", price: 12, stockKg: 5, available: true, accent: "#2f8b57" },
  { id: "green-chilli", name: "Green chilli", hindi: "Hari mirch", price: 16, stockKg: 4, available: true, accent: "#23894e" },
  { id: "ginger", name: "Ginger", hindi: "Adrak", price: 80, stockKg: 5, available: true, accent: "#c79858" },
  { id: "garlic", name: "Garlic", hindi: "Lahsun", price: 110, stockKg: 4, available: true, accent: "#d8c7a6" },
  { id: "lemon", name: "Lemon", hindi: "Nimbu", price: 70, stockKg: 5, available: true, accent: "#d5c83f" },
  { id: "cucumber", name: "Cucumber", hindi: "Kheera", price: 36, stockKg: 10, available: true, accent: "#6ba85a" },
  { id: "carrot", name: "Carrot", hindi: "Gajar", price: 46, stockKg: 10, available: true, accent: "#e06e35" },
  { id: "cauliflower", name: "Cauliflower", hindi: "Phool gobi", price: 42, stockKg: 8, available: true, accent: "#b6c48b" },
  { id: "cabbage", name: "Cabbage", hindi: "Patta gobi", price: 34, stockKg: 9, available: true, accent: "#8aae63" },
  { id: "capsicum", name: "Capsicum", hindi: "Shimla mirch", price: 76, stockKg: 7, available: true, accent: "#3c9862" },
  { id: "brinjal", name: "Brinjal", hindi: "Baingan", price: 44, stockKg: 10, available: true, accent: "#664d8d" },
  { id: "okra", name: "Okra", hindi: "Bhindi", price: 54, stockKg: 8, available: true, accent: "#527e47" },
  { id: "bottle-gourd", name: "Bottle gourd", hindi: "Lauki", price: 34, stockKg: 8, available: true, accent: "#9bbf73" },
  { id: "bitter-gourd", name: "Bitter gourd", hindi: "Karela", price: 48, stockKg: 6, available: true, accent: "#3f7e49" },
  { id: "ridge-gourd", name: "Ridge gourd", hindi: "Tori", price: 44, stockKg: 6, available: true, accent: "#65a95a" },
  { id: "pumpkin", name: "Pumpkin", hindi: "Kaddu", price: 30, stockKg: 12, available: true, accent: "#e48736" },
  { id: "spinach", name: "Spinach", hindi: "Palak", price: 26, stockKg: 6, available: true, accent: "#2d7e4c" },
  { id: "fenugreek", name: "Fenugreek", hindi: "Methi", price: 30, stockKg: 5, available: true, accent: "#5b9a45" },
  { id: "peas", name: "Peas", hindi: "Matar", price: 76, stockKg: 7, available: true, accent: "#54a34c" },
  { id: "beans", name: "Beans", hindi: "Beans", price: 64, stockKg: 7, available: true, accent: "#4a9b5e" },
  { id: "radish", name: "Radish", hindi: "Mooli", price: 28, stockKg: 7, available: true, accent: "#d5d5c9" },
  { id: "beetroot", name: "Beetroot", hindi: "Chukandar", price: 50, stockKg: 6, available: true, accent: "#9e3150" },
  { id: "sweet-corn", name: "Sweet corn", hindi: "Bhutta", price: 58, stockKg: 8, available: true, accent: "#d9ad38" },
  { id: "mushroom", name: "Mushroom", hindi: "Mushroom", price: 150, stockKg: 3, available: true, accent: "#c7b79e" },
  { id: "banana", name: "Banana", hindi: "Kela", price: 48, stockKg: 9, available: true, accent: "#e1b900" },
  { id: "apple", name: "Apple", hindi: "Seb", price: 130, stockKg: 6, available: true, accent: "#bd3a39" },
  { id: "orange", name: "Orange", hindi: "Santara", price: 78, stockKg: 7, available: true, accent: "#e68135" },
  { id: "mosambi", name: "Mosambi", hindi: "Mosambi", price: 72, stockKg: 7, available: true, accent: "#c7c85b" },
  { id: "mango", name: "Mango", hindi: "Aam", price: 110, stockKg: 8, available: true, accent: "#e8a638" },
  { id: "papaya", name: "Papaya", hindi: "Papita", price: 42, stockKg: 8, available: true, accent: "#ee8e35" },
  { id: "guava", name: "Guava", hindi: "Amrood", price: 60, stockKg: 7, available: false, accent: "#75a96b" },
  { id: "grapes", name: "Grapes", hindi: "Angoor", price: 90, stockKg: 6, available: true, accent: "#8073a8" },
  { id: "pomegranate", name: "Pomegranate", hindi: "Anaar", price: 145, stockKg: 5, available: true, accent: "#b93b45" },
  { id: "pineapple", name: "Pineapple", hindi: "Ananas", price: 70, stockKg: 6, available: true, accent: "#d09f2f" },
  { id: "watermelon", name: "Watermelon", hindi: "Tarbooz", price: 34, stockKg: 16, available: true, accent: "#dc4c58" },
  { id: "muskmelon", name: "Muskmelon", hindi: "Kharbooja", price: 44, stockKg: 12, available: true, accent: "#e19b57" },
  { id: "strawberry", name: "Strawberry", hindi: "Strawberry", price: 260, stockKg: 3, available: true, accent: "#cf4050" },
  { id: "blueberry", name: "Blueberry", hindi: "Blueberry", price: 520, stockKg: 2, available: true, accent: "#4a5f9f" },
  { id: "blackberry", name: "Blackberry", hindi: "Blackberry", price: 480, stockKg: 2, available: true, accent: "#3e355f" },
  { id: "avocado", name: "Avocado", hindi: "Avocado", price: 240, stockKg: 3, available: true, accent: "#6d8f45" },
  { id: "coconut", name: "Coconut", hindi: "Nariyal", price: 58, stockKg: 8, available: true, accent: "#8d7657" },
  { id: "chikoo", name: "Chikoo", hindi: "Chikoo", price: 76, stockKg: 6, available: true, accent: "#a27452" },
  { id: "pear", name: "Pear", hindi: "Nashpati", price: 120, stockKg: 5, available: true, accent: "#a7b85c" },
  { id: "kiwi", name: "Kiwi", hindi: "Kiwi", price: 180, stockKg: 4, available: true, accent: "#7f8d42" },
];

const produceCatalog: CatalogItem[] = inventoryTemplates.map(({ price, stockKg, available, ...item }) => item);
const catalogById = new Map(produceCatalog.map((item) => [item.id, item]));
const inventoryTemplateById = new Map(inventoryTemplates.map((item) => [item.id, item]));
const inventoryKey = (vendorId: string, itemId: string) => `${vendorId}:${itemId}`;
const roundKg = (value: number) => Math.max(0, Math.round(value / STEP) * STEP);
const roundPrice = (value: number) => Math.max(0, Math.round(value));

const initialVendors: Vendor[] = [];

const initialCustomers: Customer[] = [];

const getCustomerPhoneByName = (name: string, customers: Customer[] = initialCustomers) =>
  customers.find((customer) => customer.name === name)?.phone ?? "";

const initialOrders: Order[] = [];

const initialAuditEvents: AuditEvent[] = initialOrders.map((order) => ({
  id: `audit-${order.id.toLowerCase()}-created`,
  type: "order-created",
  entityType: "order",
  entityId: order.id,
  actor: order.customer,
  summary: `${order.id} created for ₹${Math.round(order.total)} with ${order.paymentStatus} UPI`,
  createdAt: order.createdAt,
}));

const initialNotifications: AppNotification[] = initialOrders
  .filter((order) => order.status === "new")
  .map((order) => ({
    id: `notification-${order.id.toLowerCase()}-vendor`,
    audience: "vendor",
    recipientId: order.vendorId,
    title: "New order",
    body: `${order.customer} chose ${formatPaymentMethod(order.paymentMethod)} for ₹${Math.round(order.total)}.`,
    entityId: order.id,
    read: false,
    createdAt: order.createdAt,
  }));

const initialPayments: PaymentRecord[] = initialOrders.map((order) => ({
  id: `payment-${order.id.toLowerCase()}`,
  orderId: order.id,
  vendorId: order.vendorId,
  customerName: order.customer,
  method: order.paymentMethod,
  status: order.paymentStatus,
  amount: order.total,
  reference: order.paymentRef,
  createdAt: order.createdAt,
  collectedAt: order.paymentStatus === "paid" ? order.createdAt : undefined,
}));

const initialReviews: Review[] = [];

const initialIssueEvents: IssueEvent[] = initialAuditEvents
  .filter((event) => event.type === "error" || event.summary.toLowerCase().includes("failed"))
  .map((event) => ({
    id: `issue-${event.id}`,
    severity: event.type === "error" ? "critical" : "warning",
    status: "open",
    source: event.type,
    entityId: event.entityId,
    title: event.summary,
    detail: `${event.actor} • ${event.entityId}`,
    notifiedChannels: ["push"],
    createdAt: event.createdAt,
  }));

type AppDatabase = CartSellerDatabase<Customer, Vendor, Order, Review, AuditEvent, AppNotification>;
type PersistedAppDatabase = AppDatabase & {
  inventory?: Record<string, VendorInventoryItem>;
  vendorItemIds?: Record<string, string[]>;
};

type CloudSyncStatus = "disabled" | "waiting-for-auth" | "loading" | "synced" | "saving" | "error";

const createSeedDatabase = (): PersistedAppDatabase => ({
  schemaVersion: 1,
  customers: initialCustomers,
  vendors: initialVendors,
  orders: initialOrders,
  reviews: initialReviews,
  payments: initialPayments,
  issueEvents: initialIssueEvents,
  auditEvents: initialAuditEvents,
  notifications: initialNotifications,
  notificationSettings: defaultNotificationSettings,
});

const complianceChecklist: ComplianceChecklistItem[] = [
  {
    area: "Privacy notice",
    status: "Ready",
    summary: "Disclose phone number, delivery location, order history, UPI/payment status, and support audit use.",
  },
  {
    area: "UPI/payment handling",
    status: "Needs owner review",
    summary: "Store payment status and references only; do not store UPI PINs, bank credentials, or sensitive payment credentials.",
  },
  {
    area: "Retention and deletion",
    status: "Ready",
    summary: "Keep active account/order data for operations, then delete or anonymize on verified deletion request unless law requires retention.",
  },
  {
    area: "Support escalation",
    status: "Ready",
    summary: "Route payment failures, delivery disputes, privacy requests, and abuse reports through tracked support events.",
  },
];

const formatQty = (value: number) => {
  if (!value) return "0 kg";
  return `${Number.isInteger(value) ? value.toFixed(0) : value.toFixed(2).replace(/0$/, "")} kg`;
};

const formatMoney = (value: number) => `₹${Math.round(value)}`;
const isTodayLocal = (iso?: string) => {
  if (!iso) return false;
  const date = new Date(iso);
  const today = new Date();
  return (
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate()
  );
};
const normalizePhone = (phone: string) => phone.replace(/\D/g, "").slice(-10);
const slugifyId = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const formatStatus = (status: OrderStatus) => {
  const labels: Record<OrderStatus, string> = {
    new: "New",
    accepted: "Accepted",
    preparing: "Preparing",
    "out-for-delivery": "Out for delivery",
    delivered: "Delivered",
    rejected: "Rejected",
  };

  return labels[status];
};

function formatPaymentMethod(method: PaymentMethod) {
  return method === "upi-at-door" ? "UPI at doorstep" : "Cash on delivery";
}

const isIssueSignal = (event: Pick<AuditEvent, "type" | "summary">) => {
  const summary = event.summary.toLowerCase();
  return (
    event.type === "error" ||
    summary.includes("failed") ||
    summary.includes("abandoned") ||
    summary.includes("blocked") ||
    summary.includes("rejected")
  );
};

const nextOrderStep = (status: OrderStatus): { status: OrderStatus; label: string } | null => {
  if (status === "accepted") return { status: "preparing", label: "Start prep" };
  if (status === "preparing") return { status: "out-for-delivery", label: "Out now" };
  if (status === "out-for-delivery") return { status: "delivered", label: "Delivered" };
  return null;
};

const getPaymentRef = () => `UPI-${Math.floor(100000 + Math.random() * 900000)}`;
const getBrowserCoordinates = () =>
  new Promise<Coordinates>((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new Error("Location is not available on this device."));
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        resolve({
          lat: position.coords.latitude,
          lng: position.coords.longitude,
        });
      },
      (error) => reject(error),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  });
const getGpsLocationLabel = (coords: Coordinates) => {
  const nearestPreset = [...customerLocationPresets]
    .map((location) => ({ location, distanceKm: getDistanceKm(coords, location.coords) }))
    .sort((first, second) => first.distanceKm - second.distanceKm)[0];

  if (nearestPreset && nearestPreset.distanceKm <= 2) {
    return `Near ${nearestPreset.location.label}`;
  }

  return "GPS location";
};

const getVendorLocationDisplayLabel = (location: VendorCurrentLocation) => {
  if (location.source !== "gps") return location.areaLabel;
  if (location.areaLabel.startsWith("Near ")) return location.areaLabel;
  return "GPS location";
};

const getVendorAddressLabel = (address: VendorAddressInput) =>
  [address.addressLine1, address.addressLine2, address.pinCode, address.state]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(", ");

const getKnownAddressCoordinates = (address: VendorAddressInput) => {
  const normalizedAddress = getVendorAddressLabel(address).toLowerCase();
  const matchedPreset = customerLocationPresets.find((location) =>
    [location.id, location.label, location.address].some((value) =>
      normalizedAddress.includes(value.toLowerCase())
    )
  );

  return matchedPreset?.coords ?? null;
};

const getKnownAddressCoordinatesFromLabel = (addressLabel: string) => {
  const normalizedAddress = addressLabel.toLowerCase();
  const matchedPreset = customerLocationPresets.find((location) =>
    [location.id, location.label, location.address].some((value) =>
      normalizedAddress.includes(value.toLowerCase())
    )
  );

  return matchedPreset?.coords ?? null;
};

const runGeocodeRequest = async <Result,>(requestUrl: string) => {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(requestUrl, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error("Address lookup failed.");
    return (await response.json()) as Result;
  } finally {
    window.clearTimeout(timeoutId);
  }
};

const geocodeWithCloudFunction = async (addressLabel: string) => {
  if (!isFirebaseAuthConfigured) return null;

  try {
    const [{ getFunctions, httpsCallable }, app] = await Promise.all([
      getFirebaseFunctionsModule(),
      getFirebaseApp(),
    ]);
    const geocodeAddress = httpsCallable<{ address: string }, CloudGeocodeResponse>(
      getFunctions(app),
      "geocodeAddress"
    );
    const result = await geocodeAddress({ address: addressLabel });
    const coords = {
      lat: Number(result.data.coords?.lat),
      lng: Number(result.data.coords?.lng),
    };
    if (!Number.isFinite(coords.lat) || !Number.isFinite(coords.lng)) return null;

    trackEvent("address_geocoded", {
      provider: "google_cloud_function",
      location_type: result.data.locationType || "",
      partial_match: Boolean(result.data.partialMatch),
    });
    return createVendorCurrentLocation(result.data.areaLabel || addressLabel, coords, "manual");
  } catch (error) {
    trackError("cloud_geocode_failed", error);
    return null;
  }
};

const geocodeWithGoogleMaps = async (addressLabel: string) => {
  if (!googleMapsApiKey) return null;

  const params = new URLSearchParams({
    address: addressLabel,
    components: "country:IN",
    key: googleMapsApiKey,
  });
  const data = await runGeocodeRequest<GoogleGeocodeResponse>(
    `https://maps.googleapis.com/maps/api/geocode/json?${params.toString()}`
  );

  if (data.status === "ZERO_RESULTS") return null;
  if (data.status && data.status !== "OK") {
    throw new Error(data.error_message || `Google Maps address lookup failed (${data.status}).`);
  }

  const result = data.results?.[0];
  const coords = {
    lat: Number(result?.geometry?.location?.lat),
    lng: Number(result?.geometry?.location?.lng),
  };
  if (!Number.isFinite(coords.lat) || !Number.isFinite(coords.lng)) return null;

  return createVendorCurrentLocation(result?.formatted_address || addressLabel, coords, "manual");
};

const geocodeWithOpenStreetMap = async (addressLabel: string) => {
  const params = new URLSearchParams({
    countrycodes: "in",
    format: "jsonv2",
    limit: "1",
    q: addressLabel,
  });
  const results = await runGeocodeRequest<Array<{ lat?: string; lon?: string }>>(
    `https://nominatim.openstreetmap.org/search?${params.toString()}`
  );
  const firstResult = results[0];
  const coords = {
    lat: Number(firstResult?.lat),
    lng: Number(firstResult?.lon),
  };
  if (!Number.isFinite(coords.lat) || !Number.isFinite(coords.lng)) return null;

  return createVendorCurrentLocation(addressLabel, coords, "manual");
};

const geocodeAddressLabel = async (addressLabel: string, knownCoords: Coordinates | null) => {
  if (typeof fetch === "undefined") {
    throw new Error("Address lookup is not available in this browser.");
  }

  const cloudLocation = await geocodeWithCloudFunction(addressLabel);
  if (cloudLocation) return cloudLocation;

  const googleLocation = await geocodeWithGoogleMaps(addressLabel);
  if (googleLocation) return googleLocation;

  if (knownCoords) {
    return createVendorCurrentLocation(addressLabel, knownCoords, "manual");
  }

  const openStreetMapLocation = await geocodeWithOpenStreetMap(addressLabel);
  if (openStreetMapLocation) return openStreetMapLocation;

  throw new Error("We could not find this address. Add shop number, landmark, area, PIN code, or try GPS.");
};

const geocodeVendorAddress = async (address: VendorAddressInput) =>
  geocodeAddressLabel(getVendorAddressLabel(address), getKnownAddressCoordinates(address));

const geocodeCustomerAddress = async (addressLabel: string) =>
  geocodeAddressLabel(addressLabel, getKnownAddressCoordinatesFromLabel(addressLabel));

const getCloudDeliveryDistances = async (
  customerCoords: Coordinates,
  vendors: Array<Pick<Vendor, "id" | "coords">>
) => {
  if (!isFirebaseAuthConfigured || vendors.length === 0) return {};

  const [{ getFunctions, httpsCallable }, app] = await Promise.all([
    getFirebaseFunctionsModule(),
    getFirebaseApp(),
  ]);
  const getDeliveryDistances = httpsCallable<
    { customerCoords: Coordinates; vendors: Array<Pick<Vendor, "id" | "coords">> },
    CloudDeliveryDistanceResponse
  >(getFunctions(app), "getDeliveryDistances");
  const result = await getDeliveryDistances({
    customerCoords,
    vendors: vendors.slice(0, 25),
  });

  return result.data.distances ?? {};
};

const getCustomerLocationFromProfile = (customer: Customer): CustomerLocation => ({
  id: customer.id,
  label: customer.area || customer.addressLine2 || "Saved location",
  address: customer.address,
  coords: customer.coords,
  source: "saved",
});

const createInventoryRecord = (
  vendorId: string,
  itemId: string,
  stockKg: number,
  price: number,
  available = true
): VendorInventoryItem => {
  const changedAt = nowIso();
  const nextStockKg = roundKg(stockKg);
  const nextPrice = roundPrice(price);

  return {
    vendorId,
    itemId,
    stockKg: nextStockKg,
    price: nextPrice,
    available,
    stockHistory: [{ value: nextStockKg, changedAt }],
    priceHistory: [{ value: nextPrice, changedAt }],
    availabilityHistory: [{ value: available, changedAt }],
    createdAt: changedAt,
    updatedAt: changedAt,
  };
};
const createVendorItemIds = (vendors: Vendor[]) =>
  Object.fromEntries(vendors.map((vendor) => [vendor.id, vendor.itemIds]));

const createInventoryForVendors = (
  vendors: Vendor[],
  storedInventory: Record<string, VendorInventoryItem> = {}
) =>
  Object.fromEntries(
    vendors.flatMap((vendor) =>
      vendor.itemIds.map((itemId) => {
        const template = inventoryTemplateById.get(itemId);
        const price = template?.price ?? 0;
        const stockKg = template?.stockKg ?? 0;
        const available = template?.available ?? true;
        const key = inventoryKey(vendor.id, itemId);

        return [
          key,
          storedInventory[key] ?? createInventoryRecord(vendor.id, itemId, stockKg, price, available),
        ];
      })
    )
  ) as Record<string, VendorInventoryItem>;

const readInitialParam = (key: string) => {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get(key);
};

const getInitialRole = (): ActiveRole => {
  const role = readInitialParam("role");
  if (role === "vendor" || role === "customer" || role === "support") return role;
  return null;
};

const getInitialVendorId = () => readInitialParam("vendor") ?? "";

type StoredAppSession = {
  version: 1;
  role: Role;
  phone: string;
  customerId?: string;
  vendorId?: string;
  expiresAt: number;
  updatedAt: string;
};

const readStoredAppSession = (): StoredAppSession | null => {
  if (typeof window === "undefined" || !window.localStorage) return null;
  try {
    const stored = window.localStorage.getItem(APP_SESSION_KEY);
    if (!stored) return null;
    const parsed = JSON.parse(stored) as Partial<StoredAppSession>;
    if (parsed.version !== 1 || !parsed.role || !parsed.expiresAt || parsed.expiresAt <= Date.now()) {
      window.localStorage.removeItem(APP_SESSION_KEY);
      return null;
    }
    if (parsed.role !== "customer" && parsed.role !== "vendor") return null;
    return parsed as StoredAppSession;
  } catch {
    window.localStorage.removeItem(APP_SESSION_KEY);
    return null;
  }
};

const saveStoredAppSession = (session: Pick<StoredAppSession, "role" | "phone" | "customerId" | "vendorId">) => {
  if (typeof window === "undefined" || !window.localStorage) return;
  const nextSession: StoredAppSession = {
    ...session,
    version: 1,
    phone: normalizePhone(session.phone),
    expiresAt: Date.now() + APP_SESSION_DURATION_MS,
    updatedAt: nowIso(),
  };
  window.localStorage.setItem(APP_SESSION_KEY, JSON.stringify(nextSession));
};

const clearStoredAppSession = () => {
  if (typeof window === "undefined" || !window.localStorage) return;
  window.localStorage.removeItem(APP_SESSION_KEY);
};

const createInitialAppSession = (database: PersistedAppDatabase) => {
  const requestedRole = getInitialRole();
  const requestedVendorId = getInitialVendorId();
  const storedSession = readStoredAppSession();

  if (storedSession && (!requestedRole || requestedRole === storedSession.role)) {
    if (storedSession.role === "customer") {
      const customer = database.customers.find(
        (candidate) =>
          candidate.id === storedSession.customerId ||
          candidate.phone === normalizePhone(storedSession.phone)
      );
      if (customer) {
        return {
          role: "customer" as ActiveRole,
          customer,
          vendorId: null,
          selectedVendorId: requestedVendorId,
        };
      }
    }

    if (storedSession.role === "vendor") {
      const vendor = database.vendors.find(
        (candidate) =>
          candidate.id === storedSession.vendorId ||
          candidate.phone === normalizePhone(storedSession.phone)
      );
      if (vendor) {
        return {
          role: "vendor" as ActiveRole,
          customer: null,
          vendorId: vendor.id,
          selectedVendorId: vendor.id,
        };
      }
    }

    clearStoredAppSession();
  }

  return {
    role: requestedRole,
    customer: null,
    vendorId: requestedRole === "vendor" ? requestedVendorId : null,
    selectedVendorId: requestedVendorId,
  };
};

const DEMO_VENDOR_IDS = new Set(["raju", "meena", "sunil"]);
const DEMO_CUSTOMER_IDS = new Set(["anita", "rahul"]);
const DEMO_ORDER_IDS = new Set(["ORD-204", "ORD-205", "PAST-118", "PAST-109"]);
const DEMO_TEXT = ["raju", "meena", "sunil", "anita", "rahul", "fresh cart", "fruit cart"];

const isDemoText = (...values: unknown[]) =>
  values.some((value) => {
    if (typeof value !== "string") return false;
    const normalized = value.toLowerCase();
    return DEMO_TEXT.some((demoValue) => normalized.includes(demoValue));
  });

const sanitizeProductionDatabase = (database: PersistedAppDatabase): PersistedAppDatabase => {
  const demoVendorIds = new Set(database.vendors.filter((vendor) => DEMO_VENDOR_IDS.has(vendor.id) || isDemoText(vendor.name)).map((vendor) => vendor.id));
  const demoCustomerIds = new Set(
    database.customers
      .filter((customer) => DEMO_CUSTOMER_IDS.has(customer.id) || isDemoText(customer.name))
      .map((customer) => customer.id)
  );
  const demoOrderIds = new Set(
    database.orders
      .filter(
        (order) =>
          DEMO_ORDER_IDS.has(order.id) ||
          demoVendorIds.has(order.vendorId) ||
          isDemoText(order.customer, order.customerPhone, order.id)
      )
      .map((order) => order.id)
  );

  const isDemoEvent = (event: AuditEvent | AppNotification | IssueEvent) =>
    isDemoText(
      "actor" in event ? event.actor : "",
      "summary" in event ? event.summary : "",
      "title" in event ? event.title : "",
      "body" in event ? event.body : "",
      "detail" in event ? event.detail : "",
      event.entityId,
      "recipientId" in event ? event.recipientId : ""
    ) ||
    demoOrderIds.has(event.entityId) ||
    demoVendorIds.has(event.entityId) ||
    demoCustomerIds.has(event.entityId);

  return {
    ...database,
    customers: database.customers.filter((customer) => !demoCustomerIds.has(customer.id)),
    vendors: database.vendors.filter((vendor) => !demoVendorIds.has(vendor.id)),
    orders: database.orders.filter((order) => !demoOrderIds.has(order.id) && !demoVendorIds.has(order.vendorId)),
    reviews: database.reviews.filter(
      (review) =>
        !demoVendorIds.has(review.vendorId) &&
        !demoCustomerIds.has(review.customerId) &&
        !demoOrderIds.has(review.orderId) &&
        !isDemoText(review.customerName)
    ),
    payments: database.payments.filter(
      (payment) =>
        !demoOrderIds.has(payment.orderId) &&
        !demoVendorIds.has(payment.vendorId) &&
        !isDemoText(payment.customerName)
    ),
    issueEvents: database.issueEvents.filter((event) => !isDemoEvent(event)),
    auditEvents: database.auditEvents.filter((event) => !isDemoEvent(event)),
    notifications: database.notifications.filter((notification) => !isDemoEvent(notification)),
    notificationSettings: database.notificationSettings.map((setting) => {
      const defaultSetting =
        defaultNotificationSettings.find((candidate) => candidate.channel === setting.channel) ?? setting;
      const looksLikeDemoDestination =
        isDemoText(setting.destination) ||
        setting.destination.toLowerCase().includes("gullycart.in") ||
        setting.destination.toLowerCase().includes("owner whatsapp");

      return looksLikeDemoDestination ? defaultSetting : setting;
    }),
    vendorItemIds: Object.fromEntries(
      Object.entries(database.vendorItemIds ?? {}).filter(([vendorId]) => !demoVendorIds.has(vendorId))
    ),
    inventory: Object.fromEntries(
      Object.entries(database.inventory ?? {}).filter(([key]) => !demoVendorIds.has(key.split(":")[0]))
    ),
  };
};

const readAdminUnlocked = () => {
  if (typeof window === "undefined") return false;
  return readInitialParam("admin") === ADMIN_ACCESS_CODE;
};

const formatNotificationChannel = (channel: NotificationChannel) => {
  if (channel === "email") return "Email";
  if (channel === "whatsapp") return "WhatsApp";
  return "Push";
};

const formatIndianPhone = (phone: string) => `+91 ${normalizePhone(phone)}`;

const getE164IndianPhone = (phone: string) => `+91${normalizePhone(phone)}`;

const formatAuthError = (error: unknown) => {
  const firebaseCode =
    typeof error === "object" && error && "code" in error ? String((error as { code?: unknown }).code ?? "") : "";
  const message = error instanceof Error ? error.message : String(error);
  const detail = firebaseCode || message;
  const diagnostics = getFirebaseAuthDiagnostics();
  const suffix = ` (${diagnostics.currentOrigin} -> ${diagnostics.projectId})`;
  if (firebaseCode.includes("auth/unauthorized-domain")) {
    return `Firebase rejected this app/domain. Add ${diagnostics.currentHostname || "this host"} in Firebase Auth authorized domains, then reload.${suffix}`;
  }
  if (firebaseCode.includes("auth/invalid-app-credential")) {
    return `Firebase rejected the reCAPTCHA app credential. Turn off Brave Shields/ad blockers for this site, confirm ${diagnostics.currentHostname || "this host"} is authorized in Firebase Auth, then reload.${suffix}`;
  }
  if (firebaseCode.includes("auth/app-not-authorized") || firebaseCode.includes("auth/api-key-not-valid")) {
    return `Firebase config does not match this project. Recheck the Web app config in \`.env.local\`.${suffix}`;
  }
  if (firebaseCode.includes("auth/network-request-failed")) {
    return "Firebase could not connect. Check internet, Brave Shields/ad blockers, then reload.";
  }
  if (firebaseCode.includes("auth/captcha-check-failed")) {
    return "reCAPTCHA failed. Turn off Brave Shields/ad blockers for this site, reload, and try again.";
  }
  if (firebaseCode.includes("auth/quota-exceeded")) {
    return "Firebase SMS quota is exhausted. Add billing or wait for the daily quota to reset.";
  }
  if (firebaseCode.includes("auth/operation-not-allowed")) {
    return "Phone sign-in is not enabled in Firebase Authentication.";
  }
  if (firebaseCode.includes("auth/missing-app-credential")) {
    return "Firebase reCAPTCHA did not load. Reload the page and try again.";
  }
  if (message.includes("auth/too-many-requests")) return "Too many OTP attempts. Try again later.";
  if (message.includes("auth/invalid-phone-number")) return "Enter a valid Indian phone number.";
  if (message.includes("auth/invalid-verification-code")) return "OTP does not match.";
  if (message.includes("auth/code-expired")) return "OTP expired. Resend OTP.";
  if (message.includes("not configured")) {
    return "Firebase OTP is not configured yet. Add Firebase env vars and restart the app.";
  }
  return `OTP request failed: ${detail}${suffix}`;
};

function App() {
  const [database] = useState<PersistedAppDatabase>(() =>
    sanitizeProductionDatabase(loadCartSellerDatabase(createSeedDatabase()))
  );
  const hasHydratedCloudDatabase = useRef(false);
  const [initialAppSession] = useState(() => createInitialAppSession(database));
  const [role, setRole] = useState<ActiveRole>(initialAppSession.role);
  const [customerProfiles, setCustomerProfiles] = useState<Customer[]>(database.customers);
  const [customerSession, setCustomerSession] = useState<Customer | null>(initialAppSession.customer);
  const [customerLocation, setCustomerLocation] = useState<CustomerLocation>(
    initialAppSession.customer ? getCustomerLocationFromProfile(initialAppSession.customer) : customerLocationPresets[0]
  );
  const [customerScreen, setCustomerScreen] = useState<CustomerScreen>("browse");
  const [selectedVendorId, setSelectedVendorId] = useState(initialAppSession.selectedVendorId);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [orders, setOrders] = useState<Order[]>(database.orders);
  const [reviews, setReviews] = useState<Review[]>(database.reviews);
  const [payments, setPayments] = useState<PaymentRecord[]>(database.payments);
  const [issueEvents, setIssueEvents] = useState<IssueEvent[]>(database.issueEvents);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>(database.auditEvents);
  const [notifications, setNotifications] = useState<AppNotification[]>(database.notifications);
  const [notificationSettings, setNotificationSettings] = useState<NotificationChannelSetting[]>(
    database.notificationSettings
  );
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [adminUnlocked, setAdminUnlocked] = useState(readAdminUnlocked);
  const [vendorProfiles, setVendorProfiles] = useState<Vendor[]>(database.vendors);
  const [vendorSessionId, setVendorSessionId] = useState<string | null>(initialAppSession.vendorId);
  const [vendorItemIds, setVendorItemIds] =
    useState<Record<string, string[]>>(() => ({
      ...createVendorItemIds(database.vendors),
      ...(database.vendorItemIds ?? {}),
    }));
  const [inventory, setInventory] = useState<Record<string, VendorInventoryItem>>(() =>
    createInventoryForVendors(database.vendors, database.inventory)
  );
  const [cloudSyncStatus, setCloudSyncStatus] = useState<CloudSyncStatus>(
    isCloudDatabaseConfigured ? "waiting-for-auth" : "disabled"
  );
  const [firebaseUid, setFirebaseUid] = useState<string | null>(null);
  const [routeDistancesByVendor, setRouteDistancesByVendor] = useState<Record<string, CloudDeliveryDistance>>({});

  const getCurrentDatabaseSnapshot = (): PersistedAppDatabase => ({
    schemaVersion: 1,
    customers: customerProfiles,
    vendors: vendorProfiles,
    orders,
    reviews,
    payments,
    issueEvents,
    auditEvents,
    notifications,
    notificationSettings,
    vendorItemIds,
    inventory,
  });

  useEffect(() => {
    initAnalytics();
    initErrorTracking();
    trackEvent("app_opened", { role: role ?? "choice" });
  }, [role]);

  useEffect(() => {
    if (!isCloudDatabaseConfigured) return;
    const unsubscribe = subscribeFirebaseAuthState((user) => {
      setFirebaseUid(user?.uid ?? null);
      if (!user && !hasHydratedCloudDatabase.current) {
        setCloudSyncStatus("waiting-for-auth");
      }
    });

    return unsubscribe;
  }, []);

  const appendAuditEvent = (event: Omit<AuditEvent, "id" | "createdAt">) => {
    setAuditEvents((current) => {
      const nextEvent = {
        ...event,
        id: `audit-${current.length + 1}-${Date.now()}`,
        createdAt: nowIso(),
      };
      console.info("[Gully Cart audit]", nextEvent);
      void recordCloudAuditEvent(nextEvent).catch((error) => {
        trackError("cloud_audit_write_failed", error, { event_type: event.type, entity_type: event.entityType });
      });
      trackEvent(`audit_${event.type.replace(/-/g, "_")}`, {
        entity_type: event.entityType,
        entity_id: event.entityId,
      });
      if (isIssueSignal(nextEvent)) {
        const enabledChannels = notificationSettings
          .filter((setting) => setting.enabled)
          .map((setting) => setting.channel);
        const issueEvent: IssueEvent = {
          id: `issue-${nextEvent.id}`,
          severity: event.type === "error" ? "critical" : "warning",
          status: "open",
          source: event.type,
          entityId: event.entityId,
          title: event.summary,
          detail: `${event.actor} • ${event.entityType}`,
          notifiedChannels: enabledChannels,
          createdAt: nextEvent.createdAt,
        };
        setIssueEvents((issues) => [issueEvent, ...issues]);
        setNotifications((notifications) => [
          {
            id: `notification-admin-${Date.now()}`,
            audience: "support",
            recipientId: "admin",
            title: `${issueEvent.severity === "critical" ? "Critical" : "Issue"} alert`,
            body: issueEvent.title,
            entityId: issueEvent.id,
            read: false,
            createdAt: issueEvent.createdAt,
          },
          ...notifications,
        ]);
      }
      return [nextEvent, ...current];
    });
  };

  const pushNotification = (event: Omit<AppNotification, "id" | "read" | "createdAt">) => {
    const nextNotification: AppNotification = {
      ...event,
      id: `notification-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      read: false,
      createdAt: nowIso(),
    };
    setNotifications((current) => [nextNotification, ...current]);

    if (typeof window !== "undefined" && "Notification" in window) {
      const showBrowserNotification = () =>
        new Notification(nextNotification.title, { body: nextNotification.body });
      if (Notification.permission === "granted") {
        showBrowserNotification();
      } else if (Notification.permission === "default") {
        Notification.requestPermission().then((permission) => {
          if (permission === "granted") showBrowserNotification();
        });
      }
    }
  };

  useEffect(() => {
    let cancelled = false;
    if (!isCloudDatabaseConfigured) {
      hasHydratedCloudDatabase.current = true;
      return;
    }
    if (!firebaseUid || hasHydratedCloudDatabase.current) {
      if (!firebaseUid) setCloudSyncStatus("waiting-for-auth");
      return;
    }

    setCloudSyncStatus("loading");
    loadProductionSnapshot(createSeedDatabase(), sanitizeProductionDatabase)
      .then(async (cloudDatabase) => {
        if (cancelled) return;
        if (cloudDatabase) {
          setCustomerProfiles(cloudDatabase.customers);
          setVendorProfiles(cloudDatabase.vendors);
          setOrders(cloudDatabase.orders);
          setReviews(cloudDatabase.reviews);
          setPayments(cloudDatabase.payments);
          setIssueEvents(cloudDatabase.issueEvents);
          setAuditEvents(cloudDatabase.auditEvents);
          setNotifications(cloudDatabase.notifications);
          setNotificationSettings(cloudDatabase.notificationSettings);
          setVendorItemIds({
            ...createVendorItemIds(cloudDatabase.vendors),
            ...(cloudDatabase.vendorItemIds ?? {}),
          });
          setInventory(createInventoryForVendors(cloudDatabase.vendors, cloudDatabase.inventory));
        } else {
          await saveProductionSnapshot(getCurrentDatabaseSnapshot());
        }
        hasHydratedCloudDatabase.current = true;
        setCloudSyncStatus("synced");
        void recordCloudClientLog("info", "cloud_database", cloudDatabase ? "Loaded production snapshot" : "Production snapshot not found; starting clean");
      })
      .catch((error) => {
        if (cancelled) return;
        hasHydratedCloudDatabase.current = true;
        setCloudSyncStatus("error");
        trackError("cloud_database_load_failed", error);
        void recordCloudClientLog("error", "cloud_database_load_failed", error instanceof Error ? error.message : String(error));
      });

    return () => {
      cancelled = true;
    };
  }, [firebaseUid]);

  useEffect(() => {
    const nextDatabase: PersistedAppDatabase = {
      schemaVersion: 1,
      customers: customerProfiles,
      vendors: vendorProfiles,
      orders,
      reviews,
      payments,
      issueEvents,
      auditEvents,
      notifications,
      notificationSettings,
      vendorItemIds,
      inventory,
    };
    saveCartSellerDatabase(nextDatabase);
    if (!isCloudDatabaseConfigured || !firebaseUid || !hasHydratedCloudDatabase.current) return;

    setCloudSyncStatus("saving");
    const syncTimer = window.setTimeout(() => {
      saveProductionSnapshot(nextDatabase)
        .then(() => setCloudSyncStatus("synced"))
        .catch((error) => {
          setCloudSyncStatus("error");
          trackError("cloud_database_save_failed", error);
          void recordCloudClientLog("error", "cloud_database_save_failed", error instanceof Error ? error.message : String(error));
        });
    }, 650);

    return () => window.clearTimeout(syncTimer);
  }, [
    auditEvents,
    customerProfiles,
    inventory,
    issueEvents,
    notificationSettings,
    notifications,
    orders,
    payments,
    reviews,
    vendorItemIds,
    vendorProfiles,
    firebaseUid,
  ]);

  const currentNotifications = notifications.filter((notification) => {
    if (role === "vendor" && vendorSessionId) {
      return notification.audience === "vendor" && notification.recipientId === vendorSessionId;
    }
    if (role === "customer" && customerSession) {
      return notification.audience === "customer" && notification.recipientId === customerSession.name;
    }
    if (role === "support" && adminUnlocked) {
      return notification.audience === "support";
    }
    return false;
  });

  const unreadNotificationCount = currentNotifications.filter((notification) => !notification.read).length;
  const normalizedVendorProfiles = useMemo(
    () =>
      vendorProfiles.map((vendor) => {
        const currentLocation =
          vendor.currentLocation ??
          createVendorCurrentLocation(vendor.area, vendor.coords, "manual", vendor.onboardedAt);

        return {
          ...vendor,
          currentLocation,
          area: currentLocation.areaLabel,
          coords: currentLocation.coords,
        };
      }),
    [vendorProfiles]
  );

  const markCurrentNotificationsRead = () => {
    if (!currentNotifications.length) return;
    const visibleIds = new Set(currentNotifications.map((notification) => notification.id));
    setNotifications((current) =>
      current.map((notification) =>
        visibleIds.has(notification.id) ? { ...notification, read: true } : notification
      )
    );
  };

  const liveVendors = useMemo(
    () =>
      normalizedVendorProfiles.map((vendor) => {
        const vendorReviews = reviews.filter((review) => review.vendorId === vendor.id);
        const reviewRating =
          vendorReviews.length > 0
            ? vendorReviews.reduce((sum, review) => sum + review.rating, 0) / vendorReviews.length
            : vendor.rating;

        return {
          ...vendor,
          deliveryFee: DELIVERY_FEE,
          distanceKm: getDistanceKm(customerLocation.coords, vendor.coords),
          rating: Number(reviewRating.toFixed(1)),
          reviewCount: vendorReviews.length || vendor.reviewCount,
          items: (vendorItemIds[vendor.id] ?? vendor.itemIds)
            .map((itemId) => catalogById.get(itemId))
            .filter((item): item is CatalogItem => Boolean(item))
            .map((item) => {
              const inventoryItem = inventory[inventoryKey(vendor.id, item.id)];
              const template = inventoryTemplateById.get(item.id);
              const fallbackInventory: VendorInventoryItem = {
                vendorId: vendor.id,
                itemId: item.id,
                price: template?.price ?? 0,
                stockKg: 0,
                available: template?.available ?? true,
                priceHistory: [],
                stockHistory: [],
                availabilityHistory: [],
                createdAt: nowIso(),
                updatedAt: nowIso(),
              };

              return { ...item, ...(inventoryItem ?? fallbackInventory) };
            }),
        };
      }),
    [customerLocation, inventory, normalizedVendorProfiles, reviews, vendorItemIds]
  );

  const startRole = (nextRole: Role) => {
    setRole(nextRole);
    setQuantities({});
    setCustomerScreen("browse");
    if (nextRole === "customer") {
      setVendorSessionId(null);
    } else {
      setCustomerSession(null);
    }
  };

  const resetSession = () => {
    clearStoredAppSession();
    setRole(null);
    setCustomerSession(null);
    setVendorSessionId(null);
    setQuantities({});
    setCustomerScreen("browse");
  };

  const loginCustomer = (customer: Customer) => {
    setRole("customer");
    setCustomerSession(customer);
    setCustomerLocation(getCustomerLocationFromProfile(customer));
    saveStoredAppSession({ role: "customer", phone: customer.phone, customerId: customer.id });
  };

  const loginVendor = (vendorId: string) => {
    const vendor = vendorProfiles.find((candidate) => candidate.id === vendorId);
    setRole("vendor");
    setSelectedVendorId(vendorId);
    setVendorSessionId(vendorId);
    if (vendor) {
      saveStoredAppSession({ role: "vendor", phone: vendor.phone, vendorId: vendor.id });
    }
  };

  const localNearbyVendors = useMemo(
    () =>
      liveVendors.filter(
        (vendor) =>
          vendor.distanceKm <= vendor.serviceRadiusKm
      ),
    [liveVendors]
  );

  useEffect(() => {
    let active = true;
    if (role !== "customer" || !firebaseUid || !localNearbyVendors.length) {
      setRouteDistancesByVendor({});
      return () => {
        active = false;
      };
    }

    getCloudDeliveryDistances(
      customerLocation.coords,
      localNearbyVendors.map((vendor) => ({ id: vendor.id, coords: vendor.coords }))
    )
      .then((distances) => {
        if (!active) return;
        setRouteDistancesByVendor(distances);
        trackEvent("delivery_distance_checked", {
          vendor_count: localNearbyVendors.length,
          resolved_count: Object.keys(distances).length,
        });
      })
      .catch((error) => {
        if (!active) return;
        setRouteDistancesByVendor({});
        trackError("delivery_distance_check_failed", error, {
          vendor_count: localNearbyVendors.length,
        });
      });

    return () => {
      active = false;
    };
  }, [customerLocation.coords, firebaseUid, localNearbyVendors, role]);

  const nearbyVendors = useMemo(
    () =>
      localNearbyVendors
        .filter((vendor) => {
          const routeDistanceKm = routeDistancesByVendor[vendor.id]?.distanceKm;
          return routeDistanceKm === undefined || routeDistanceKm <= vendor.serviceRadiusKm;
        })
        .map((vendor) => {
          const routeDistanceKm = routeDistancesByVendor[vendor.id]?.distanceKm;
          return routeDistanceKm === undefined ? vendor : { ...vendor, distanceKm: routeDistanceKm };
        }),
    [localNearbyVendors, routeDistancesByVendor]
  );

  const selectedVendor =
    (role === "vendor"
      ? liveVendors.find((vendor) => vendor.id === selectedVendorId)
      : nearbyVendors.find((vendor) => vendor.id === selectedVendorId)) ??
    nearbyVendors[0] ??
    liveVendors[0] ??
    null;

  const selectedVendorItemIds = selectedVendor ? vendorItemIds[selectedVendor.id] ?? selectedVendor.itemIds : [];

  const getCartLinesForVendor = (vendor: LiveVendor) =>
    vendor.items
      .map((item) => ({ item, qty: quantities[item.id] ?? 0 }))
      .filter((line) => line.qty > 0);

  const updateQty = (item: LiveItem, delta: number) => {
    setQuantities((current) => {
      const next = Math.max(0, Math.min(MAX_CUSTOMER_ITEM_QTY_KG, roundKg((current[item.id] ?? 0) + delta)));
      return { ...current, [item.id]: next };
    });
  };

  const placeOrder = (paymentMethod: PaymentMethod, orderVendor?: LiveVendor) => {
    if (!orderVendor) return null;
    const orderCartLines = getCartLinesForVendor(orderVendor);
    const orderSubtotal = orderCartLines.reduce((sum, line) => sum + line.qty * line.item.price, 0);
    const orderTotal = orderSubtotal + DELIVERY_FEE;

    if (!orderVendor.open) {
      pushNotification({
        audience: "customer",
        recipientId: customerSession?.name ?? "You",
        title: "Vendor paused",
        body: `${orderVendor.name} is not taking orders right now.`,
        entityId: orderVendor.id,
      });
      appendAuditEvent({
        type: "order-state",
        entityType: "vendor",
        entityId: orderVendor.id,
        actor: customerSession?.name ?? "Customer",
        summary: `${orderVendor.name} blocked checkout while paused`,
      });
      return null;
    }
    if (!orderCartLines.length || orderTotal < MIN_ORDER_TOTAL) return null;
    const paymentRef = paymentMethod === "upi-at-door" ? getPaymentRef() : `COD-${204 + orders.length}`;
    const newOrder: Order = {
      id: `ORD-${204 + orders.length}`,
      vendorId: orderVendor.id,
      customer: customerSession?.name ?? "You",
      customerPhone: customerSession?.phone ?? "",
      distanceKm: Number(orderVendor.distanceKm.toFixed(1)),
      items: orderCartLines.map(({ item, qty }) => ({
        itemId: item.id,
        name: item.name,
        hindi: item.hindi,
        qty,
        price: item.price,
        lineTotal: qty * item.price,
      })),
      subtotal: orderSubtotal,
      deliveryFee: DELIVERY_FEE,
      total: orderTotal,
      status: "new",
      vendorAcceptanceState: "awaiting-vendor",
      paymentStatus: "pending",
      paymentMethod,
      paymentRef,
      note: `${formatPaymentMethod(paymentMethod)} • ${customerSession?.locationNote || "Customer app order"}`,
      createdAt: nowIso(),
    };
    setOrders((current) => [newOrder, ...current]);
    setPayments((current) => [
      {
        id: `payment-${newOrder.id.toLowerCase()}`,
        orderId: newOrder.id,
        vendorId: newOrder.vendorId,
        customerName: newOrder.customer,
        method: paymentMethod,
        status: "pending",
        amount: newOrder.total,
        reference: paymentRef,
        createdAt: newOrder.createdAt,
      },
      ...current,
    ]);
    appendAuditEvent({
      type: "order-created",
      entityType: "order",
      entityId: newOrder.id,
      actor: customerSession?.name ?? "Customer",
      summary: `${newOrder.id} placed for ${formatMoney(newOrder.total)} via ${orderVendor.name}`,
    });
    appendAuditEvent({
      type: "payment",
      entityType: "order",
      entityId: newOrder.id,
      actor: customerSession?.name ?? "Customer",
      summary: `${newOrder.id} selected ${formatPaymentMethod(paymentMethod)}`,
    });
    pushNotification({
      audience: "vendor",
      recipientId: orderVendor.id,
      title: "New doorstep payment order",
      body: `${newOrder.customer} chose ${formatPaymentMethod(paymentMethod)} for ${formatMoney(newOrder.total)}.`,
      entityId: newOrder.id,
    });
    trackEvent("purchase", {
      transaction_id: newOrder.id,
      order_id: newOrder.id,
      value: newOrder.total,
      currency: "INR",
      vendor_id: orderVendor.id,
      item_count: newOrder.items.length,
      payment_method: paymentMethod,
    });
    setQuantities({});
    return newOrder;
  };

  const addReview = ({
    vendorId,
    orderId,
    rating,
    text,
  }: {
    vendorId: string;
    orderId: string;
    rating: number;
    text: string;
  }) => {
    if (!customerSession || !text.trim()) return;
    const newReview: Review = {
      id: `review-${vendorId}-${customerSession.id}-${Date.now()}`,
      vendorId,
      customerId: customerSession.id,
      customerName: customerSession.name,
      orderId,
      rating: Math.min(5, Math.max(1, Math.round(rating))),
      text: text.trim(),
      createdAt: nowIso(),
    };
    setReviews((current) => [newReview, ...current]);
    appendAuditEvent({
      type: "order-state",
      entityType: "vendor",
      entityId: vendorId,
      actor: customerSession.name,
      summary: `${customerSession.name} reviewed ${vendorId} with ${newReview.rating} stars`,
    });
  };

  const updateOrder = (id: string, status: OrderStatus) => {
    const order = orders.find((candidate) => candidate.id === id);
    const actorName = selectedVendor?.name ?? "Vendor";
    setOrders((current) =>
      current.map((order) => {
        if (order.id !== id) return order;
        const changedAt = nowIso();
        const vendorAcceptanceState: VendorAcceptanceState =
          status === "accepted" || status === "preparing" || status === "out-for-delivery"
            ? "accepted"
            : status === "rejected"
              ? "rejected"
              : status === "delivered"
                ? "completed"
                : order.vendorAcceptanceState;

        return {
          ...order,
          status,
          vendorAcceptanceState,
          acceptedAt: status === "accepted" ? changedAt : order.acceptedAt,
          rejectedAt: status === "rejected" ? changedAt : order.rejectedAt,
          completedAt: status === "delivered" ? changedAt : order.completedAt,
        };
      })
    );
    if (order) {
      appendAuditEvent({
        type: "order-state",
        entityType: "order",
        entityId: id,
        actor: actorName,
        summary: `${id} moved from ${formatStatus(order.status)} to ${formatStatus(status)}`,
      });
      if (status === "accepted" || status === "delivered") {
        if (status === "delivered") {
          const collectedAt = nowIso();
          setOrders((current) =>
            current.map((candidate) =>
              candidate.id === id ? { ...candidate, paymentStatus: "paid" } : candidate
            )
          );
          setPayments((current) =>
            current.map((payment) =>
              payment.orderId === id ? { ...payment, status: "paid", collectedAt } : payment
            )
          );
          appendAuditEvent({
            type: "payment",
            entityType: "order",
            entityId: id,
            actor: actorName,
            summary: `${id} ${formatPaymentMethod(order.paymentMethod)} collected at delivery`,
          });
        }
        pushNotification({
          audience: "customer",
          recipientId: order.customer,
          title: status === "accepted" ? "Order accepted" : "Order delivered",
          body:
            status === "accepted"
              ? `${actorName} accepted ${id}.`
              : `${actorName} marked ${id} delivered to your doorstep.`,
          entityId: id,
        });
      }
    } else {
      appendAuditEvent({
        type: "error",
        entityType: "order",
        entityId: id,
        actor: actorName,
        summary: `Order transition failed: ${id} was not found`,
      });
    }
  };

  const setPriceValue = (vendorId: string, itemId: string, value: number) => {
    setInventory((current) => {
      const key = inventoryKey(vendorId, itemId);
      const template = inventoryTemplateById.get(itemId);
      const item =
        current[key] ??
        createInventoryRecord(
          vendorId,
          itemId,
          template?.stockKg ?? 0,
          template?.price ?? 0,
          template?.available ?? true
        );
      const price = roundPrice(value);
      const changedAt = nowIso();

      return {
        ...current,
        [key]: {
          ...item,
          price,
          priceHistory: [...item.priceHistory, { value: price, changedAt }],
          updatedAt: changedAt,
        },
      };
    });
    appendAuditEvent({
      type: "price",
      entityType: "inventory",
      entityId: inventoryKey(vendorId, itemId),
      actor: selectedVendor?.name ?? "Vendor",
      summary: `${itemId} price set to ${formatMoney(roundPrice(value))}/kg`,
    });
  };

  const setAvailabilityValue = (vendorId: string, itemId: string, value: boolean) => {
    setInventory((current) => {
      const key = inventoryKey(vendorId, itemId);
      const template = inventoryTemplateById.get(itemId);
      const item =
        current[key] ??
        createInventoryRecord(
          vendorId,
          itemId,
          template?.stockKg ?? 0,
          template?.price ?? 0,
          template?.available ?? true
        );
      const changedAt = nowIso();

      return {
        ...current,
        [key]: {
          ...item,
          available: value,
          availabilityHistory: [...item.availabilityHistory, { value, changedAt }],
          updatedAt: changedAt,
        },
      };
    });
    appendAuditEvent({
      type: "availability",
      entityType: "inventory",
      entityId: inventoryKey(vendorId, itemId),
      actor: selectedVendor?.name ?? "Vendor",
      summary: `${itemId} availability turned ${value ? "on" : "off"}`,
    });
  };

  const addCatalogItem = (vendorId: string, itemId: string, price: number) => {
    setVendorItemIds((current) => {
      const currentIds = current[vendorId] ?? vendorProfiles.find((vendor) => vendor.id === vendorId)?.itemIds ?? [];
      const nextIds = currentIds.includes(itemId) ? currentIds : [...currentIds, itemId];

      return { ...current, [vendorId]: nextIds };
    });

    const catalogItem = catalogById.get(itemId);
    if (!catalogItem) return;
    const key = inventoryKey(vendorId, itemId);

    setInventory((current) => ({
      ...current,
      [key]: createInventoryRecord(vendorId, itemId, 0, price),
    }));
    appendAuditEvent({
      type: "inventory",
      entityType: "inventory",
      entityId: key,
      actor: selectedVendor?.name ?? "Vendor",
      summary: `${itemId} added at ${formatMoney(price)}/kg`,
    });
  };

  const updateVendorLiveLocation = (location: VendorCurrentLocation) => {
    if (!selectedVendor) return;
    setVendorProfiles((current) =>
      current.map((vendor) => {
        if (vendor.id !== selectedVendor.id) return vendor;

        return {
          ...vendor,
          open: true,
          area: location.areaLabel,
          coords: location.coords,
          currentLocation: location,
        };
      })
    );
    appendAuditEvent({
      type: "availability",
      entityType: "vendor",
      entityId: selectedVendor.id,
      actor: selectedVendor.name,
      summary: `${selectedVendor.name} went live from ${location.source} location`,
    });
  };

  const setVendorOpen = async (open: boolean) => {
    if (!selectedVendor) return false;
    if (!open) {
      setVendorProfiles((current) =>
        current.map((vendor) => (vendor.id === selectedVendor.id ? { ...vendor, open: false } : vendor))
      );
      return true;
    }

    try {
      const coords = await getBrowserCoordinates();
      updateVendorLiveLocation(createVendorCurrentLocation(getGpsLocationLabel(coords), coords, "gps"));
      return true;
    } catch (error) {
      trackError("vendor_gps_location_failed", error);
      return false;
    }
  };

  const setVendorManualLocation = (areaLabel: string, coords: Coordinates) => {
    if (!selectedVendor) return;
    updateVendorLiveLocation(createVendorCurrentLocation(areaLabel, coords, "manual"));
  };

  const setVendorRadius = (radiusKm: number) => {
    if (!selectedVendor) return;
    const serviceRadiusKm = Math.min(MAX_VENDOR_RADIUS_KM, Math.max(MIN_VENDOR_RADIUS_KM, Number(radiusKm) || 0));
    setVendorProfiles((current) =>
      current.map((vendor) =>
        vendor.id === selectedVendor.id ? { ...vendor, serviceRadiusKm } : vendor
      )
    );
  };

  const completeVendorOnboarding = ({
    phone,
    ownerName,
    cartName,
    upiId,
    location,
    serviceRadiusKm,
    active,
    items,
  }: {
    phone: string;
    ownerName: string;
    cartName: string;
    upiId: string;
    location: VendorCurrentLocation;
    serviceRadiusKm: number;
    active: boolean;
    items: Array<{ itemId: string; price: number }>;
  }) => {
    const baseId = slugifyId(cartName || ownerName) || `vendor-${Date.now()}`;
    const existingIds = new Set(vendorProfiles.map((vendor) => vendor.id));
    const vendorId = existingIds.has(baseId) ? `${baseId}-${vendorProfiles.length + 1}` : baseId;
    const itemIds = items.map((item) => item.itemId);
    const onboardedAt = nowIso();
    const newVendor: Vendor = {
      id: vendorId,
      name: cartName.trim(),
      ownerName: ownerName.trim(),
      phone: normalizePhone(phone),
      upiId: upiId.trim(),
      distanceKm: 0.7,
      rating: 4.5,
      reviewCount: 0,
      deliveryFee: DELIVERY_FEE,
      serviceRadiusKm,
      coords: location.coords,
      open: active,
      area: location.areaLabel,
      currentLocation: createVendorCurrentLocation(
        location.areaLabel,
        location.coords,
        location.source,
        onboardedAt
      ),
      itemIds,
      onboardedAt,
    };

    setVendorProfiles((current) => [...current, newVendor]);
    setVendorItemIds((current) => ({ ...current, [vendorId]: itemIds }));
    setInventory((current) => ({
      ...current,
      ...Object.fromEntries(
        items.map((item) => [
          inventoryKey(vendorId, item.itemId),
          createInventoryRecord(vendorId, item.itemId, 0, item.price),
        ])
      ),
    }));
    setSelectedVendorId(vendorId);
    setVendorSessionId(vendorId);
    saveStoredAppSession({ role: "vendor", phone: newVendor.phone, vendorId });
    appendAuditEvent({
      type: "vendor-created",
      entityType: "vendor",
      entityId: vendorId,
      actor: ownerName.trim(),
      summary: `${cartName.trim()} onboarded with ${items.length} starter items`,
    });
  };

  const completeCustomerOnboarding = ({
    phone,
    name,
    address,
    addressLine1,
    addressLine2,
    landmark,
    pinCode,
    area,
    locationNote,
    coords,
  }: {
    phone: string;
    name: string;
    address: string;
    addressLine1: string;
    addressLine2: string;
    landmark: string;
    pinCode: string;
    area: string;
    locationNote: string;
    coords: Coordinates;
  }) => {
    const baseId = slugifyId(name) || `customer-${Date.now()}`;
    const existingIds = new Set(customerProfiles.map((customer) => customer.id));
    const customerId = existingIds.has(baseId) ? `${baseId}-${customerProfiles.length + 1}` : baseId;
    const newCustomer: Customer = {
      id: customerId,
      name: name.trim(),
      phone: normalizePhone(phone),
      address: address.trim(),
      addressLine1: addressLine1.trim(),
      addressLine2: addressLine2.trim(),
      landmark: landmark.trim(),
      pinCode: pinCode.trim(),
      area: area.trim() || addressLine2.trim(),
      coords,
      locationNote: locationNote.trim() || "Customer app order",
      onboardedAt: nowIso(),
    };

    setCustomerProfiles((current) => [...current, newCustomer]);
    setCustomerSession(newCustomer);
    setCustomerLocation(getCustomerLocationFromProfile(newCustomer));
    saveStoredAppSession({ role: "customer", phone: newCustomer.phone, customerId });
    appendAuditEvent({
      type: "customer-created",
      entityType: "customer",
      entityId: customerId,
      actor: name.trim(),
      summary: `${name.trim()} signed up for ${newCustomer.area}`,
    });
  };

  return (
    <main className="app-shell">
      <section className="phone-frame" aria-label="Gully Cart prototype">
        <header className="top-bar">
          <div>
            {role && <p className="eyebrow">Gully Cart</p>}
            <h1>
              {!role
                ? "Join Gully Cart"
                : role === "support"
                  ? "Analytics"
                : role === "customer"
                  ? customerSession
                    ? "Nearby carts"
                    : "Customer setup"
                  : vendorSessionId
                    ? "Vendor home"
                    : "Vendor setup"}
            </h1>
          </div>
          <button
            className="icon-button notification-button"
            aria-label="Notifications"
            onClick={() => {
              setNotificationsOpen((current) => !current);
              markCurrentNotificationsRead();
            }}
          >
            <Bell size={20} />
            {unreadNotificationCount > 0 && <span className="pulse-dot" />}
          </button>
        </header>

        {notificationsOpen && (
          <NotificationPanel notifications={currentNotifications} onClose={() => setNotificationsOpen(false)} />
        )}

        {role === "support" && !adminUnlocked ? (
          <AdminGate onUnlock={() => setAdminUnlocked(true)} />
        ) : role === "support" ? (
          <SupportView
            auditEvents={auditEvents}
            cloudSyncStatus={cloudSyncStatus}
            issueEvents={issueEvents}
            notificationSettings={notificationSettings}
            orders={orders}
            payments={payments}
            setNotificationSettings={setNotificationSettings}
            acknowledgeIssue={(issueId) =>
              setIssueEvents((current) =>
                current.map((issue) =>
                  issue.id === issueId ? { ...issue, status: "acknowledged" } : issue
                )
              )
            }
            vendors={liveVendors}
          />
        ) : !role ? (
          <RoleChoiceView onChoose={startRole} />
        ) : role === "customer" && customerSession ? (
          <CustomerView
            vendors={nearbyVendors}
            selectedVendor={selectedVendor}
            selectedVendorId={selectedVendorId}
            setSelectedVendorId={setSelectedVendorId}
            customer={customerSession}
            customerLocation={customerLocation}
            setCustomerLocation={setCustomerLocation}
            customerScreen={customerScreen}
            setCustomerScreen={setCustomerScreen}
            quantities={quantities}
            setQuantities={setQuantities}
            updateQty={updateQty}
            placeOrder={placeOrder}
            reviews={reviews}
            orders={orders}
            addReview={addReview}
            appendAuditEvent={appendAuditEvent}
          />
        ) : role === "customer" ? (
          <CustomerOnboardingView
            existingCustomers={customerProfiles}
            onBack={resetSession}
            onLogin={loginCustomer}
            onComplete={completeCustomerOnboarding}
          />
        ) : vendorSessionId && selectedVendor ? (
          <VendorView
            orders={orders}
            vendor={selectedVendor}
            updateOrder={updateOrder}
            vendorOpen={selectedVendor.open}
            setVendorOpen={setVendorOpen}
            setVendorManualLocation={setVendorManualLocation}
            setVendorRadius={setVendorRadius}
            setPriceValue={setPriceValue}
            setAvailabilityValue={setAvailabilityValue}
            catalogItems={produceCatalog}
            selectedItemIds={selectedVendorItemIds}
            addCatalogItem={(itemId, price) => addCatalogItem(selectedVendor.id, itemId, price)}
          />
        ) : (
          <VendorOnboardingView
            catalogItems={produceCatalog}
            existingVendors={vendorProfiles}
            onBack={resetSession}
            onLogin={loginVendor}
            onComplete={completeVendorOnboarding}
          />
        )}
      </section>
    </main>
  );
}

function NotificationPanel({
  notifications,
  onClose,
}: {
  notifications: AppNotification[];
  onClose: () => void;
}) {
  return (
    <section className="notification-panel" aria-label="Notifications">
      <div className="notification-header">
        <strong>Notifications</strong>
        <button onClick={onClose} aria-label="Close notifications">
          <X size={16} />
        </button>
      </div>
      {notifications.length ? (
        notifications.slice(0, 6).map((notification) => (
          <article className={notification.read ? "" : "unread"} key={notification.id}>
            <span>{notification.title}</span>
            <strong>{notification.body}</strong>
            <small>{new Date(notification.createdAt).toLocaleString()}</small>
          </article>
        ))
      ) : (
        <div className="notification-empty">
          <Check size={16} />
          No updates yet
        </div>
      )}
    </section>
  );
}

function AdminGate({ onUnlock }: { onUnlock: () => void }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");

  const unlock = () => {
    if (code.trim() === ADMIN_ACCESS_CODE) {
      setError("");
      onUnlock();
      return;
    }
    setError("Admin access only");
  };

  return (
    <div className="screen-body admin-gate">
      <section>
        <ShieldCheck size={22} />
        <div>
          <p className="eyebrow">Admin only</p>
          <h2>Analytics access</h2>
          <span>Enter the admin passcode to open order metrics and issue logs.</span>
        </div>
      </section>
      <label className="auth-field">
        <span>Passcode</span>
        <input
          aria-label="Admin passcode"
          data-testid="admin-passcode"
          type="password"
          value={code}
          onChange={(event) => setCode(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") unlock();
          }}
        />
      </label>
      {error && <p className="form-error">{error}</p>}
      <button data-testid="unlock-admin" onClick={unlock}>
        Unlock analytics
        <ChevronRight size={17} />
      </button>
    </div>
  );
}

function SupportView({
  auditEvents,
  acknowledgeIssue,
  cloudSyncStatus,
  issueEvents,
  notificationSettings,
  orders,
  payments,
  setNotificationSettings,
  vendors,
}: {
  acknowledgeIssue: (issueId: string) => void;
  auditEvents: AuditEvent[];
  cloudSyncStatus: CloudSyncStatus;
  issueEvents: IssueEvent[];
  notificationSettings: NotificationChannelSetting[];
  orders: Order[];
  payments: PaymentRecord[];
  setNotificationSettings: (settings: NotificationChannelSetting[]) => void;
  vendors: LiveVendor[];
}) {
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim().toLowerCase();
  const matchedOrders = orders.filter((order) =>
    `${order.id} ${order.customer} ${order.paymentRef} ${order.status}`.toLowerCase().includes(normalizedQuery)
  );
  const visibleAuditEvents = auditEvents.filter((event) =>
    `${event.type} ${event.entityId} ${event.actor} ${event.summary}`.toLowerCase().includes(normalizedQuery)
  );
  const paidOrders = orders.filter((order) => order.paymentStatus === "paid");
  const pendingCollections = orders.filter((order) => order.paymentStatus === "pending");
  const acceptedOrders = orders.filter((order) =>
    ["accepted", "preparing", "out-for-delivery", "delivered"].includes(order.status)
  );
  const deliveredOrders = orders.filter((order) => order.status === "delivered");
  const rejectedOrders = orders.filter((order) => order.status === "rejected");
  const bookedSales = orders.reduce((sum, order) => sum + order.total, 0);
  const collectedSales = paidOrders.reduce((sum, order) => sum + order.total, 0);
  const averageOrderValue = orders.length ? bookedSales / orders.length : 0;
  const upiAtDoorOrders = orders.filter((order) => order.paymentMethod === "upi-at-door");
  const cashOrders = orders.filter((order) => order.paymentMethod === "cash-on-delivery");
  const visibleIssueEvents = issueEvents.filter((event) =>
    `${event.title} ${event.detail} ${event.entityId} ${event.status}`.toLowerCase().includes(normalizedQuery)
  );
  const openIssueEvents = issueEvents.filter((event) => event.status === "open");
  const visiblePayments = payments.filter((payment) =>
    `${payment.orderId} ${payment.customerName} ${payment.method} ${payment.status} ${payment.reference}`
      .toLowerCase()
      .includes(normalizedQuery)
  );

  return (
    <div className="screen-body support-body">
      <label className="search-box support-search">
        <Search size={17} />
        <input
          aria-label="Admin analytics lookup"
          data-testid="support-search"
          placeholder="Search order, issue, payment..."
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>

      <section className="support-metrics" aria-label="Support summary">
        <div>
          <strong>{formatMoney(bookedSales)}</strong>
          <span>Booked GMV</span>
        </div>
        <div>
          <strong>{formatMoney(collectedSales)}</strong>
          <span>Collected</span>
        </div>
        <div>
          <strong>{orders.length}</strong>
          <span>Orders</span>
        </div>
        <div>
          <strong>{openIssueEvents.length}</strong>
          <span>Issues</span>
        </div>
      </section>

      <section className="analytics-card" aria-label="Analytics integration">
        <div>
          <p className="eyebrow">Google Analytics</p>
            <h2>{analyticsEnabled ? "Connected" : "Ready to connect"}</h2>
          <span>
            {analyticsEnabled
              ? "Events are being sent with gtag."
              : "Add VITE_GA_MEASUREMENT_ID to enable GA4 event reporting."}
          </span>
        </div>
        <ShieldCheck size={20} />
      </section>

      <section className="analytics-card" aria-label="Production database">
        <div>
          <p className="eyebrow">Firestore</p>
          <h2>
            {cloudSyncStatus === "disabled"
              ? "Local fallback"
              : cloudSyncStatus === "error"
                ? "Needs attention"
                : cloudSyncStatus === "saving"
                  ? "Saving"
                  : cloudSyncStatus === "loading"
                    ? "Loading"
                    : cloudSyncStatus === "waiting-for-auth"
                      ? "Waiting for login"
                    : "Synced"}
          </h2>
          <span>
            {cloudSyncStatus === "disabled"
              ? "Firebase env vars are missing, so data is only on this device."
              : cloudSyncStatus === "waiting-for-auth"
                ? "Firestore sync starts after a customer or vendor signs in."
              : cloudSyncStatus === "error"
                ? "Check Firestore rules, auth, and browser console for sync errors."
                : "Production app snapshot and audit logs are backed by Firestore."}
          </span>
        </div>
        <Store size={20} />
      </section>

      <section className="support-section">
        <div className="section-heading compact">
          <div>
            <p className="eyebrow">Order funnel</p>
            <h2>Placed to collected</h2>
          </div>
        </div>
        <div className="funnel-list" data-testid="order-funnel">
          <article>
            <span>Placed</span>
            <strong>{orders.length}</strong>
          </article>
          <article>
            <span>Accepted</span>
            <strong>{acceptedOrders.length}</strong>
          </article>
          <article>
            <span>Delivered</span>
            <strong>{deliveredOrders.length}</strong>
          </article>
          <article>
            <span>Collected</span>
            <strong>{paidOrders.length}</strong>
          </article>
        </div>
      </section>

      <section className="support-section">
        <div className="section-heading compact">
          <div>
            <p className="eyebrow">Ops metrics</p>
            <h2>Orders and issues</h2>
          </div>
        </div>
        <div className="ops-grid">
          <article>
            <span>To collect</span>
            <strong>{pendingCollections.length}</strong>
          </article>
          <article>
            <span>Rejected</span>
            <strong>{rejectedOrders.length}</strong>
          </article>
          <article>
            <span>Avg order</span>
            <strong>{formatMoney(averageOrderValue)}</strong>
          </article>
          <article>
            <span>Vendors live</span>
            <strong>{vendors.filter((vendor) => vendor.open).length}</strong>
          </article>
          <article>
            <span>UPI doorstep</span>
            <strong>{upiAtDoorOrders.length}</strong>
          </article>
          <article>
            <span>Cash</span>
            <strong>{cashOrders.length}</strong>
          </article>
        </div>
      </section>

      <section className="support-section">
        <div className="section-heading compact">
          <div>
            <p className="eyebrow">Orders</p>
            <h2>Orders table</h2>
          </div>
        </div>
        <div className="orders-table" data-testid="orders-table">
          <div className="orders-row header">
            <span>Order</span>
            <span>Vendor</span>
            <span>Status</span>
            <span>Collect</span>
            <span>Total</span>
          </div>
          {matchedOrders.slice(0, 8).map((order) => {
            const vendor = vendors.find((candidate) => candidate.id === order.vendorId);
            return (
              <article className="orders-row" key={order.id}>
                <strong>{order.id}</strong>
                <span>{vendor?.name ?? order.vendorId}</span>
                <span>{formatStatus(order.status)}</span>
                <span>
                  {formatPaymentMethod(order.paymentMethod)} • {order.paymentStatus}
                </span>
                <strong>{formatMoney(order.total)}</strong>
              </article>
            );
          })}
        </div>
      </section>

      <section className="support-section">
        <div className="section-heading compact">
          <div>
            <p className="eyebrow">Alerts</p>
            <h2>Issue signals</h2>
          </div>
          {openIssueEvents.length > 0 ? <AlertTriangle size={18} /> : <Check size={18} />}
        </div>
        <div className="issue-list" data-testid="issue-alerts">
          {(normalizedQuery ? visibleIssueEvents : issueEvents).slice(0, 8).map((event) => (
            <article className={event.severity} key={event.id}>
              <span>{event.severity} • {event.status}</span>
              <strong>{event.title}</strong>
              <small>
                {event.detail} • {event.notifiedChannels.map(formatNotificationChannel).join(", ")}
              </small>
              {event.status === "open" && (
                <button data-testid={`ack-${event.id}`} onClick={() => acknowledgeIssue(event.id)}>
                  Acknowledge
                </button>
              )}
            </article>
          ))}
          {!issueEvents.length && !normalizedQuery && (
            <article>
              <span>Clear</span>
              <strong>No failed, abandoned, or blocked events yet.</strong>
              <small>System</small>
            </article>
          )}
        </div>
      </section>

      <section className="support-section">
        <div className="section-heading compact">
          <div>
            <p className="eyebrow">Payments</p>
            <h2>Collection table</h2>
          </div>
        </div>
        <div className="orders-table payments-table" data-testid="payments-table">
          <div className="orders-row header">
            <span>Order</span>
            <span>Method</span>
            <span>Status</span>
            <span>Ref</span>
            <span>Amount</span>
          </div>
          {visiblePayments.slice(0, 8).map((payment) => (
            <article className="orders-row" key={payment.id}>
              <strong>{payment.orderId}</strong>
              <span>{payment.method === "upi-at-door" ? "UPI" : "Cash"}</span>
              <span>{payment.status}</span>
              <span>{payment.reference}</span>
              <strong>{formatMoney(payment.amount)}</strong>
            </article>
          ))}
        </div>
      </section>

      <section className="support-section">
        <div className="section-heading compact">
          <div>
            <p className="eyebrow">Logs</p>
            <h2>Audit trail</h2>
          </div>
        </div>
        <div className="issue-list audit-list" data-testid="audit-log">
          {(normalizedQuery ? visibleAuditEvents : auditEvents).slice(0, 12).map((event) => (
            <article key={event.id}>
              <span>
                {event.type} • {event.entityType}
              </span>
              <strong>{event.summary}</strong>
              <small>
                {event.actor} • {event.entityId} • {new Date(event.createdAt).toLocaleString()}
              </small>
            </article>
          ))}
          {!auditEvents.length && !normalizedQuery && (
            <article>
              <span>Waiting</span>
              <strong>No operational logs yet.</strong>
              <small>Orders, payments, inventory, availability, and signup events will appear here.</small>
            </article>
          )}
        </div>
      </section>

      <section className="support-section">
        <div className="section-heading compact">
          <div>
            <p className="eyebrow">Notifications</p>
            <h2>Admin alert channels</h2>
          </div>
        </div>
        <div className="channel-list" data-testid="alert-channels">
          {notificationSettings.map((setting) => (
            <button
              className={setting.enabled ? "active" : ""}
              key={setting.channel}
              onClick={() =>
                setNotificationSettings(
                  notificationSettings.map((candidate) =>
                    candidate.channel === setting.channel
                      ? { ...candidate, enabled: !candidate.enabled }
                      : candidate
                  )
                )
              }
            >
              <strong>{formatNotificationChannel(setting.channel)}</strong>
              <span>{setting.enabled ? "On" : "Off"} • {setting.destination}</span>
            </button>
          ))}
        </div>
      </section>

    </div>
  );
}

function RoleChoiceView({ onChoose }: { onChoose: (role: Role) => void }) {
  return (
    <div className="screen-body auth-choice-body">
      <section className="choice-hero">
        <div>
          <p className="eyebrow">Start here</p>
          <h2>Buy from nearby carts or sell from your own.</h2>
        </div>
        <aside className="choice-theme-card">
          <strong>Support local vendors</strong>
          <span>Fresh picks from carts in your neighborhood.</span>
        </aside>
      </section>
      <section className="choice-actions" aria-label="Choose signup type">
        <button data-testid="choose-customer" onClick={() => onChoose("customer")}>
          <UserRound size={20} />
          <span>
            <strong>Customer</strong>
            <small>Find carts of local vendors.</small>
          </span>
          <ChevronRight size={18} />
        </button>
        <button data-testid="choose-vendor" onClick={() => onChoose("vendor")}>
          <Store size={20} />
          <span>
            <strong>Vendor</strong>
            <small>Set up your cart, prices, and delivery area.</small>
          </span>
          <ChevronRight size={18} />
        </button>
      </section>
    </div>
  );
}

function CustomerOnboardingView({
  existingCustomers,
  onBack,
  onLogin,
  onComplete,
}: {
  existingCustomers: Customer[];
  onBack: () => void;
  onLogin: (customer: Customer) => void;
  onComplete: (profile: {
    phone: string;
    name: string;
    address: string;
    addressLine1: string;
    addressLine2: string;
    landmark: string;
    pinCode: string;
    area: string;
    locationNote: string;
    coords: Coordinates;
  }) => void;
}) {
  const [step, setStep] = useState<"otp" | "profile">("otp");
  const [phone, setPhone] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [otpSendCount, setOtpSendCount] = useState(0);
  const [otp, setOtp] = useState("");
  const [authError, setAuthError] = useState("");
  const [authLoading, setAuthLoading] = useState(false);
  const [confirmationResult, setConfirmationResult] = useState<ConfirmationResult | null>(null);
  const [name, setName] = useState("");
  const [addressLine1, setAddressLine1] = useState("");
  const [addressLine2, setAddressLine2] = useState("");
  const [landmark, setLandmark] = useState("");
  const [pinCode, setPinCode] = useState("");
  const normalizedPhone = normalizePhone(phone);
  const matchedCustomer = existingCustomers.find((customer) => customer.phone === normalizedPhone);
  const profileReady =
    name.trim().length > 1 &&
    addressLine1.trim().length > 2 &&
    addressLine2.trim().length > 2 &&
    /^\d{6}$/.test(pinCode.trim());

  const sendOtp = async () => {
    if (normalizedPhone.length !== 10) {
      setAuthError("Enter a 10 digit phone number");
      return;
    }
    setAuthLoading(true);
    setAuthError("");
    try {
      const result = await sendPhoneOtp(getE164IndianPhone(phone), "customer-recaptcha");
      setConfirmationResult(result);
      setOtpSent(true);
      setOtpSendCount((current) => current + 1);
      setAuthError(`${otpSendCount ? "OTP resent" : "OTP sent"} to ${formatIndianPhone(phone)}`);
    } catch (error) {
      trackError("customer_otp_request_failed", error);
      setAuthError(formatAuthError(error));
    } finally {
      setAuthLoading(false);
    }
  };

  const verifyOtp = async () => {
    if (!/^\d{6}$/.test(otp)) {
      setAuthError("Enter a 6 digit OTP");
      return;
    }
    if (!confirmationResult) {
      setAuthError("Send OTP before verifying.");
      return;
    }
    setAuthLoading(true);
    setAuthError("");
    try {
      await verifyPhoneOtp(confirmationResult, otp);
      if (matchedCustomer) {
        onLogin(matchedCustomer);
        return;
      }
      setStep("profile");
    } catch (error) {
      trackError("customer_otp_verify_failed", error);
      setAuthError(formatAuthError(error));
    } finally {
      setAuthLoading(false);
    }
  };

  const complete = async () => {
    if (!profileReady) return;
    const addressParts = [addressLine1, addressLine2, landmark && `Landmark: ${landmark}`, pinCode]
      .map((part) => part.trim())
      .filter(Boolean);
    const address = addressParts.join(", ");

    setAuthLoading(true);
    setAuthError("");
    try {
      const location = await geocodeCustomerAddress(address);
      onComplete({
        phone,
        name,
        address,
        addressLine1,
        addressLine2,
        landmark,
        pinCode,
        area: addressLine2,
        locationNote: landmark,
        coords: location.coords,
      });
    } catch (error) {
      trackError("customer_address_geocode_failed", error);
      setAuthError("We could not find this address. Add a shop number, landmark, area, or PIN code.");
    } finally {
      setAuthLoading(false);
    }
  };

  return (
    <div className="screen-body onboarding-body">
      <section className="onboarding-progress two-step" aria-label="Customer signup progress">
        {["otp", "profile"].map((item, index) => (
          <span key={item} className={step === item ? "active" : ""}>
            {index + 1}
          </span>
        ))}
      </section>

      {step === "otp" ? (
        <section className="onboarding-panel">
          <div className="onboarding-heading">
            <Phone size={20} />
            <div>
              <p className="eyebrow">Customer sign in</p>
              <h2>Verify phone</h2>
            </div>
          </div>
          <label className="onboarding-field">
            <span>Phone number</span>
            <input
              aria-label="Customer phone number"
              data-testid="customer-phone"
              inputMode="tel"
              placeholder="9876500003"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
            />
          </label>
          {otpSent && (
            <label className="onboarding-field">
              <span>OTP</span>
              <input
                aria-label="Customer OTP"
                data-testid="customer-otp"
                inputMode="numeric"
                maxLength={6}
                placeholder="6 digit OTP"
                value={otp}
                onChange={(event) => setOtp(event.target.value)}
              />
            </label>
          )}
          {authError && <p className="form-note">{authError}</p>}
          {!isFirebaseAuthConfigured && (
            <p className="form-note">Firebase Phone Auth needs `.env.local` before real SMS can be sent.</p>
          )}
          <div id="customer-recaptcha" />
          <div className="onboarding-actions">
            <button data-testid="send-customer-otp" disabled={authLoading} onClick={sendOtp}>
              <KeyRound size={17} />
              {authLoading ? "Sending..." : otpSent ? "Resend OTP" : "Send OTP"}
            </button>
            <button data-testid="verify-customer-otp" disabled={!otpSent || authLoading} onClick={verifyOtp}>
              {authLoading ? "Verifying..." : "Verify"}
              <ChevronRight size={17} />
            </button>
          </div>
          <button className="text-action" onClick={onBack}>
            Back
          </button>
        </section>
      ) : (
        <section className="onboarding-panel">
          <div className="onboarding-heading">
            <MapPin size={20} />
            <div>
              <p className="eyebrow">Customer profile</p>
              <h2>Delivery details</h2>
            </div>
          </div>
          <div className="onboarding-grid">
            <label className="onboarding-field">
              <span>Name</span>
              <input
                data-testid="customer-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label className="onboarding-field">
              <span>Address line 1</span>
              <input
                data-testid="customer-address"
                value={addressLine1}
                onChange={(event) => setAddressLine1(event.target.value)}
              />
            </label>
            <label className="onboarding-field">
              <span>Address line 2</span>
              <input
                data-testid="customer-address-line-2"
                value={addressLine2}
                onChange={(event) => setAddressLine2(event.target.value)}
              />
            </label>
            <label className="onboarding-field">
              <span>Landmark (optional)</span>
              <input
                data-testid="customer-landmark"
                value={landmark}
                onChange={(event) => setLandmark(event.target.value)}
              />
            </label>
            <label className="onboarding-field">
              <span>Pin code</span>
              <input
                data-testid="customer-pin-code"
                inputMode="numeric"
                maxLength={6}
                value={pinCode}
                onChange={(event) => setPinCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
              />
            </label>
          </div>
          <div className="onboarding-actions">
            <button onClick={() => setStep("otp")}>Back</button>
            <button data-testid="finish-customer-onboarding" disabled={!profileReady || authLoading} onClick={complete}>
              {authLoading ? "Finding address..." : "Start buying"}
              <ChevronRight size={17} />
            </button>
          </div>
          {authError && <p className="form-note">{authError}</p>}
        </section>
      )}
    </div>
  );
}

function CustomerView({
  vendors,
  selectedVendor,
  selectedVendorId,
  setSelectedVendorId,
  customer,
  customerLocation,
  setCustomerLocation,
  customerScreen,
  setCustomerScreen,
  quantities,
  setQuantities,
  updateQty,
  placeOrder,
  reviews,
  orders,
  addReview,
  appendAuditEvent,
}: {
  vendors: LiveVendor[];
  selectedVendor: LiveVendor | null;
  selectedVendorId: string;
  setSelectedVendorId: (id: string) => void;
  customer: Customer;
  customerLocation: CustomerLocation;
  setCustomerLocation: (location: CustomerLocation) => void;
  customerScreen: CustomerScreen;
  setCustomerScreen: (screen: CustomerScreen) => void;
  quantities: Record<string, number>;
  setQuantities: (quantities: Record<string, number>) => void;
  updateQty: (item: LiveItem, delta: number) => void;
  placeOrder: (paymentMethod: PaymentMethod, vendor?: LiveVendor) => Order | null;
  reviews: Review[];
  orders: Order[];
  addReview: (review: { vendorId: string; orderId: string; rating: number; text: string }) => void;
  appendAuditEvent: (event: Omit<AuditEvent, "id" | "createdAt">) => void;
}) {
  const [query, setQuery] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("upi-at-door");
  const [locationStatus, setLocationStatus] = useState<LocationStatus>(
    customerLocation.source === "gps" ? "granted" : "idle"
  );
  const [lastPlacedOrder, setLastPlacedOrder] = useState<Order | null>(null);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewText, setReviewText] = useState("");
  const normalizedQuery = query.trim().toLowerCase();
  const hasGpsLocation = locationStatus === "granted" || customerLocation.source === "gps";
  const itemMatchesQuery = (item: LiveItem) =>
    `${item.name} ${item.hindi}`.toLowerCase().includes(normalizedQuery);
  const matchedVendors = hasGpsLocation ? vendors.filter((vendor) => {
    if (!normalizedQuery) return true;
    return `${vendor.name} ${vendor.ownerName}`.toLowerCase().includes(normalizedQuery) || vendor.items.some(itemMatchesQuery);
  }) : [];
  const hasNearbyVendors = matchedVendors.length > 0;
  const activeVendor =
    matchedVendors.find((vendor) => vendor.id === selectedVendorId) ?? matchedVendors[0] ?? selectedVendor;
  const activeVendorAvailable = hasNearbyVendors && activeVendor !== null;
  const cartLines = activeVendorAvailable && activeVendor
    ? activeVendor.items
        .map((item) => ({ item, qty: quantities[item.id] ?? 0 }))
        .filter((line) => line.qty > 0)
    : [];
  const subtotal = cartLines.reduce((sum, line) => sum + line.qty * line.item.price, 0);
  const total = subtotal + DELIVERY_FEE;
  const cartCount = cartLines.length;
  const remainingForMinimum = Math.max(0, MIN_ORDER_TOTAL - total);
  const selectedVendorPaused = activeVendorAvailable && Boolean(activeVendor) && !activeVendor.open;
  const canOpenCart = cartCount > 0 && remainingForMinimum === 0 && activeVendorAvailable && !selectedVendorPaused;
  const canPlaceOrder = canOpenCart && hasGpsLocation;
  const queryMatchesSeller = activeVendor
    ? `${activeVendor.name} ${activeVendor.ownerName}`.toLowerCase().includes(normalizedQuery)
    : false;
  const activeVendorReviews = activeVendor ? reviews.filter((review) => review.vendorId === activeVendor.id) : [];
  const reviewableOrder =
    activeVendor && lastPlacedOrder?.vendorId === activeVendor.id
      ? lastPlacedOrder
      : activeVendor
        ? orders.find(
            (order) =>
              order.vendorId === activeVendor.id &&
              order.customer === customer.name &&
              order.status === "delivered"
          ) ?? null
        : null;
  const visibleItems =
    !activeVendorAvailable || !activeVendor
      ? []
      : normalizedQuery && !queryMatchesSeller
      ? [...activeVendor.items].sort((first, second) => {
          const firstMatches = itemMatchesQuery(first);
          const secondMatches = itemMatchesQuery(second);
          return Number(secondMatches) - Number(firstMatches);
        })
      : activeVendor.items;

  useEffect(() => {
    if (matchedVendors.length && !matchedVendors.some((vendor) => vendor.id === selectedVendorId)) {
      setSelectedVendorId(matchedVendors[0].id);
    }
  }, [matchedVendors, selectedVendorId, setSelectedVendorId]);

  const requestLocation = () => {
    if (!("geolocation" in navigator)) {
      setLocationStatus("unsupported");
      return;
    }
    setLocationStatus("requesting");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const coords = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
        };
        setCustomerLocation({
          id: "gps-current",
          label: getGpsLocationLabel(coords),
          address: customer.address,
          coords,
          source: "gps",
        });
        setQuantities({});
        setLocationStatus("granted");
      },
      () => setLocationStatus("denied"),
      { enableHighAccuracy: true, maximumAge: 60000, timeout: 10000 }
    );
  };

  const submitOrder = () => {
    if (!canPlaceOrder || !activeVendorAvailable || !activeVendor) return;
    const order = placeOrder(paymentMethod, activeVendor);
    if (!order) return;
    setLastPlacedOrder(order);
    setCustomerScreen("reviews");
    appendAuditEvent({
      type: "payment",
      entityType: "order",
      entityId: activeVendor.id,
      actor: customer.name,
      summary: `${formatPaymentMethod(paymentMethod)} order sent to ${activeVendor.name}`,
    });
    trackEvent("begin_checkout", {
      value: total,
      currency: "INR",
      vendor_id: activeVendor.id,
      item_count: cartCount,
      payment_method: paymentMethod,
    });
  };

  const submitReview = () => {
    if (!activeVendor || !reviewableOrder || !reviewText.trim()) return;
    addReview({
      vendorId: activeVendor.id,
      orderId: reviewableOrder.id,
      rating: reviewRating,
      text: reviewText,
    });
    setReviewText("");
    setReviewRating(5);
  };

  const LocationPrompt = () => (
    <section className="gps-panel" aria-live="polite">
      <MapPin size={20} />
      <div>
        <strong>Allow location to find nearby carts</strong>
        <span>We use your phone GPS only to show carts that deliver to your location.</span>
      </div>
      <button data-testid="allow-location" onClick={requestLocation} disabled={locationStatus === "requesting"}>
        {locationStatus === "requesting" ? "Checking..." : "Allow location"}
      </button>
      {(locationStatus === "denied" || locationStatus === "unsupported") && (
        <small>
          {locationStatus === "unsupported"
            ? "Location is not available on this device."
            : "Location permission is needed before nearby carts can be shown."}
        </small>
      )}
    </section>
  );

  if (customerScreen === "cart") {
    if (!activeVendor) {
      return (
        <div className="screen-body checkout-body">
          <section className="checkout-header">
            <button onClick={() => setCustomerScreen("browse")}>
              <ArrowLeft size={17} />
              Back
            </button>
            <div>
              <p className="eyebrow">Cart</p>
              <h2>No cart selected</h2>
            </div>
          </section>
          <div className="nearby-empty">
            <ShoppingBasket size={17} />
            <span>
              <strong>Your cart is empty</strong>
              <small>Choose a nearby cart after allowing location.</small>
            </span>
          </div>
        </div>
      );
    }

    return (
      <div className="screen-body checkout-body">
        <section className="checkout-header">
          <button onClick={() => setCustomerScreen("browse")}>
            <ArrowLeft size={17} />
            Back
          </button>
          <div>
            <p className="eyebrow">Cart</p>
            <h2>Review order</h2>
          </div>
        </section>

        {!hasGpsLocation && <LocationPrompt />}

        <section className="checkout-summary">
          <div>
            <p className="eyebrow">Deliver to</p>
            <h2>{customer.address}</h2>
            <span>{customerLocation.label}</span>
          </div>
        </section>

        <section className="checkout-summary">
          <div>
            <p className="eyebrow">Cart person</p>
            <h2>{activeVendor.name}</h2>
            <span>
              {activeVendor.ownerName} • {formatDistance(activeVendor.distanceKm)} • {activeVendor.rating} stars
            </span>
          </div>
        </section>

        <section className="checkout-items" aria-label="Selected items">
          {cartLines.map(({ item, qty }) => (
            <article key={item.id}>
              <span>
                <strong>{item.name}</strong>
                <small>{formatQty(qty)} × {formatMoney(item.price)}/kg</small>
              </span>
              <b>{formatMoney(qty * item.price)}</b>
            </article>
          ))}
        </section>

        <section className="payment-methods checkout-methods" aria-label="Payment method">
          <button
            className={paymentMethod === "upi-at-door" ? "active" : ""}
            data-testid="payment-upi-door"
            onClick={() => setPaymentMethod("upi-at-door")}
          >
            <WalletCards size={16} />
            <span>
              <strong>UPI at doorstep</strong>
              <small>Pay vendor when they deliver.</small>
            </span>
          </button>
          <button
            className={paymentMethod === "cash-on-delivery" ? "active" : ""}
            data-testid="payment-cod"
            onClick={() => setPaymentMethod("cash-on-delivery")}
          >
            <IndianRupee size={16} />
            <span>
              <strong>Cash on delivery</strong>
              <small>Keep exact cash ready.</small>
            </span>
          </button>
        </section>

        <section className="price-summary" aria-label="Order total">
          <span>Subtotal <strong>{formatMoney(subtotal)}</strong></span>
          <span>Delivery fee <strong>{formatMoney(DELIVERY_FEE)}</strong></span>
          <b>Total <strong>{formatMoney(total)}</strong></b>
        </section>

        <button className="place-order-button" data-testid="place-order" disabled={!canPlaceOrder} onClick={submitOrder}>
          Place Order
          <ChevronRight size={18} />
        </button>
      </div>
    );
  }

  if (customerScreen === "reviews") {
    if (!activeVendor) {
      return (
        <div className="screen-body reviews-body">
          <section className="checkout-header">
            <button onClick={() => setCustomerScreen("browse")}>
              <ArrowLeft size={17} />
              Back
            </button>
            <div>
              <p className="eyebrow">Reviews</p>
              <h2>No cart selected</h2>
            </div>
          </section>
        </div>
      );
    }

    return (
      <div className="screen-body reviews-body">
        <section className="checkout-header">
          <button onClick={() => setCustomerScreen("browse")}>
            <ArrowLeft size={17} />
            Back
          </button>
          <div>
            <p className="eyebrow">Reviews</p>
            <h2>{activeVendor.name}</h2>
          </div>
        </section>

        {lastPlacedOrder && (
          <section className="order-sent">
            <Check size={18} />
            <span>
              <strong>Order sent</strong>
              <small>{lastPlacedOrder.id} • {formatPaymentMethod(lastPlacedOrder.paymentMethod)}</small>
            </span>
          </section>
        )}

        {reviewableOrder && (
          <section className="review-form" aria-label="Write a review">
            <div className="rating-picker">
              {[1, 2, 3, 4, 5].map((rating) => (
                <button
                  key={rating}
                  className={rating <= reviewRating ? "active" : ""}
                  aria-label={`${rating} stars`}
                  onClick={() => setReviewRating(rating)}
                >
                  <Star size={16} />
                </button>
              ))}
            </div>
            <label>
              <span>Your review</span>
              <textarea
                data-testid="vendor-review-text"
                value={reviewText}
                onChange={(event) => setReviewText(event.target.value)}
                rows={3}
              />
            </label>
            <button data-testid="submit-vendor-review" disabled={!reviewText.trim()} onClick={submitReview}>
              Submit review
            </button>
          </section>
        )}

        <section className="reviews-list" aria-label="Vendor reviews">
          {activeVendorReviews.length ? (
            activeVendorReviews.map((review) => (
              <article key={review.id}>
                <span>
                  <strong>{review.customerName}</strong>
                  <small>{review.rating} stars</small>
                </span>
                <p>{review.text}</p>
              </article>
            ))
          ) : (
            <div className="nearby-empty">
              <MessageSquareText size={17} />
              <span>
                <strong>No reviews yet</strong>
                <small>Reviews will appear here after customers order.</small>
              </span>
            </div>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="screen-body">
      <div className="location-row">
        <span>
          <MapPin size={16} />
          {hasGpsLocation ? customerLocation.label : "Location needed"}
        </span>
        <strong>Live radius</strong>
      </div>

      {!hasGpsLocation && <LocationPrompt />}

      <label className="search-box">
          <Search size={17} />
        <input
          placeholder="Search item or seller..."
          aria-label="Search products"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>

      <section className="vendor-strip" aria-label="Vendors delivering to this location">
        {matchedVendors.length ? matchedVendors.map((vendor) => (
          <button
            key={vendor.id}
            className={`vendor-tab ${vendor.id === selectedVendorId ? "active" : ""} ${vendor.open ? "" : "paused"}`}
            data-testid={`vendor-${vendor.id}`}
            onClick={() => setSelectedVendorId(vendor.id)}
          >
            <span className="vendor-mark">{vendor.name.slice(0, 1)}</span>
            <span>
              <strong>{vendor.name}</strong>
              <small>{vendor.open ? `${formatDistance(vendor.distanceKm)} • ${vendor.rating} stars` : "Not taking orders"}</small>
            </span>
          </button>
        )) : (
          <div className="nearby-empty" data-testid="no-nearby-vendors">
            <MapPin size={17} />
            <span>
              <strong>No carts deliver here yet</strong>
              <small>{hasGpsLocation ? "Check again later." : "Allow location to search nearby carts."}</small>
            </span>
          </div>
        )}
      </section>

      {activeVendorAvailable && (
        <section className="seller-summary">
          <div>
            <p className="eyebrow">{activeVendor.area}</p>
            <h2>{activeVendor.name}</h2>
            <div className="seller-facts">
              <span>{activeVendor.ownerName}</span>
              <span>{activeVendor.rating} stars</span>
              <span>{activeVendor.reviewCount} reviews</span>
              <span>{formatDistance(activeVendor.distanceKm)}</span>
            </div>
          </div>
          <div className="delivery-chip">
            <Truck size={16} />
            {formatMoney(DELIVERY_FEE)}
          </div>
          <div className="delivery-chip minimum">
            <IndianRupee size={16} />
            Min {formatMoney(MIN_ORDER_TOTAL)}
          </div>
        </section>
      )}

      {activeVendorAvailable && (
        <button className="reviews-link" onClick={() => setCustomerScreen("reviews")}>
          <MessageSquareText size={16} />
          Read reviews
        </button>
      )}

      {selectedVendorPaused && (
        <section className="vendor-paused-notice" data-testid="vendor-paused-notice" aria-live="polite">
          <PauseCircle size={17} />
          <span>{activeVendor.name} is not taking orders right now.</span>
        </section>
      )}

      <section className="item-list" aria-label="Products">
        {visibleItems.map((item) => {
          const qty = quantities[item.id] ?? 0;
          return (
            <article
              className={`item-row ${!item.available || selectedVendorPaused ? "disabled" : ""}`}
              data-testid={`item-${item.id}`}
              key={item.id}
            >
              <div className="produce-dot" style={{ background: item.accent }} />
              <div className="item-copy">
                <strong>{item.name}</strong>
                <span>{item.hindi} • {formatMoney(item.price)}/kg</span>
              </div>
              {item.available && !selectedVendorPaused ? (
                <div className="stepper" aria-label={`${item.name} quantity`}>
                  <button
                    data-testid={`qty-${item.id}-minus`}
                    onClick={() => updateQty(item, -STEP)}
                    aria-label={`Remove ${item.name}`}
                  >
                    <Minus size={15} />
                  </button>
                  <output>{formatQty(qty)}</output>
                  <button
                    data-testid={`qty-${item.id}-plus`}
                    onClick={() => updateQty(item, STEP)}
                    aria-label={`Add ${item.name}`}
                  >
                    <Plus size={15} />
                  </button>
                </div>
              ) : (
                <span className="sold-out">{selectedVendorPaused ? "Paused" : "Not today"}</span>
              )}
            </article>
          );
        })}
      </section>

      {cartCount > 0 && activeVendorAvailable && (
        <section className="checkout-bar show" aria-live="polite">
          <div>
            <strong>
              {selectedVendorPaused
                ? "Vendor paused"
                : canOpenCart
                  ? `${cartCount} items`
                  : `Add ${formatMoney(remainingForMinimum)} more`}
            </strong>
            <span>
              {selectedVendorPaused
                ? `${activeVendor.name} is not taking orders right now.`
                : canOpenCart
                ? `${formatMoney(DELIVERY_FEE)} delivery • Review cart`
                : `Minimum order ${formatMoney(MIN_ORDER_TOTAL)}`}
            </span>
          </div>
          <button data-testid="open-cart" disabled={!canOpenCart} onClick={() => setCustomerScreen("cart")}>
            {selectedVendorPaused
              ? "Paused"
              : canOpenCart
                ? `Cart ${formatMoney(total || subtotal)}`
                : `Min ${formatMoney(MIN_ORDER_TOTAL)}`}
            <ShoppingBasket size={18} />
          </button>
        </section>
      )}
    </div>
  );
}

function VendorOnboardingView({
  catalogItems,
  existingVendors,
  onBack,
  onLogin,
  onComplete,
}: {
  catalogItems: CatalogItem[];
  existingVendors: Vendor[];
  onBack: () => void;
  onLogin: (vendorId: string) => void;
  onComplete: (profile: {
    phone: string;
    ownerName: string;
    cartName: string;
    upiId: string;
    location: VendorCurrentLocation;
    serviceRadiusKm: number;
    active: boolean;
    items: Array<{ itemId: string; price: number }>;
  }) => void;
}) {
  const [step, setStep] = useState<"otp" | "profile" | "catalog">("otp");
  const [phone, setPhone] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [otpSendCount, setOtpSendCount] = useState(0);
  const [otp, setOtp] = useState("");
  const [authError, setAuthError] = useState("");
  const [authLoading, setAuthLoading] = useState(false);
  const [confirmationResult, setConfirmationResult] = useState<ConfirmationResult | null>(null);
  const [ownerName, setOwnerName] = useState("");
  const [serviceRadiusKm, setServiceRadiusKm] = useState(DEFAULT_VENDOR_RADIUS_KM);
  const [active, setActive] = useState(true);
  const [query, setQuery] = useState("");
  const [selectedItems, setSelectedItems] = useState<Record<string, { price: string }>>({});
  const [catalogError, setCatalogError] = useState("");
  const [profileLocation, setProfileLocation] = useState<VendorCurrentLocation | null>(null);
  const [profileLocationStatus, setProfileLocationStatus] = useState<"idle" | "requesting" | "address" | "geocoding">("idle");
  const [addressError, setAddressError] = useState("");
  const [manualAddress, setManualAddress] = useState<VendorAddressInput>({
    addressLine1: "",
    addressLine2: "",
    pinCode: "",
    state: "Delhi",
  });
  const normalizedPhone = normalizePhone(phone);
  const matchedVendor = existingVendors.find((vendor) => vendor.phone === normalizedPhone);
  const profileReady = ownerName.trim().length > 1 && serviceRadiusKm > 0;
  const selectedItemCount = Object.keys(selectedItems).length;
  const catalogQuery = query.trim().toLowerCase();
  const manualLocationReady =
    manualAddress.addressLine1.trim().length > 2 &&
    manualAddress.addressLine2.trim().length > 2 &&
    /^\d{6}$/.test(manualAddress.pinCode.trim()) &&
    manualAddress.state.trim().length > 1;
  const visibleCatalogItems = catalogItems.filter((item) => {
    if (!catalogQuery) return true;
    return `${item.name} ${item.hindi}`.toLowerCase().includes(catalogQuery);
  });

  const sendOtp = async () => {
    if (normalizedPhone.length !== 10) {
      setAuthError("Enter a 10 digit phone number");
      return;
    }
    setAuthLoading(true);
    setAuthError("");
    try {
      const result = await sendPhoneOtp(getE164IndianPhone(phone), "vendor-recaptcha");
      setConfirmationResult(result);
      setOtpSent(true);
      setOtpSendCount((current) => current + 1);
      setAuthError(`${otpSendCount ? "OTP resent" : "OTP sent"} to ${formatIndianPhone(phone)}`);
    } catch (error) {
      trackError("vendor_otp_request_failed", error);
      setAuthError(formatAuthError(error));
    } finally {
      setAuthLoading(false);
    }
  };

  const verifyOtp = async () => {
    if (!/^\d{6}$/.test(otp)) {
      setAuthError("Enter a 6 digit OTP");
      return;
    }
    if (!confirmationResult) {
      setAuthError("Send OTP before verifying.");
      return;
    }
    setAuthLoading(true);
    setAuthError("");
    try {
      await verifyPhoneOtp(confirmationResult, otp);
      if (matchedVendor) {
        onLogin(matchedVendor.id);
        return;
      }
      setStep("profile");
    } catch (error) {
      trackError("vendor_otp_verify_failed", error);
      setAuthError(formatAuthError(error));
    } finally {
      setAuthLoading(false);
    }
  };

  const toggleItem = (item: CatalogItem) => {
    setSelectedItems((current) => {
      if (current[item.id] !== undefined) {
        const { [item.id]: _removed, ...rest } = current;
        return rest;
      }

      return {
        ...current,
        [item.id]: {
          price: "",
        },
      };
    });
  };

  const setOnboardingPrice = (itemId: string, price: string) => {
    setSelectedItems((current) => ({
      ...current,
      [itemId]: {
        ...(current[itemId] ?? {}),
        price,
      },
    }));
    setCatalogError("");
  };

  const complete = () => {
    const selectedEntries = Object.entries(selectedItems);
    const selectedPricesReady = selectedEntries.every(([, item]) => Number(item.price) > 0);
    if (!selectedItemCount || !profileReady || !profileLocation) return;
    if (!selectedPricesReady) {
      setCatalogError("Enter a price per kg for every selected item.");
      return;
    }
    onComplete({
      phone,
      ownerName,
      cartName: ownerName,
      upiId: "",
      location: profileLocation,
      serviceRadiusKm,
      active,
      items: selectedEntries.map(([itemId, item]) => ({ itemId, price: roundPrice(Number(item.price)) })),
    });
  };

  const continueProfile = async () => {
    if (!profileReady || profileLocationStatus === "requesting" || profileLocationStatus === "geocoding") return;
    if (profileLocation) {
      setStep("catalog");
      return;
    }

    setProfileLocationStatus("requesting");
    try {
      const coords = await getBrowserCoordinates();
      setProfileLocation(createVendorCurrentLocation(getGpsLocationLabel(coords), coords, "gps"));
      setProfileLocationStatus("idle");
      setStep("catalog");
    } catch (error) {
      trackError("vendor_onboarding_gps_failed", error);
      setProfileLocationStatus("address");
    }
  };

  const updateManualAddress = (field: keyof VendorAddressInput, value: string) => {
    setManualAddress((current) => ({ ...current, [field]: value }));
    setAddressError("");
  };

  const continueWithManualLocation = async () => {
    if (!manualLocationReady) return;
    setProfileLocationStatus("geocoding");
    setAddressError("");
    try {
      setProfileLocation(await geocodeVendorAddress(manualAddress));
      setProfileLocationStatus("idle");
      setStep("catalog");
    } catch (error) {
      trackError("vendor_onboarding_address_geocode_failed", error);
      setAddressError(error instanceof Error ? error.message : "We could not find this address. Add more detail or try GPS.");
      setProfileLocationStatus("address");
    }
  };

  return (
    <div className="screen-body onboarding-body">
      <section className="onboarding-progress" aria-label="Vendor onboarding progress">
        {["otp", "profile", "catalog"].map((item, index) => (
          <span key={item} className={step === item ? "active" : ""}>
            {index + 1}
          </span>
        ))}
      </section>

      {step === "otp" && (
        <section className="onboarding-panel">
          <div className="onboarding-heading">
            <Phone size={20} />
            <div>
              <p className="eyebrow">Vendor sign in</p>
            </div>
          </div>
          <label className="onboarding-field">
            <span>Phone number</span>
            <input
              aria-label="Vendor phone number"
              data-testid="vendor-phone"
              inputMode="tel"
              placeholder="9876543213"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
            />
          </label>
          {otpSent && (
            <label className="onboarding-field">
              <span>OTP</span>
              <input
                aria-label="Vendor OTP"
                data-testid="vendor-otp"
                inputMode="numeric"
                maxLength={6}
                placeholder="6 digit OTP"
                value={otp}
                onChange={(event) => setOtp(event.target.value)}
              />
            </label>
          )}
          {authError && <p className="form-note">{authError}</p>}
          {!isFirebaseAuthConfigured && (
            <p className="form-note">Firebase Phone Auth needs `.env.local` before real SMS can be sent.</p>
          )}
          <div id="vendor-recaptcha" />
          <div className="onboarding-actions">
            <button data-testid="send-vendor-otp" disabled={authLoading} onClick={sendOtp}>
              <KeyRound size={17} />
              {authLoading ? "Sending..." : otpSent ? "Resend OTP" : "Send OTP"}
            </button>
            <button data-testid="verify-vendor-otp" disabled={!otpSent || authLoading} onClick={verifyOtp}>
              {authLoading ? "Verifying..." : "Verify"}
              <ChevronRight size={17} />
            </button>
          </div>
          <button className="text-action" onClick={onBack}>
            Back
          </button>
        </section>
      )}

      {step === "profile" && (
        <section className="onboarding-panel">
          <div className="onboarding-heading">
            <Store size={20} />
            <div>
              <h2>Cart profile</h2>
            </div>
          </div>
          <div className="onboarding-grid">
            <label className="onboarding-field">
              <span>Owner name</span>
              <input
                data-testid="vendor-owner-name"
                placeholder="Asha Devi"
                value={ownerName}
                onChange={(event) => setOwnerName(event.target.value)}
              />
            </label>
            <label className="onboarding-field">
              <span>Delivery radius (km)</span>
              <input
                data-testid="vendor-radius"
                inputMode="decimal"
                min={MIN_VENDOR_RADIUS_KM}
                max={MAX_VENDOR_RADIUS_KM}
                step="0.25"
                type="number"
                value={serviceRadiusKm}
                onChange={(event) => setServiceRadiusKm(Number(event.target.value || 0))}
              />
            </label>
            <button
              className={active ? "setup-toggle on" : "setup-toggle"}
              data-testid="vendor-active"
              onClick={() => setActive(!active)}
            >
              {active ? <ShieldCheck size={17} /> : <PauseCircle size={17} />}
              {active ? "Taking orders" : "Paused"}
            </button>
          </div>
          {(profileLocationStatus === "address" || profileLocationStatus === "geocoding") && (
            <section className="manual-location-panel onboarding-location-fallback" aria-label="Manual setup location">
              <div>
                <p className="eyebrow">GPS unavailable</p>
                <h2>Enter cart address</h2>
              </div>
              <label className="onboarding-field">
                <span>Address line 1</span>
                <input
                  data-testid="vendor-setup-address-line-1"
                  placeholder="Shop no., street, market"
                  value={manualAddress.addressLine1}
                  onChange={(event) => updateManualAddress("addressLine1", event.target.value)}
                />
              </label>
              <label className="onboarding-field">
                <span>Address line 2</span>
                <input
                  data-testid="vendor-setup-address-line-2"
                  placeholder="Area or locality"
                  value={manualAddress.addressLine2}
                  onChange={(event) => updateManualAddress("addressLine2", event.target.value)}
                />
              </label>
              <div className="manual-address-grid">
                <label className="onboarding-field">
                  <span>PIN code</span>
                  <input
                    data-testid="vendor-setup-pin-code"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="110024"
                    value={manualAddress.pinCode}
                    onChange={(event) => updateManualAddress("pinCode", event.target.value)}
                  />
                </label>
                <label className="onboarding-field">
                  <span>State</span>
                  <select
                    data-testid="vendor-setup-state"
                    value={manualAddress.state}
                    onChange={(event) => updateManualAddress("state", event.target.value)}
                  >
                    {indianStateOptions.map((state) => (
                      <option key={state} value={state}>
                        {state}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {addressError && <p className="form-error">{addressError}</p>}
              <button
                data-testid="vendor-setup-confirm-manual-location"
                disabled={!manualLocationReady || profileLocationStatus === "geocoding"}
                onClick={continueWithManualLocation}
              >
                <MapPin size={17} />
                {profileLocationStatus === "geocoding" ? "Finding address" : "Continue"}
              </button>
            </section>
          )}
          <div className="onboarding-actions">
            <button onClick={() => setStep("otp")}>Back</button>
            <button
              data-testid="save-vendor-profile"
              disabled={!profileReady || profileLocationStatus === "requesting" || profileLocationStatus === "geocoding"}
              onClick={continueProfile}
            >
              {profileLocationStatus === "requesting" ? "Finding location" : "Continue"}
              <ChevronRight size={17} />
            </button>
          </div>
        </section>
      )}

      {step === "catalog" && (
        <section className="onboarding-panel catalog-panel">
          <div className="onboarding-heading">
            <PackagePlus size={20} />
            <div>
              <p className="eyebrow">Starter inventory</p>
              <h2>Add first items</h2>
            </div>
          </div>
          <label className="search-box onboarding-search">
            <Search size={17} />
            <input
              aria-label="Search onboarding catalog"
              placeholder="Search tomato, banana..."
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <section className="setup-catalog" aria-label="Vendor starter catalog">
            {visibleCatalogItems.map((item) => {
              const selectedItem = selectedItems[item.id];
              const isSelected = selectedItem !== undefined;
              return (
                <article className={isSelected ? "setup-item selected" : "setup-item"} key={item.id}>
                  <button data-testid={`setup-item-${item.id}`} onClick={() => toggleItem(item)}>
                    <span className="catalog-dot" style={{ background: item.accent }} />
                    <span>
                      <strong>{item.hindi}</strong>
                      <small>
                        {item.name}
                        {isSelected && selectedItem.price.trim() ? ` • ${formatMoney(Number(selectedItem.price))}/kg` : ""}
                      </small>
                    </span>
                    {isSelected && <Check size={17} />}
                  </button>
                  {isSelected && (
                    <div className="setup-item-controls price-only">
                      <label className="edit-field compact-field">
                        <span>₹/kg</span>
                        <input
                          data-testid={`setup-price-${item.id}`}
                          inputMode="numeric"
                          min="0"
                          type="number"
                          value={selectedItem.price}
                          onChange={(event) => setOnboardingPrice(item.id, event.target.value)}
                        />
                      </label>
                    </div>
                  )}
                </article>
              );
            })}
          </section>
          <div className="setup-footer">
            <span>{selectedItemCount} selected</span>
            <div className="onboarding-actions">
              <button onClick={() => setStep("profile")}>Back</button>
              <button
                data-testid="finish-vendor-onboarding"
                disabled={!selectedItemCount}
                onClick={complete}
              >
                Go live
                <ChevronRight size={17} />
              </button>
            </div>
          </div>
          {catalogError && <p className="form-error">{catalogError}</p>}
        </section>
      )}
    </div>
  );
}

function VendorView({
  orders,
  vendor,
  updateOrder,
  vendorOpen,
  setVendorOpen,
  setVendorManualLocation,
  setVendorRadius,
  setPriceValue,
  setAvailabilityValue,
  catalogItems,
  selectedItemIds,
  addCatalogItem,
}: {
  orders: Order[];
  vendor: LiveVendor;
  updateOrder: (id: string, status: OrderStatus) => void;
  vendorOpen: boolean;
  setVendorOpen: (open: boolean) => Promise<boolean>;
  setVendorManualLocation: (areaLabel: string, coords: Coordinates) => void;
  setVendorRadius: (radiusKm: number) => void;
  setPriceValue: (vendorId: string, itemId: string, value: number) => void;
  setAvailabilityValue: (vendorId: string, itemId: string, value: boolean) => void;
  catalogItems: CatalogItem[];
  selectedItemIds: string[];
  addCatalogItem: (itemId: string, price: number) => void;
}) {
  const [addingItem, setAddingItem] = useState(false);
  const [addQuery, setAddQuery] = useState("");
  const [draftItemId, setDraftItemId] = useState("");
  const [draftPrice, setDraftPrice] = useState("");
  const [locationStatus, setLocationStatus] = useState<"idle" | "requesting" | "manual">("idle");
  const [manualAreaLabel, setManualAreaLabel] = useState(vendor.area);
  const [manualLat, setManualLat] = useState(String(vendor.coords.lat));
  const [manualLng, setManualLng] = useState(String(vendor.coords.lng));
  const vendorOrders = orders.filter((order) => order.vendorId === vendor.id);
  const todayOrders = vendorOrders.filter((order) => isTodayLocal(order.createdAt));
  const activeOrders = vendorOrders.filter(
    (order) => order.status !== "rejected" && order.status !== "delivered"
  );
  const todayActiveOrders = todayOrders.filter((order) => order.status !== "rejected" && order.status !== "delivered");
  const completedOrders = vendorOrders.filter((order) => order.status === "delivered" && isTodayLocal(order.completedAt));
  const newOrderCount = todayActiveOrders.filter((order) => order.status === "new").length;
  const todayBookedSales = todayOrders.reduce(
    (sum, order) => (order.status !== "new" && order.status !== "rejected" ? sum + order.total : sum),
    0
  );
  const draftItem = catalogItems.find((item) => item.id === draftItemId);
  const currentLocation =
    vendor.currentLocation ?? createVendorCurrentLocation(vendor.area, vendor.coords, "manual", vendor.onboardedAt);
  const currentLocationLabel = getVendorLocationDisplayLabel(currentLocation);
  const catalogQuery = addQuery.trim().toLowerCase();
  const manualLatValue = Number(manualLat);
  const manualLngValue = Number(manualLng);
  const draftPriceValue = Number(draftPrice);
  const addItemReady =
    Boolean(draftItem) &&
    draftPrice.trim() !== "" &&
    Number.isFinite(draftPriceValue) &&
    draftPriceValue > 0;
  const manualLocationReady =
    manualAreaLabel.trim().length > 1 &&
    Number.isFinite(manualLatValue) &&
    Number.isFinite(manualLngValue);
  const addableItems = catalogItems.filter((item) => {
    if (selectedItemIds.includes(item.id)) return false;
    if (!catalogQuery) return true;
    return `${item.name} ${item.hindi}`.toLowerCase().includes(catalogQuery);
  });

  const startAddingItem = (item: CatalogItem) => {
    setDraftItemId(item.id);
    setDraftPrice("");
  };

  const confirmAddItem = () => {
    if (!draftItem || !addItemReady) return;
    addCatalogItem(draftItem.id, draftPriceValue);
    setAddingItem(false);
    setAddQuery("");
    setDraftItemId("");
    setDraftPrice("");
  };

  const toggleVendorOpen = async () => {
    if (vendorOpen) {
      await setVendorOpen(false);
      setLocationStatus("idle");
      return;
    }

    setLocationStatus("requesting");
    const opened = await setVendorOpen(true);
    setLocationStatus(opened ? "idle" : "manual");
  };

  const confirmManualLocation = () => {
    if (!manualLocationReady) return;
    setVendorManualLocation(manualAreaLabel.trim(), { lat: manualLatValue, lng: manualLngValue });
    setLocationStatus("idle");
  };

  if (addingItem) {
    return (
      <div className="screen-body vendor-body add-item-body">
        <section className="add-item-header">
          <button onClick={() => setAddingItem(false)}>
            <ChevronRight size={17} />
            Back
          </button>
          <div>
            <p className="eyebrow">Inventory</p>
            <h2>Add new item</h2>
          </div>
        </section>

        <label className="search-box">
          <Search size={17} />
          <input
            placeholder="Search onion, avocado..."
            aria-label="Search item to add"
            value={addQuery}
            onChange={(event) => setAddQuery(event.target.value)}
          />
        </label>

        <section className="addable-list" aria-label="Items available to add">
          {addableItems.map((item) => (
            <button
              className={draftItemId === item.id ? "addable-row selected" : "addable-row"}
              data-testid={`add-item-${item.id}`}
              key={item.id}
              onClick={() => startAddingItem(item)}
            >
              <span className="catalog-dot" style={{ background: item.accent }} />
              <span>
                <strong>{item.hindi}</strong>
                <small>{item.name}</small>
              </span>
              {draftItemId === item.id && <Check size={17} />}
            </button>
          ))}
        </section>

        {draftItem && (
          <section className="add-item-form">
            <div>
              <strong>{draftItem.hindi}</strong>
              <span>{draftItem.name}</span>
            </div>
            <label className="edit-field">
              <span>Price / kg</span>
              <input
                data-testid="new-item-price"
                inputMode="numeric"
                min="0"
                type="number"
                value={draftPrice}
                onChange={(event) => setDraftPrice(event.target.value)}
              />
            </label>
            <button data-testid="confirm-add-item" disabled={!addItemReady} onClick={confirmAddItem}>
              <PackagePlus size={17} />
              Add item
            </button>
          </section>
        )}
      </div>
    );
  }

  return (
    <div className="screen-body vendor-body">
      <section className="vendor-status">
        <button
          className={vendorOpen ? "online" : "paused"}
          data-testid="vendor-status-toggle"
          disabled={locationStatus === "requesting"}
          onClick={toggleVendorOpen}
        >
          {vendorOpen ? <ShieldCheck size={20} /> : locationStatus === "requesting" ? <LocateFixed size={20} /> : <PauseCircle size={20} />}
          <span>
              <strong>
                {vendorOpen ? "Taking orders" : locationStatus === "requesting" ? "Finding location" : "Paused"}
              </strong>
              <small>{vendorOpen ? currentLocationLabel : vendor.name}</small>
          </span>
        </button>
      </section>

      <section className="vendor-location-card" aria-label="Current cart location">
        <div>
          <p className="eyebrow">Current location</p>
          <h2>{currentLocationLabel}</h2>
          <span>
            {currentLocation.source === "gps" ? "GPS" : "Manual"} • {new Date(currentLocation.updatedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
          </span>
        </div>
        <div className="mini-stepper radius-stepper" aria-label="Delivery radius">
          <button
            data-testid="vendor-radius-minus"
            onClick={() => setVendorRadius(vendor.serviceRadiusKm - STEP)}
            aria-label="Decrease delivery radius"
          >
            <Minus size={15} />
          </button>
          <label className="edit-field radius-field">
            <span>Delivery km</span>
            <input
              data-testid="vendor-live-radius"
              inputMode="decimal"
              min={MIN_VENDOR_RADIUS_KM}
              max={MAX_VENDOR_RADIUS_KM}
              step="0.25"
              type="number"
              value={vendor.serviceRadiusKm}
              onChange={(event) => setVendorRadius(Number(event.target.value || 0))}
            />
          </label>
          <button
            data-testid="vendor-radius-plus"
            onClick={() => setVendorRadius(vendor.serviceRadiusKm + STEP)}
            aria-label="Increase delivery radius"
          >
            <Plus size={15} />
          </button>
        </div>
      </section>

      {locationStatus === "manual" && (
        <section className="manual-location-panel" aria-label="Manual cart location">
          <div>
            <p className="eyebrow">GPS unavailable</p>
            <h2>Enter current cart location</h2>
          </div>
          <label className="edit-field">
            <span>Landmark</span>
            <input
              data-testid="vendor-manual-area"
              value={manualAreaLabel}
              onChange={(event) => setManualAreaLabel(event.target.value)}
            />
          </label>
          <div className="manual-location-grid">
            <label className="edit-field">
              <span>Lat</span>
              <input
                data-testid="vendor-manual-lat"
                inputMode="decimal"
                value={manualLat}
                onChange={(event) => setManualLat(event.target.value)}
              />
            </label>
            <label className="edit-field">
              <span>Lng</span>
              <input
                data-testid="vendor-manual-lng"
                inputMode="decimal"
                value={manualLng}
                onChange={(event) => setManualLng(event.target.value)}
              />
            </label>
          </div>
          <button data-testid="vendor-confirm-manual-location" disabled={!manualLocationReady} onClick={confirmManualLocation}>
            <MapPin size={17} />
            Go live here
          </button>
        </section>
      )}

      <section className="section-heading">
        <div>
          <h2>Active orders</h2>
        </div>
        <span>{activeOrders.length}</span>
      </section>

      <section className="order-stack" aria-label="Incoming orders">
        {activeOrders.length ? (
          activeOrders.map((order) => (
            <OrderCard
              key={order.id}
              order={order}
              updateOrder={updateOrder}
            />
          ))
        ) : (
          <div className="empty-state">
            <Check size={18} />
            All clear
          </div>
        )}
      </section>

      <section className="section-heading">
        <div>
          <h2>Inventory</h2>
        </div>
      </section>

      <section className="inventory-list" aria-label="Inventory">
        {vendor.items.map((item) => {
          const isAvailable = item.available;
          return (
            <article className="inventory-row" key={item.id}>
              <div className="inventory-copy">
                <strong>{item.hindi}</strong>
                <span>{item.name}</span>
              </div>
              <div className="inventory-actions">
                <button
                  className={isAvailable ? "stock-toggle on" : "stock-toggle"}
                  data-testid={`availability-${item.id}`}
                  onClick={() => setAvailabilityValue(vendor.id, item.id, !isAvailable)}
                >
                  {isAvailable ? "On" : "Off"}
                </button>
                <div className="mini-stepper inventory-stepper" aria-label={`${item.name} price`}>
                  <button
                    data-testid={`price-${item.id}-minus`}
                    onClick={() => setPriceValue(vendor.id, item.id, item.price - 1)}
                    aria-label={`Decrease ${item.name} price`}
                  >
                    <Minus size={15} />
                  </button>
                  <label className="edit-field compact-field">
                    <span>₹/kg</span>
                    <input
                      data-testid={`price-${item.id}-input`}
                      inputMode="numeric"
                      min="0"
                      type="number"
                      value={item.price}
                      onChange={(event) =>
                        setPriceValue(vendor.id, item.id, Number(event.target.value || 0))
                      }
                    />
                  </label>
                  <button
                    data-testid={`price-${item.id}-plus`}
                    onClick={() => setPriceValue(vendor.id, item.id, item.price + 1)}
                    aria-label={`Increase ${item.name} price`}
                  >
                    <Plus size={15} />
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </section>

      <button className="add-item-button" data-testid="open-add-item" onClick={() => setAddingItem(true)}>
        <PackagePlus size={18} />
        Add new item
      </button>

      <section className="vendor-metric-row bottom" aria-label="Today vendor summary">
        <div>
          <IndianRupee size={17} />
          <strong>{formatMoney(todayBookedSales)}</strong>
          <span>Booked today</span>
        </div>
        <div>
          <Clock3 size={17} />
          <strong>{todayActiveOrders.length}</strong>
          <span>Active today</span>
        </div>
        <div>
          <Navigation size={17} />
          <strong>{newOrderCount}</strong>
          <span>New today</span>
        </div>
      </section>

      {!!completedOrders.length && (
        <>
          <section className="section-heading">
            <div>
              <p className="eyebrow">Done today</p>
              <h2>Delivered</h2>
            </div>
          </section>
          <section className="accepted-list">
            {completedOrders.map((order) => (
              <article key={order.id}>
                <span>{order.customer}</span>
                <strong>{formatMoney(order.total)}</strong>
                <small>{order.distanceKm} km away</small>
              </article>
            ))}
          </section>
        </>
      )}
    </div>
  );
}

function OrderCard({
  order,
  updateOrder,
}: {
  order: Order;
  updateOrder: (id: string, status: OrderStatus) => void;
}) {
  const nextStep = nextOrderStep(order.status);
  const customerPhone = order.customerPhone || getCustomerPhoneByName(order.customer);

  return (
    <article className="order-card">
      <div className="order-top">
        <div>
          <strong>{order.customer}</strong>
          <span>{order.distanceKm} km • {order.note}</span>
        </div>
        <div className="order-top-actions">
          <a
            className="call-customer"
            data-testid={`order-${order.id}-call`}
            href={`tel:${customerPhone}`}
            aria-label={`Call ${order.customer}`}
          >
            <Phone size={16} />
            Call
          </a>
          <b>{formatMoney(order.total)}</b>
        </div>
      </div>
      <div className="order-badges">
        <span className={`status-badge ${order.status}`}>{formatStatus(order.status)}</span>
        <span className={`status-badge acceptance-${order.vendorAcceptanceState}`}>
          {order.vendorAcceptanceState.replace("-", " ")}
        </span>
        <span className={`status-badge payment-${order.paymentStatus}`}>
          {formatPaymentMethod(order.paymentMethod)} • {order.paymentStatus}
        </span>
      </div>
      <ul>
        {order.items.map((item) => (
          <li key={`${order.id}-${item.name}`}>
            <span>{item.name} ({item.hindi})</span>
            <strong>{formatQty(item.qty)}</strong>
          </li>
        ))}
      </ul>
      {order.status === "new" ? (
        <div className="order-actions">
          <button className="reject" data-testid={`order-${order.id}-reject`} onClick={() => updateOrder(order.id, "rejected")}>
            <X size={17} />
            Nahi hain
          </button>
          <button className="accept" data-testid={`order-${order.id}-accept`} onClick={() => updateOrder(order.id, "accepted")}>
            <Check size={17} />
            Accept
          </button>
        </div>
      ) : (
        <div className="order-actions single">
          {nextStep ? (
            <button className="accept" data-testid={`order-${order.id}-next`} onClick={() => updateOrder(order.id, nextStep.status)}>
              <Truck size={17} />
              {nextStep.label}
            </button>
          ) : (
            <button className="accept" disabled>
              <Check size={17} />
              Complete
            </button>
          )}
        </div>
      )}
    </article>
  );
}

export default App;
