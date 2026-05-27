const toRadians = (degrees) => (degrees * Math.PI) / 180;

const getDistanceKm = (from, to) => {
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

const canDeliver = ({ customer, vendor, maxRangeKm }) =>
  vendor.open &&
  getDistanceKm(customer, vendor.coords) <= maxRangeKm &&
  getDistanceKm(customer, vendor.coords) <= vendor.serviceRadiusKm;

const DELIVERY_FEE = 5;
const calculateTotal = (subtotal) => subtotal + DELIVERY_FEE;
const offsetNorth = (origin, distanceKm) => ({
  lat: origin.lat + distanceKm / 111.32,
  lng: origin.lng,
});

const samples = {
  lajpat: { lat: 28.5708, lng: 77.2433 },
  saket: { lat: 28.5206, lng: 77.2015 },
  vendorNearNorth: { lat: 28.5749, lng: 77.2398 },
  vendorNearSouth: { lat: 28.5628, lng: 77.2503 },
  customerWithinRadius: null,
  customerOutsideRadius: null,
};

samples.customerWithinRadius = offsetNorth(samples.lajpat, 0.3);
samples.customerOutsideRadius = offsetNorth(samples.lajpat, 1);

const nearbyVendor = {
  coords: samples.vendorNearNorth,
  open: true,
  serviceRadiusKm: 2,
};

const halfKmVendor = {
  coords: samples.lajpat,
  open: true,
  serviceRadiusKm: 0.5,
};

const assertions = [
  {
    name: "North vendor is inside 2 km from Lajpat Nagar",
    pass: getDistanceKm(samples.lajpat, samples.vendorNearNorth) < 2,
  },
  {
    name: "South vendor is inside 2 km from Lajpat Nagar",
    pass: getDistanceKm(samples.lajpat, samples.vendorNearSouth) < 2,
  },
  {
    name: "North vendor is outside 2 km from Saket",
    pass: getDistanceKm(samples.saket, samples.vendorNearNorth) > 2,
  },
  {
    name: "Open nearby vendor can deliver",
    pass: canDeliver({ customer: samples.lajpat, vendor: nearbyVendor, maxRangeKm: 2 }),
  },
  {
    name: "Paused nearby vendor cannot deliver",
    pass: !canDeliver({
      customer: samples.lajpat,
      vendor: { ...nearbyVendor, open: false },
      maxRangeKm: 2,
    }),
  },
  {
    name: "Vendor outside 2 km is excluded even if open",
    pass: !canDeliver({
      customer: samples.lajpat,
      vendor: {
        coords: { lat: 28.5516, lng: 77.2632 },
        open: true,
        serviceRadiusKm: 5,
      },
      maxRangeKm: 2,
    }),
  },
  {
    name: "Every order uses fixed ₹5 delivery fee",
    pass: calculateTotal(150) === 155 && calculateTotal(0) === 5,
  },
  {
    name: "Vendor with 0.5 km radius is visible to customer 0.3 km away",
    pass: canDeliver({ customer: samples.customerWithinRadius, vendor: halfKmVendor, maxRangeKm: 5 }),
  },
  {
    name: "Vendor with 0.5 km radius is hidden from customer 1 km away",
    pass: !canDeliver({ customer: samples.customerOutsideRadius, vendor: halfKmVendor, maxRangeKm: 5 }),
  },
];

const failed = assertions.filter((assertion) => !assertion.pass);

if (failed.length) {
  failed.forEach((assertion) => console.error(`FAIL ${assertion.name}`));
  process.exit(1);
}

assertions.forEach((assertion) => console.log(`PASS ${assertion.name}`));
