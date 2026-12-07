package com.oms.apps.sdk;

import java.math.BigDecimal;

/**
 * A payment provider app (D6 step 4). Server-side only: the shopper's card is tokenised by the provider's
 * own hosted fields (never on our checkout page), and this app only ever receives that opaque token — the
 * platform refuses anything that looks like a card number. The platform makes authorize idempotent on the
 * caller's reference (a retry never charges twice) and records every attempt.
 */
public interface PaymentProvider {

    Result authorize(Authorize request, AppContext context) throws Exception;

    Result capture(String providerReference, BigDecimal amount, AppContext context) throws Exception;

    Result refund(String providerReference, BigDecimal amount, AppContext context) throws Exception;

    Result voidAuthorization(String providerReference, AppContext context) throws Exception;

    /** reference: the caller's unique id for this charge (e.g. the order number). */
    record Authorize(String reference, BigDecimal amount, String currency, String token, boolean capture) {}

    enum Status { APPROVED, DECLINED, ERROR }

    /** providerReference: the provider's id for the charge, needed to capture/refund/void later. */
    record Result(Status status, String providerReference, String message) {}
}
