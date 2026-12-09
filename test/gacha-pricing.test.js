const assert = require("node:assert/strict");
const test = require("node:test");

const {
  GACHA_SALE_PRICE_TWD_BY_JPY,
  suggestedGachaSalePrice,
} = require("../src/domain/gacha-pricing");

test("gacha sale price table matches the current price notice", () => {
  assert.deepEqual(GACHA_SALE_PRICE_TWD_BY_JPY, {
    200: 80,
    300: 105,
    400: 120,
    500: 150,
    600: 185,
  });

  for (const [originalPriceJpy, salePriceTwd] of Object.entries(GACHA_SALE_PRICE_TWD_BY_JPY)) {
    assert.equal(
      suggestedGachaSalePrice({ originalPriceJpy, productType: "gacha" }),
      salePriceTwd,
    );
  }
});

test("gacha price suggestion is limited to the known gacha prices", () => {
  assert.equal(suggestedGachaSalePrice({ originalPriceJpy: 250, productType: "gacha" }), null);
  assert.equal(suggestedGachaSalePrice({ originalPriceJpy: 200, productType: "blind_box" }), null);
  assert.equal(suggestedGachaSalePrice({ originalPriceJpy: "", productType: "gacha" }), null);
});
