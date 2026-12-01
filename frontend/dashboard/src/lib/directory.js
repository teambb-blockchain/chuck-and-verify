// The portal's public business directory: names and places by wallet
// (GET /api/directory). Used to pick a shipment's receiver by name and to
// say whose wallet an address is. Loaded once per page; an empty list when
// the server can't be reached, so forms still accept a typed address.

let directory = null;

export function loadDirectory() {
  directory ??= fetch("/api/directory", { credentials: "same-origin" })
    .then((r) => (r.ok ? r.json() : { businesses: [] }))
    .then((data) => (Array.isArray(data.businesses) ? data.businesses : []))
    .catch(() => []);
  return directory;
}

export function findBusiness(businesses, address) {
  const a = String(address || "").trim().toLowerCase();
  return a ? businesses.find((b) => String(b.address).toLowerCase() === a) || null : null;
}

// "Prairie Creek Packing · Amarillo" for a picker or a confirmation line.
export function businessLabel(business) {
  if (!business) return "";
  return [business.name, business.city].filter(Boolean).join(" · ");
}
