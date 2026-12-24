ALTER TABLE "Rider"
  ADD CONSTRAINT "Rider_capacity_positive" CHECK ("capacity" > 0),
  ADD CONSTRAINT "Rider_active_assignments_nonnegative" CHECK ("activeAssignments" >= 0),
  ADD CONSTRAINT "Rider_active_assignments_within_capacity" CHECK ("activeAssignments" <= "capacity");

ALTER TABLE "Restaurant"
  ADD CONSTRAINT "Restaurant_latitude_range" CHECK ("latitude" >= -90 AND "latitude" <= 90),
  ADD CONSTRAINT "Restaurant_longitude_range" CHECK ("longitude" >= -180 AND "longitude" <= 180);
