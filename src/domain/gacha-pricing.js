const GACHA_SALE_PRICE_TWD_BY_JPY = Object.freeze({
  200: 80,
  300: 105,
  400: 120,
  500: 150,
  600: 185,
});

/**
 * @param {{ originalPriceJpy?: number|string|null, productType?: string }} [input]
 * @returns {number|null}
 */
function suggestedGachaSalePrice({ originalPriceJpy, productType = "gacha" } = {}) {
  if (productType !== "gacha") return null;

  const normalizedPriceJpy = Number(originalPriceJpy);
  if (!Number.isInteger(normalizedPriceJpy) || normalizedPriceJpy < 0) return null;

  return GACHA_SALE_PRICE_TWD_BY_JPY[normalizedPriceJpy] ?? null;
}

module.exports = {
  GACHA_SALE_PRICE_TWD_BY_JPY,
  suggestedGachaSalePrice,
};
