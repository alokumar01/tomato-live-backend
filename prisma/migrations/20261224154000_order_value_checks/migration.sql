ALTER TABLE "Order"
  ADD CONSTRAINT "Order_total_positive" CHECK ("total" > 0),
  ADD CONSTRAINT "Order_delivery_latitude_range" CHECK ("deliveryLatitude" >= -90 AND "deliveryLatitude" <= 90),
  ADD CONSTRAINT "Order_delivery_longitude_range" CHECK ("deliveryLongitude" >= -180 AND "deliveryLongitude" <= 180);
