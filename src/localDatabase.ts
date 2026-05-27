export type NotificationChannel = "email" | "whatsapp" | "push";

export type NotificationChannelSetting = {
  channel: NotificationChannel;
  enabled: boolean;
  destination: string;
};

export type PaymentRecord = {
  id: string;
  orderId: string;
  vendorId: string;
  customerName: string;
  method: string;
  status: string;
  amount: number;
  reference: string;
  createdAt: string;
  collectedAt?: string;
};

export type IssueEvent = {
  id: string;
  severity: "info" | "warning" | "critical";
  status: "open" | "acknowledged" | "resolved";
  source: string;
  entityId: string;
  title: string;
  detail: string;
  notifiedChannels: NotificationChannel[];
  createdAt: string;
};

export type CartSellerDatabase<TCustomer, TVendor, TOrder, TReview, TAuditEvent, TNotification> = {
  schemaVersion: 1;
  customers: TCustomer[];
  vendors: TVendor[];
  orders: TOrder[];
  reviews: TReview[];
  payments: PaymentRecord[];
  issueEvents: IssueEvent[];
  auditEvents: TAuditEvent[];
  notifications: TNotification[];
  notificationSettings: NotificationChannelSetting[];
};

const DATABASE_KEY = "gully-cart-local-database";

export const defaultNotificationSettings: NotificationChannelSetting[] = [
  { channel: "email", enabled: false, destination: "" },
  { channel: "whatsapp", enabled: false, destination: "" },
  { channel: "push", enabled: true, destination: "Admin browser" },
];

export const loadCartSellerDatabase = <TCustomer, TVendor, TOrder, TReview, TAuditEvent, TNotification>(
  seed: CartSellerDatabase<TCustomer, TVendor, TOrder, TReview, TAuditEvent, TNotification>
): CartSellerDatabase<TCustomer, TVendor, TOrder, TReview, TAuditEvent, TNotification> => {
  if (typeof window === "undefined" || !window.localStorage) return seed;
  try {
    const stored = window.localStorage.getItem(DATABASE_KEY);
    if (!stored) return seed;
    const parsed = JSON.parse(stored) as Partial<
      CartSellerDatabase<TCustomer, TVendor, TOrder, TReview, TAuditEvent, TNotification>
    >;

    return {
      ...seed,
      ...parsed,
      schemaVersion: 1,
      customers: parsed.customers ?? seed.customers,
      vendors: parsed.vendors ?? seed.vendors,
      orders: parsed.orders ?? seed.orders,
      reviews: parsed.reviews ?? seed.reviews,
      payments: parsed.payments ?? seed.payments,
      issueEvents: parsed.issueEvents ?? seed.issueEvents,
      auditEvents: parsed.auditEvents ?? seed.auditEvents,
      notifications: parsed.notifications ?? seed.notifications,
      notificationSettings: parsed.notificationSettings ?? seed.notificationSettings,
    };
  } catch {
    return seed;
  }
};

export const saveCartSellerDatabase = <TCustomer, TVendor, TOrder, TReview, TAuditEvent, TNotification>(
  database: CartSellerDatabase<TCustomer, TVendor, TOrder, TReview, TAuditEvent, TNotification>
) => {
  if (typeof window === "undefined" || !window.localStorage) return;
  window.localStorage.setItem(DATABASE_KEY, JSON.stringify(database));
};
