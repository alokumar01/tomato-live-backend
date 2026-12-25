-- Keep historical offers while enforcing one pending and one accepted offer per order.
CREATE UNIQUE INDEX "DeliveryOffer_one_pending_per_order"
ON "DeliveryOffer"("orderId") WHERE "status" = 'PENDING';

CREATE UNIQUE INDEX "DeliveryOffer_one_accepted_per_order"
ON "DeliveryOffer"("orderId") WHERE "status" = 'ACCEPTED';
