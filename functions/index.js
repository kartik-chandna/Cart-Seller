const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { onDocumentWritten } = require("firebase-functions/v2/firestore");
const { defineSecret } = require("firebase-functions/params");
const logger = require("firebase-functions/logger");
const admin = require("firebase-admin");

admin.initializeApp();

const db = admin.firestore();
const DELIVERY_FEE = 5;
const MIN_ORDER_TOTAL = 150;
const googleMapsApiKey = defineSecret("GOOGLE_MAPS_API_KEY");

const roundMoney = (value) => Math.round(Number(value || 0));

const getFiniteCoordinate = (value) => {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : null;
};

const getValidatedCoords = (value) => {
  const lat = getFiniteCoordinate(value?.lat);
  const lng = getFiniteCoordinate(value?.lng);
  if (lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
};

exports.geocodeAddress = onCall({ secrets: [googleMapsApiKey] }, async (request) => {
  if (!request.auth) {
    logger.warn("geocodeAddress rejected unauthenticated request");
    throw new HttpsError("unauthenticated", "Sign in before looking up an address.");
  }

  const address = String(request.data?.address || "").trim();
  if (address.length < 8 || address.length > 300) {
    logger.warn("geocodeAddress invalid address", { uid: request.auth.uid, addressLength: address.length });
    throw new HttpsError("invalid-argument", "Enter a complete address.");
  }

  const apiKey = googleMapsApiKey.value();
  if (!apiKey) {
    logger.error("geocodeAddress missing GOOGLE_MAPS_API_KEY secret");
    throw new HttpsError("failed-precondition", "Address lookup is not configured.");
  }

  const params = new URLSearchParams({
    address,
    components: "country:IN",
    key: apiKey,
  });
  const response = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?${params.toString()}`, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    logger.error("geocodeAddress transport failed", { uid: request.auth.uid, status: response.status });
    throw new HttpsError("unavailable", "Address lookup failed.");
  }

  const data = await response.json();
  if (data.status === "ZERO_RESULTS") {
    throw new HttpsError("not-found", "We could not find this address. Add a shop number, landmark, area, or PIN code.");
  }
  if (data.status !== "OK") {
    logger.error("geocodeAddress provider failed", {
      uid: request.auth.uid,
      providerStatus: data.status,
      providerMessage: data.error_message || "",
    });
    throw new HttpsError("unavailable", "Address lookup failed.");
  }

  const result = data.results?.[0];
  const lat = getFiniteCoordinate(result?.geometry?.location?.lat);
  const lng = getFiniteCoordinate(result?.geometry?.location?.lng);
  if (lat === null || lng === null) {
    logger.error("geocodeAddress missing coordinates", { uid: request.auth.uid });
    throw new HttpsError("data-loss", "Address lookup did not return coordinates.");
  }

  logger.info("geocodeAddress resolved", {
    uid: request.auth.uid,
    locationType: result?.geometry?.location_type || "",
    partialMatch: Boolean(result?.partial_match),
  });
  return {
    areaLabel: result?.formatted_address || address,
    coords: { lat, lng },
    locationType: result?.geometry?.location_type || "",
    partialMatch: Boolean(result?.partial_match),
  };
});

exports.getDeliveryDistances = onCall({ secrets: [googleMapsApiKey] }, async (request) => {
  if (!request.auth) {
    logger.warn("getDeliveryDistances rejected unauthenticated request");
    throw new HttpsError("unauthenticated", "Sign in before checking delivery distance.");
  }

  const customerCoords = getValidatedCoords(request.data?.customerCoords);
  const vendors = Array.isArray(request.data?.vendors) ? request.data.vendors : [];
  if (!customerCoords || vendors.length < 1 || vendors.length > 25) {
    logger.warn("getDeliveryDistances invalid argument", {
      uid: request.auth.uid,
      vendorCount: vendors.length,
      hasCustomerCoords: Boolean(customerCoords),
    });
    throw new HttpsError("invalid-argument", "Customer location and 1-25 vendors are required.");
  }

  const normalizedVendors = vendors.map((vendor) => ({
    id: String(vendor?.id || ""),
    coords: getValidatedCoords(vendor?.coords),
  }));
  if (normalizedVendors.some((vendor) => !vendor.id || !vendor.coords)) {
    throw new HttpsError("invalid-argument", "Every vendor must include an id and coordinates.");
  }

  const apiKey = googleMapsApiKey.value();
  if (!apiKey) {
    logger.error("getDeliveryDistances missing GOOGLE_MAPS_API_KEY secret");
    throw new HttpsError("failed-precondition", "Delivery distance lookup is not configured.");
  }

  const response = await fetch("https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask": "originIndex,destinationIndex,distanceMeters,duration,status,condition",
    },
    body: JSON.stringify({
      origins: normalizedVendors.map((vendor) => ({
        waypoint: {
          location: {
            latLng: {
              latitude: vendor.coords.lat,
              longitude: vendor.coords.lng,
            },
          },
        },
      })),
      destinations: [
        {
          waypoint: {
            location: {
              latLng: {
                latitude: customerCoords.lat,
                longitude: customerCoords.lng,
              },
            },
          },
        },
      ],
      travelMode: "DRIVE",
      routingPreference: "TRAFFIC_UNAWARE",
    }),
  });

  if (!response.ok) {
    logger.error("getDeliveryDistances transport failed", { uid: request.auth.uid, status: response.status });
    throw new HttpsError("unavailable", "Delivery distance lookup failed.");
  }

  const routeElements = await response.json();
  const distances = {};
  for (const element of Array.isArray(routeElements) ? routeElements : []) {
    if (element?.destinationIndex !== 0) continue;
    const vendor = normalizedVendors[element.originIndex];
    const distanceMeters = getFiniteCoordinate(element?.distanceMeters);
    if (!vendor || distanceMeters === null) continue;
    distances[vendor.id] = {
      distanceKm: Math.round((distanceMeters / 1000) * 100) / 100,
      distanceMeters,
      duration: element?.duration || "",
      condition: element?.condition || "",
    };
  }

  logger.info("getDeliveryDistances resolved", {
    uid: request.auth.uid,
    requestedVendors: normalizedVendors.length,
    resolvedVendors: Object.keys(distances).length,
  });
  return { distances };
});

exports.createOrder = onCall(async (request) => {
  if (!request.auth) {
    logger.warn("createOrder rejected unauthenticated request");
    throw new HttpsError("unauthenticated", "Sign in before placing an order.");
  }

  const { vendorId, items, paymentMethod, deliveryAddress, customerCoords } = request.data || {};
  if (!vendorId || !Array.isArray(items) || !items.length) {
    logger.warn("createOrder invalid argument", { uid: request.auth.uid, vendorId, itemCount: items?.length || 0 });
    throw new HttpsError("invalid-argument", "Vendor and at least one item are required.");
  }
  if (!["upi-at-door", "cash-on-delivery"].includes(paymentMethod)) {
    logger.warn("createOrder unsupported payment method", { uid: request.auth.uid, vendorId, paymentMethod });
    throw new HttpsError("invalid-argument", "Unsupported payment method.");
  }

  const customerId = request.auth.uid;
  const vendorRef = db.collection("vendors").doc(vendorId);
  const customerRef = db.collection("customers").doc(customerId);
  const [vendorSnap, customerSnap] = await Promise.all([vendorRef.get(), customerRef.get()]);
  if (!vendorSnap.exists || vendorSnap.get("active") !== true) {
    logger.warn("createOrder vendor unavailable", { customerId, vendorId, vendorExists: vendorSnap.exists });
    throw new HttpsError("failed-precondition", "Vendor is not taking orders.");
  }
  if (!customerSnap.exists) {
    logger.warn("createOrder missing customer profile", { customerId, vendorId });
    throw new HttpsError("failed-precondition", "Customer profile is required.");
  }

  const itemSnapshots = [];
  let subtotal = 0;

  for (const line of items) {
    const itemId = String(line.itemId || "");
    const qty = Number(line.qty || 0);
    if (!itemId || qty <= 0) {
      throw new HttpsError("invalid-argument", "Invalid cart item.");
    }
    const inventorySnap = await db.collection("inventory").doc(`${vendorId}_${itemId}`).get();
    if (!inventorySnap.exists || inventorySnap.get("available") !== true) {
      logger.warn("createOrder item unavailable", { customerId, vendorId, itemId, inventoryExists: inventorySnap.exists });
      throw new HttpsError("failed-precondition", "One or more items are unavailable.");
    }
    const price = roundMoney(inventorySnap.get("price"));
    const lineTotal = roundMoney(price * qty);
    subtotal += lineTotal;
    itemSnapshots.push({
      itemId,
      name: inventorySnap.get("name") || itemId,
      hindi: inventorySnap.get("hindi") || "",
      qty,
      price,
      lineTotal,
    });
  }

  const total = subtotal + DELIVERY_FEE;
  if (total < MIN_ORDER_TOTAL) {
    logger.warn("createOrder minimum total not reached", { customerId, vendorId, subtotal, total });
    throw new HttpsError("failed-precondition", "Minimum order total not reached.");
  }

  const now = admin.firestore.FieldValue.serverTimestamp();
  const orderRef = db.collection("orders").doc();
  const paymentRef = db.collection("payments").doc(`payment-${orderRef.id}`);
  const notificationRef = db.collection("notifications").doc();
  const auditRef = db.collection("audit_events").doc();

  const batch = db.batch();
  batch.set(orderRef, {
    customerId,
    customerPhone: customerSnap.get("phone") || "",
    customerName: customerSnap.get("name") || "",
    vendorId,
    vendorName: vendorSnap.get("cartName") || vendorSnap.get("name") || "",
    items: itemSnapshots,
    deliveryAddress,
    customerCoords,
    subtotal,
    deliveryFee: DELIVERY_FEE,
    total,
    paymentMethod,
    paymentStatus: "pending",
    status: "new",
    vendorAcceptanceState: "awaiting-vendor",
    createdAt: now,
    updatedAt: now,
  });
  batch.set(paymentRef, {
    orderId: orderRef.id,
    customerId,
    vendorId,
    method: paymentMethod,
    status: "pending",
    amount: total,
    createdAt: now,
  });
  batch.set(notificationRef, {
    audience: "vendor",
    recipientId: vendorId,
    title: "New doorstep payment order",
    body: `${customerSnap.get("name") || "Customer"} chose ${paymentMethod} for ₹${total}.`,
    entityId: orderRef.id,
    read: false,
    createdAt: now,
  });
  batch.set(auditRef, {
    type: "order-created",
    entityType: "order",
    entityId: orderRef.id,
    actor: customerId,
    summary: `${orderRef.id} placed for ₹${total}`,
    createdAt: now,
  });

  await batch.commit();
  logger.info("createOrder committed", {
    orderId: orderRef.id,
    customerId,
    vendorId,
    itemCount: itemSnapshots.length,
    paymentMethod,
    total,
  });
  return { orderId: orderRef.id, total, deliveryFee: DELIVERY_FEE };
});

exports.updateVendorReviewAggregate = onDocumentWritten("reviews/{reviewId}", async (event) => {
  const vendorId = event.data.after.exists
    ? event.data.after.get("vendorId")
    : event.data.before.get("vendorId");
  if (!vendorId) return;

  const reviews = await db.collection("reviews").where("vendorId", "==", vendorId).get();
  const count = reviews.size;
  const ratingSum = reviews.docs.reduce((sum, review) => sum + Number(review.get("rating") || 0), 0);
  const averageRating = count ? Math.round((ratingSum / count) * 10) / 10 : 0;

  await db.collection("vendors").doc(vendorId).set(
    {
      averageRating,
      reviewCount: count,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
});
