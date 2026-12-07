# In Stock First — sample recommendations function (tier 4)

Beside each product in the online store ("More from …"), items the store has in stock are shown first; the store's
order is kept otherwise. Rule: `src/main/wasm/in_stock_first.wat` (string-aware JSON walk) → `in_stock_first.wasm`.
Contract: `apps-sdk` → `RecommendationFunctionProvider` (choose and order among the candidates only).
