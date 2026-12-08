// outreach-view.js — what the signed-in interface may see. Prompts, audience
// instructions and gift restrictions stay on the server.
const { productUrl, orderUrlFor, STAGES } = require('./outreach-config');
const { formatPrice } = require('./shopify-catalog');

const STAGE_LABELS = { intro: 'Introduction', mockup: 'Mockup follow-up', ordering: 'Ordering follow-up' };
const CUSTOMIZATION_LABELS = {
  potText: 'Custom text', potLogo: 'Custom logo', cardDesign: 'Greeting card design',
  handwrittenMessage: 'Handwritten message', brandedCareCard: 'Branded care card',
};
const DELIVERY_LABELS = {
  oneLocation: 'Ship to one location', multipleAddresses: 'Ship to multiple addresses', individualRecipient: 'Ship directly to each recipient',
};

function humanize(handle) {
  return handle.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

// Product facts for one gift, combining public Shopify data with private metadata.
function giftFacts(config, catalog, gift, orderType) {
  const shop = (catalog && catalog.byGift[gift.id]) || { images: [], stale: true };
  const name = gift.label || (!shop.idMismatch && shop.title) || humanize(gift.shopify.handle);
  let price = null;
  if (gift.price && gift.price.text) price = gift.price.text;
  else if (gift.price && gift.price.source === 'shopify' && !shop.stale) price = formatPrice(shop.priceCents, shop.priceVaries);
  return {
    id: gift.id,
    name,
    storefrontTitle: shop.title || null,
    category: gift.category,
    productUrl: productUrl(config, gift),
    orderUrl: orderType ? orderUrlFor(gift, orderType) : null,
    orderUrls: { bulk: gift.bulkEligible ? orderUrlFor(gift, 'bulk') : null, individual: gift.individualEligible ? orderUrlFor(gift, 'individual') : null },
    images: shop.idMismatch ? [] : (shop.images || []).slice(0, gift.imageCount == null ? 1 : gift.imageCount),
    price,
    priceSource: gift.price ? (gift.price.text ? 'approved' : 'storefront') : null,
    available: shop.available == null ? null : shop.available,
    refreshedAt: shop.fetchedAt || null,
    stale: Boolean(shop.stale),
    idMismatch: Boolean(shop.idMismatch),
  };
}

function capabilityList(obj, labels) {
  return Object.keys(labels).map((k) => ({ id: k, label: labels[k], bulk: obj[k].bulk, individual: obj[k].individual }));
}

function publicView(config, catalog) {
  const catLabel = Object.fromEntries(config.categories.map((c) => [c.id, c.label]));
  return {
    version: config.version,
    updated: config.updated || null,
    bulkMinimum: config.rules.bulkMinimum,
    stages: STAGES.map((s) => ({ id: s, label: STAGE_LABELS[s], interval: config.stages[s].interval })),
    categories: config.categories.map((c) => ({ id: c.id, label: c.label })),
    audiences: config.audiences.map((a) => ({
      id: a.id, label: a.label, orderType: a.orderType, categories: a.categories,
      occasions: a.occasions.map((o) => ({ id: o.id, label: o.label })),
      staffNote: a.staffNote || null,
      confirmations: (a.confirmations || []).map((k) => ({ id: k.id, label: k.label })),
    })),
    gifts: config.gifts.map((g) => {
      const f = giftFacts(config, catalog, g);
      return {
        ...f,
        categoryLabel: catLabel[g.category],
        bulkEligible: g.bulkEligible,
        individualEligible: g.individualEligible,
        minQuantity: g.bulkEligible ? g.minQuantity : null,
        customization: capabilityList(g.customization, CUSTOMIZATION_LABELS),
        delivery: capabilityList(g.delivery, DELIVERY_LABELS),
        orderingSteps: g.orderingSteps,
        processing: g.processing || null,
        processingWithApproval: g.processingWithApproval || null,
        claims: g.claims,
        restrictionCount: g.restrictions.length,
        lastChecked: g.lastChecked,
      };
    }),
    catalog: { refreshedAt: catalog ? catalog.refreshedAt : null, stale: catalog ? catalog.stale : true, note: catalog ? catalog.note : null },
  };
}

module.exports = { publicView, giftFacts, STAGE_LABELS, CUSTOMIZATION_LABELS, DELIVERY_LABELS };
